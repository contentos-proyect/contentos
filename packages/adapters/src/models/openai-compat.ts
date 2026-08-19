import {
  ContentOsError,
  type CompletionRequest,
  type CompletionResult,
  type ModelProvider,
  type ModelTier,
} from '@contentos/core'

/**
 * Base para todo proveedor que hable el dialecto de OpenAI
 * (`POST /chat/completions`).
 *
 * Cubre Groq, OpenRouter, Ollama y varios más con una sola implementación.
 * Es la razón de que añadir un proveedor gratuito nuevo cueste diez líneas:
 * casi todos hablan este dialecto.
 */
export interface OpenAiCompatConfig {
  name: string
  baseUrl: string
  apiKey?: string | undefined
  model: string
  free: boolean
  tiers: readonly ModelTier[]
  /** Peticiones diarias del nivel gratuito. null = sin límite conocido. */
  dailyLimit?: number | null
  /** Coste por millón de tokens, en céntimos. 0 en los gratuitos. */
  costPerMTokenInCents?: number
  costPerMTokenOutCents?: number
  /** Ollama no necesita clave: se considera configurado si responde. */
  requiresKey?: boolean
  timeoutMs?: number
}

interface ChatResponse {
  choices?: { message?: { content?: string } }[]
  usage?: { prompt_tokens?: number; completion_tokens?: number }
  error?: { message?: string }
}

export class OpenAiCompatProvider implements ModelProvider {
  readonly name: string
  readonly free: boolean
  readonly tiers: readonly ModelTier[]
  readonly dailyLimit: number | null

  constructor(private readonly config: OpenAiCompatConfig) {
    this.name = config.name
    this.free = config.free
    this.tiers = config.tiers
    this.dailyLimit = config.dailyLimit ?? null
  }

  isConfigured(): boolean {
    if (this.config.requiresKey === false) return true
    return Boolean(this.config.apiKey)
  }

  remainingToday(): number | null {
    return this.dailyLimit
  }

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs ?? 60_000)
    req.signal?.addEventListener('abort', () => controller.abort())

    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (this.config.apiKey) headers['authorization'] = `Bearer ${this.config.apiKey}`

    const body: Record<string, unknown> = {
      model: this.config.model,
      messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
      temperature: req.temperature ?? 0.2,
      max_tokens: req.maxOutputTokens ?? 1024,
    }
    // No todos los proveedores gratuitos soportan `response_format`. Se pide,
    // y si lo ignoran el extractor tolerante del router se encarga.
    if (req.jsonSchema) body['response_format'] = { type: 'json_object' }

    let res: Response
    try {
      res = await globalThis.fetch(`${this.config.baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      })
    } catch (err) {
      clearTimeout(timer)
      throw new ContentOsError(`${this.name}: fallo de red`, {
        class: 'retryable',
        provider: this.name,
        cause: err,
      })
    }
    clearTimeout(timer)

    if (res.status === 429) {
      const retryAfter = res.headers.get('retry-after')
      throw new ContentOsError(`${this.name}: cuota agotada`, {
        class: 'rate_limited',
        provider: this.name,
        status: 429,
        retryAfterMs: retryAfter ? Number(retryAfter) * 1000 : null,
      })
    }
    if (res.status === 401 || res.status === 403) {
      throw new ContentOsError(`${this.name}: credencial rechazada`, {
        class: 'needs_auth',
        provider: this.name,
        status: res.status,
      })
    }
    if (!res.ok) {
      const detalle = await res.text().catch(() => '')
      throw new ContentOsError(`${this.name}: respuesta ${res.status} ${detalle.slice(0, 200)}`, {
        class: res.status >= 500 ? 'retryable' : 'terminal',
        provider: this.name,
        status: res.status,
      })
    }

    const json = (await res.json()) as ChatResponse
    const text = json.choices?.[0]?.message?.content ?? ''
    if (!text) {
      throw new ContentOsError(`${this.name}: respuesta vacía`, {
        class: 'retryable',
        provider: this.name,
      })
    }

    const inputTokens = json.usage?.prompt_tokens ?? 0
    const outputTokens = json.usage?.completion_tokens ?? 0

    return {
      text,
      usage: { inputTokens, outputTokens },
      provider: this.name,
      model: this.config.model,
      costCents: this.free
        ? 0
        : (inputTokens / 1e6) * (this.config.costPerMTokenInCents ?? 0) +
          (outputTokens / 1e6) * (this.config.costPerMTokenOutCents ?? 0),
      free: this.free,
    }
  }
}
