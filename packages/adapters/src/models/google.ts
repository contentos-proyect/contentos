import {
  ContentOsError,
  type CompletionRequest,
  type CompletionResult,
  type ModelProvider,
  type ModelTier,
} from '@contentos/core'

/**
 * Google AI Studio (API de Gemini).
 *
 * Es el proveedor gratuito con la cuota más generosa que conozco y no pide
 * tarjeta. No habla el dialecto de OpenAI, así que necesita su propio adapter.
 *
 * ⚠️ Los límites de la capa gratuita cambian sin aviso. `dailyLimit` es una
 * estimación conservadora, no un dato verificado.
 */
export interface GoogleConfig {
  apiKey?: string | undefined
  model?: string
  tiers?: readonly ModelTier[]
  dailyLimit?: number | null
  timeoutMs?: number
}

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[]
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number }
  error?: { message?: string; status?: string }
}

export class GoogleAiStudioProvider implements ModelProvider {
  readonly name = 'google-ai-studio'
  readonly free = true
  readonly tiers: readonly ModelTier[]
  private readonly model: string
  private readonly dailyLimit: number | null

  constructor(private readonly config: GoogleConfig = {}) {
    // Alias que Google mueve al Flash vigente: los nombres con versión se retiran.
    this.model = config.model ?? 'gemini-flash-latest'
    this.tiers = config.tiers ?? ['fast', 'balanced']
    this.dailyLimit = config.dailyLimit ?? 1000
  }

  isConfigured(): boolean {
    return Boolean(this.config.apiKey)
  }

  remainingToday(): number | null {
    return this.dailyLimit
  }

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs ?? 60_000)
    if (req.signal?.aborted) controller.abort()
    req.signal?.addEventListener('abort', () => controller.abort(), { once: true })

    // Gemini separa la instrucción de sistema del historial de turnos.
    const system = req.messages.filter((m) => m.role === 'system').map((m) => m.content)
    const turns = req.messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }))

    const body: Record<string, unknown> = {
      contents: turns,
      generationConfig: {
        temperature: req.temperature ?? 0.2,
        // Los Flash actuales piensan antes de contestar y ese razonamiento cuenta
        // dentro del máximo: sin margen, la respuesta llega vacía o cortada.
        maxOutputTokens: (req.maxOutputTokens ?? 1024) + 4096,
        ...(req.jsonSchema ? { responseMimeType: 'application/json' } : {}),
      },
    }
    if (system.length > 0) {
      body['systemInstruction'] = { parts: [{ text: system.join('\n\n') }] }
    }

    const url =
      `https://generativelanguage.googleapis.com/v1beta/models/` +
      `${this.model}:generateContent?key=${this.config.apiKey}`

    let res: Response
    try {
      res = await globalThis.fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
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
      throw new ContentOsError(`${this.name}: cuota gratuita agotada`, {
        class: 'rate_limited',
        provider: this.name,
        status: 429,
      })
    }
    // 404 es un modelo retirado: fallo de configuración de este proveedor, no de
    // la petición. Se marca «needs_auth» (no «terminal») precisamente para que
    // el router SÍ pruebe el siguiente proveedor: un «terminal» aquí detendría
    // toda la cadena por un problema que es solo de este proveedor.
    if (res.status === 400 || res.status === 403 || res.status === 404) {
      const detalle = ((await res.json().catch(() => ({}))) as GeminiResponse).error?.message
      throw new ContentOsError(
        `${this.name}: petición rechazada (${res.status})${detalle ? `: ${detalle.slice(0, 160)}` : ''}`,
        { class: 'needs_auth', provider: this.name, status: res.status },
      )
    }
    if (!res.ok) {
      throw new ContentOsError(`${this.name}: respuesta ${res.status}`, {
        class: res.status >= 500 ? 'retryable' : 'terminal',
        provider: this.name,
        status: res.status,
      })
    }

    const json = (await res.json()) as GeminiResponse
    const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
    if (!text) {
      throw new ContentOsError(`${this.name}: respuesta vacía`, {
        class: 'retryable',
        provider: this.name,
      })
    }

    return {
      text,
      usage: {
        inputTokens: json.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: json.usageMetadata?.candidatesTokenCount ?? 0,
      },
      provider: this.name,
      model: this.model,
      costCents: 0,
      free: true,
    }
  }
}
