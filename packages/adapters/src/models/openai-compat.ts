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

  /**
   * El modelo que se pide de verdad. Empieza siendo el configurado, pero los
   * niveles gratuitos retiran modelos sin avisar —Groq devolvió 404 para el
   * modelo por defecto con una clave recién creada—, y un nombre fijo en el
   * código convierte eso en «el sistema no escribe nada». Si el modelo ya no
   * existe, se pregunta al proveedor cuáles tiene y se elige uno.
   */
  private modeloActivo: string

  constructor(private readonly config: OpenAiCompatConfig) {
    this.name = config.name
    this.free = config.free
    this.tiers = config.tiers
    this.dailyLimit = config.dailyLimit ?? null
    this.modeloActivo = config.model
  }

  private async descubrirModelo(headers: Record<string, string>): Promise<string | null> {
    try {
      const res = await globalThis.fetch(`${this.config.baseUrl}/models`, { headers })
      if (!res.ok) return null
      const json = (await res.json()) as { data?: { id?: string }[] }
      let ids = (json.data ?? []).map((m) => m.id ?? '').filter(Boolean)
      // Fuera lo que no conversa: audio, moderación, embeddings.
      ids = ids.filter((id) => !/whisper|guard|tts|embed|orpheus|playai|moderation/i.test(id))
      // Un proveedor gratuito solo puede pasar a otro modelo gratuito.
      if (this.free && this.config.baseUrl.includes('openrouter')) {
        ids = ids.filter((id) => id.endsWith(':free'))
      }
      const preferidos = [/llama-3\.3-70b/i, /gpt-oss-120b/i, /70b/i, /llama/i, /qwen/i, /gemma/i]
      for (const re of preferidos) {
        const hallado = ids.find((id) => re.test(id))
        if (hallado) return hallado
      }
      return ids[0] ?? null
    } catch {
      return null
    }
  }

  isConfigured(): boolean {
    if (this.config.requiresKey === false) return true
    return Boolean(this.config.apiKey)
  }

  remainingToday(): number | null {
    return this.dailyLimit
  }

  async complete(
    req: CompletionRequest,
    yaRedescubierto = false,
    sinFormato = false,
  ): Promise<CompletionResult> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs ?? 60_000)
    if (req.signal?.aborted) controller.abort()
    req.signal?.addEventListener('abort', () => controller.abort(), { once: true })

    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (this.config.apiKey) headers['authorization'] = `Bearer ${this.config.apiKey}`

    const body: Record<string, unknown> = {
      model: this.modeloActivo,
      messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
      temperature: req.temperature ?? 0.2,
      max_tokens: req.maxOutputTokens ?? 1024,
    }
    // No todos los proveedores gratuitos soportan `response_format`. Se pide,
    // y si lo ignoran el extractor tolerante del router se encarga.
    if (req.jsonSchema && !sinFormato)
      body['response_format'] =
        this.name === 'ollama'
          ? { type: 'json_schema', json_schema: { name: 'contentos', schema: req.jsonSchema } }
          : { type: 'json_object' }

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
      const modeloInexistente =
        res.status === 404 || /model_not_found|does not exist/i.test(detalle)
      if (modeloInexistente && !yaRedescubierto) {
        const otro = await this.descubrirModelo(headers)
        if (otro && otro !== this.modeloActivo) {
          this.modeloActivo = otro
          return this.complete(req, true, sinFormato)
        }
      }
      // El proveedor aceptó la petición pero su modelo no supo devolver el JSON
      // pedido (Groq: «json_validate_failed»). Es un fallo de ESTE modelo con
      // ESTA salida, no de la petición: otro proveedor sí puede atenderla. Como
      // «terminal» cortaba la cadena del router y mataba el paso entero (los
      // textos del primer plan en producción, 27/09/2026).
      const jsonFallido =
        res.status === 400 && /json_validate_failed|failed to validate json/i.test(detalle)
      // Y antes de soltarla, UNA vez más al mismo modelo sin `response_format`:
      // quien valida es Groq, no el modelo, y un JSON con una coma de más se va
      // entero a la basura. Sin el modo JSON el modelo suele contestar bien y el
      // extractor tolerante del router saca el objeto del texto. En producción
      // (27–29/09/2026) este rechazo era 2 de cada 5 peticiones de Groq, el
      // único proveedor sano, y cada uno mandaba el paso a una cadena caída.
      if (jsonFallido && req.jsonSchema && !sinFormato) {
        return this.complete(req, yaRedescubierto, true)
      }
      throw new ContentOsError(`${this.name}: respuesta ${res.status} ${detalle.slice(0, 200)}`, {
        // Un modelo que no existe es cosa del proveedor, no de la petición:
        // el siguiente proveedor sí puede atenderla.
        class: res.status >= 500 || modeloInexistente || jsonFallido ? 'retryable' : 'terminal',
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
      model: this.modeloActivo,
      costCents: this.free
        ? 0
        : (inputTokens / 1e6) * (this.config.costPerMTokenInCents ?? 0) +
          (outputTokens / 1e6) * (this.config.costPerMTokenOutCents ?? 0),
      free: this.free,
    }
  }
}
