import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { ContentOsError } from '@contentos/core'
import type {
  Availability,
  ProviderResult,
  TranscribeRequest,
  Transcript,
  TranscriptCue,
  TranscriptionProvider,
} from '../ports'

/**
 * Transcripción con Groq (`whisper-large-v3-turbo`).
 *
 * Elegido como principal por una razón poco habitual: aquí la nube gratuita
 * gana también en CALIDAD, no solo en velocidad. `large-v3-turbo` es mejor que
 * cualquier modelo que cupiera en una CPU normal, la capa gratuita da 2.000
 * peticiones al día, y transcribe a ~217× tiempo real (una hora de audio en
 * unos 15 segundos).
 *
 * ⚠️ Los límites proceden de la documentación consultada el 24/08/2026 y hay
 * que reverificarlos: las capas gratuitas cambian sin aviso.
 */

export interface GroqConfig {
  apiKey?: string | undefined
  model?: string
  dailyLimit?: number | null
  timeoutMs?: number
}

interface GroqSegment {
  start?: number
  end?: number
  text?: string
  avg_logprob?: number
  no_speech_prob?: number
}

interface GroqResponse {
  text?: string
  language?: string
  duration?: number
  segments?: GroqSegment[]
  words?: { word?: string; start?: number; end?: number }[]
  error?: { message?: string }
}

export class GroqTranscription implements TranscriptionProvider {
  readonly name = 'groq-whisper'
  readonly free = true
  readonly locality = 'cloud' as const
  readonly dailyLimit: number | null
  /** Límite documentado del endpoint para la capa gratuita. */
  readonly maxBytes = 25 * 1024 * 1024
  private readonly model: string

  constructor(private readonly config: GroqConfig = {}) {
    this.model = config.model ?? 'whisper-large-v3-turbo'
    this.dailyLimit = config.dailyLimit ?? 2000
  }

  async isAvailable(): Promise<Availability> {
    return this.config.apiKey
      ? { ok: true, version: this.model }
      : { ok: false, reason: 'Falta GROQ_API_KEY (gratuita y sin tarjeta en console.groq.com)' }
  }

  async transcribe(req: TranscribeRequest): Promise<ProviderResult<Transcript>> {
    const inicio = Date.now()
    const bytes = await readFile(req.filePath)

    if (bytes.byteLength > this.maxBytes) {
      throw new ContentOsError(
        `El audio pesa ${Math.round(bytes.byteLength / 1e6)} MB y el límite son ` +
          `${Math.round(this.maxBytes / 1e6)} MB. Extrae el audio a 16 kHz mono antes de transcribir.`,
        { class: 'terminal', provider: this.name },
      )
    }

    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(bytes)]), basename(req.filePath))
    form.append('model', this.model)
    form.append('response_format', 'verbose_json')
    // Los tramos son imprescindibles: sin tiempos no hay subtítulos ni clips.
    form.append('timestamp_granularities[]', 'segment')
    // Por palabra solo si se pide: los subtítulos que resaltan la palabra que
    // suena necesitan el instante de cada una, y el resto de usos no.
    // Pedir solo `word` deja la respuesta sin segmentos (así lo hace la API de
    // OpenAI que Groq imita), y los segmentos son los subtítulos: van los dos.
    if (req.wordTimestamps) {
      form.append('timestamp_granularities[]', 'word')
      form.append('timestamp_granularities[]', 'segment')
    }
    if (req.languageHint) form.append('language', req.languageHint)

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs ?? 180_000)
    req.signal?.addEventListener('abort', () => controller.abort())

    let res: Response
    try {
      res = await globalThis.fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST',
        headers: { authorization: `Bearer ${this.config.apiKey}` },
        body: form,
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
      throw new ContentOsError(`${this.name}: cuota diaria o por minuto agotada`, {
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

    const json = (await res.json()) as GroqResponse
    const cues: TranscriptCue[] = (json.segments ?? [])
      .filter((s) => typeof s.text === 'string' && s.text.trim().length > 0)
      .map((s) => ({
        fromMs: Math.round((s.start ?? 0) * 1000),
        toMs: Math.round((s.end ?? 0) * 1000),
        text: (s.text ?? '').trim(),
        // `no_speech_prob` alto significa que el modelo dudó de que hubiera
        // voz: se traduce a confianza baja para poder filtrar alucinaciones.
        ...(typeof s.no_speech_prob === 'number'
          ? { confidence: Number((1 - s.no_speech_prob).toFixed(3)) }
          : {}),
      }))

    const durationMs = Math.round((json.duration ?? 0) * 1000)
    const words = (json.words ?? [])
      .filter((w) => typeof w.word === 'string' && w.word.trim().length > 0)
      .map((w) => ({
        text: (w.word ?? '').trim(),
        fromMs: Math.round((w.start ?? 0) * 1000),
        toMs: Math.round((w.end ?? 0) * 1000),
      }))

    return {
      value: {
        text: (json.text ?? '').trim(),
        cues,
        ...(words.length > 0 ? { words } : {}),
        language: json.language ?? null,
        durationMs,
        model: this.model,
      },
      usage: {
        provider: this.name,
        locality: 'cloud',
        free: true,
        costCents: 0,
        units: Math.round(durationMs / 1000),
        unitType: 'seconds',
        elapsedMs: Date.now() - inicio,
      },
    }
  }
}
