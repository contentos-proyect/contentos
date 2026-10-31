import { readFile } from 'node:fs/promises'
import { ContentOsError } from '@contentos/core'
import { medirImagen } from '../medidas'
import type {
  Availability,
  GeneratedImage,
  ImageGenProvider,
  ImageGenRequest,
  ProviderResult,
  SpeechProvider,
  SpeechRequest,
  SynthesizedSpeech,
  TranscribeRequest,
  Transcript,
  TranscriptionProvider,
} from '../ports'

/**
 * Cloudflare Workers AI.
 *
 * Aporta dos capacidades a la vez dentro de la MISMA bolsa gratuita de 10.000
 * neuronas al día: transcripción (Whisper) y **generación de imagen**
 * (Flux / SDXL).
 *
 * Lo segundo corrige un error de apreciación anterior: en ADR-0012 di la
 * generación de imagen por inalcanzable sin GPU. Sin GPU propia sí lo es;
 * en la capa gratuita de Cloudflare, no.
 *
 * ⚠️ La bolsa es COMPARTIDA entre modelos y los de imagen consumen mucho más
 * que los de audio. Por eso el recuento de cuota es por proveedor y no por
 * capacidad: gastar en imágenes reduce lo que queda para transcribir.
 */

export interface CloudflareConfig {
  accountId?: string | undefined
  apiToken?: string | undefined
  asrModel?: string
  imageModel?: string
  /** Peticiones diarias estimadas dentro de la bolsa; conservador a propósito. */
  dailyLimit?: number | null
  timeoutMs?: number
}

interface CfResponse<T> {
  success?: boolean
  result?: T
  errors?: { message?: string }[]
}

function base(config: CloudflareConfig, model: string): string {
  return `https://api.cloudflare.com/client/v4/accounts/${config.accountId}/ai/run/${model}`
}

async function callCloudflare<T>(
  config: CloudflareConfig,
  model: string,
  // Siempre JSON: Workers AI acepta el audio en base64 dentro del cuerpo, así
  // que no hace falta el tipo DOM `BodyInit` ni incluir la lib DOM entera.
  body: string,
  headers: Record<string, string>,
  name: string,
  signal?: AbortSignal,
): Promise<T> {
  const res = await pedirCloudflare(config, model, body, headers, name, signal)
  return await resultadoJson<T>(res, name)
}

/** El resultado de una respuesta JSON de Workers AI, o el error que toca. */
async function resultadoJson<T>(res: Response, name: string): Promise<T> {
  const json = (await res.json()) as CfResponse<T>
  if (json.success === false) {
    throw new ContentOsError(`${name}: ${json.errors?.[0]?.message ?? 'error desconocido'}`, {
      class: 'terminal',
      provider: name,
    })
  }
  if (json.result === undefined) {
    throw new ContentOsError(`${name}: respuesta sin resultado`, {
      class: 'retryable',
      provider: name,
    })
  }
  return json.result
}

/**
 * La petición a Workers AI, ya clasificada si falla. Devuelve la respuesta
 * cruda porque no todos los modelos contestan JSON: los de voz devuelven el
 * audio tal cual (`audio/mpeg`), y leerlo como JSON rompería.
 */
async function pedirCloudflare(
  config: CloudflareConfig,
  model: string,
  body: string,
  headers: Record<string, string>,
  name: string,
  signal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), config.timeoutMs ?? 120_000)
  signal?.addEventListener('abort', () => controller.abort())

  let res: Response
  try {
    res = await globalThis.fetch(base(config, model), {
      method: 'POST',
      headers: { authorization: `Bearer ${config.apiToken}`, ...headers },
      body,
      signal: controller.signal,
    })
  } catch (err) {
    clearTimeout(timer)
    throw new ContentOsError(`${name}: fallo de red`, {
      class: 'retryable',
      provider: name,
      cause: err,
    })
  }
  clearTimeout(timer)

  if (res.status === 429) {
    throw new ContentOsError(`${name}: bolsa diaria de neuronas agotada`, {
      class: 'rate_limited',
      provider: name,
      status: 429,
    })
  }
  if (res.status === 401 || res.status === 403) {
    throw new ContentOsError(`${name}: credencial rechazada`, {
      class: 'needs_auth',
      provider: name,
      status: res.status,
    })
  }
  if (!res.ok) {
    const detalle = await res.text().catch(() => '')
    throw new ContentOsError(`${name}: respuesta ${res.status} ${detalle.slice(0, 200)}`, {
      class: res.status >= 500 ? 'retryable' : 'terminal',
      provider: name,
      status: res.status,
    })
  }
  return res
}

// ---------------------------------------------------------------------------
// Transcripción
// ---------------------------------------------------------------------------

interface CfWhisperResult {
  text?: string
  word_count?: number
  words?: { word?: string; start?: number; end?: number }[]
  segments?: { start?: number; end?: number; text?: string }[]
}

export class CloudflareTranscription implements TranscriptionProvider {
  readonly name = 'cloudflare-whisper'
  // Las dos de Cloudflare comen del mismo saldo diario de neuronas.
  readonly quotaKey = 'cloudflare'
  readonly free = true
  readonly locality = 'cloud' as const
  readonly dailyLimit: number | null
  readonly maxBytes = 25 * 1024 * 1024
  private readonly model: string

  constructor(private readonly config: CloudflareConfig = {}) {
    this.model = config.asrModel ?? '@cf/openai/whisper-large-v3-turbo'
    this.dailyLimit = config.dailyLimit ?? 300
  }

  async isAvailable(): Promise<Availability> {
    if (!this.config.accountId || !this.config.apiToken) {
      return {
        ok: false,
        reason: 'Faltan CLOUDFLARE_ACCOUNT_ID y CLOUDFLARE_API_TOKEN (capa gratuita, sin tarjeta)',
      }
    }
    return { ok: true, version: this.model }
  }

  async transcribe(req: TranscribeRequest): Promise<ProviderResult<Transcript>> {
    const inicio = Date.now()
    const bytes = await readFile(req.filePath)

    const result = await callCloudflare<CfWhisperResult>(
      this.config,
      this.model,
      // Workers AI acepta el audio en base64 dentro del JSON.
      JSON.stringify({ audio: bytes.toString('base64') }),
      { 'content-type': 'application/json' },
      this.name,
      req.signal,
    )

    const cues = (result.segments ?? [])
      .filter((s) => typeof s.text === 'string' && s.text.trim().length > 0)
      .map((s) => ({
        fromMs: Math.round((s.start ?? 0) * 1000),
        toMs: Math.round((s.end ?? 0) * 1000),
        text: (s.text ?? '').trim(),
      }))

    const durationMs = cues.length > 0 ? (cues[cues.length - 1]?.toMs ?? 0) : 0

    return {
      value: {
        text: (result.text ?? '').trim(),
        cues,
        // Este endpoint no declara idioma; lo deduce quien lo consuma.
        language: null,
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

// ---------------------------------------------------------------------------
// Generación de imagen
// ---------------------------------------------------------------------------

interface CfImageResult {
  image?: string
}

export class CloudflareImageGen implements ImageGenProvider {
  readonly name = 'cloudflare-flux'
  readonly quotaKey = 'cloudflare'
  readonly free = true
  readonly locality = 'cloud' as const
  readonly dailyLimit: number | null
  private readonly model: string

  constructor(private readonly config: CloudflareConfig = {}) {
    this.model = config.imageModel ?? '@cf/black-forest-labs/flux-1-schnell'
    // Muy conservador: una imagen consume bastantes más neuronas que una
    // transcripción, y la bolsa es compartida.
    this.dailyLimit = config.dailyLimit ?? 40
  }

  async isAvailable(): Promise<Availability> {
    if (!this.config.accountId || !this.config.apiToken) {
      return { ok: false, reason: 'Faltan CLOUDFLARE_ACCOUNT_ID y CLOUDFLARE_API_TOKEN' }
    }
    return { ok: true, version: this.model }
  }

  async generate(req: ImageGenRequest): Promise<ProviderResult<GeneratedImage>> {
    const inicio = Date.now()

    // SOLO lo que el esquema del modelo declara: prompt (1-2048 caracteres),
    // steps (hasta 8) y seed. Antes se enviaban también width, height y
    // negative_prompt, que flux-1-schnell NO documenta —Workers AI valida la
    // entrada contra el esquema del modelo, así que eso es un 400 esperando a
    // la primera credencial configurada, y el tamaño que se «pedía» acababa
    // apuntado en la base como si fuera el real.
    const cuerpo: Record<string, unknown> = { prompt: req.prompt.slice(0, 2048) }
    if (req.steps !== undefined) {
      cuerpo['steps'] = Math.max(1, Math.min(8, Math.round(req.steps)))
    }
    if (req.seed !== undefined) cuerpo['seed'] = Math.round(req.seed)

    const result = await callCloudflare<CfImageResult>(
      this.config,
      this.model,
      JSON.stringify(cuerpo),
      { 'content-type': 'application/json' },
      this.name,
      req.signal,
    )

    if (!result.image) {
      throw new ContentOsError(`${this.name}: respuesta sin imagen`, {
        class: 'retryable',
        provider: this.name,
      })
    }

    const bytes = Uint8Array.from(Buffer.from(result.image, 'base64'))
    const medidas = medirImagen(bytes, 'image/jpeg')

    return {
      value: {
        bytes,
        mimeType: 'image/jpeg',
        width: medidas?.width ?? null,
        height: medidas?.height ?? null,
      },
      usage: {
        provider: this.name,
        locality: 'cloud',
        free: true,
        costCents: 0,
        units: 1,
        unitType: 'images',
        elapsedMs: Date.now() - inicio,
      },
    }
  }
}

// ---------------------------------------------------------------------------
// Voz
// ---------------------------------------------------------------------------

/**
 * Tasa fija del MP3 que se pide. Fijarla no es por calidad —48 kbps sobra para
 * voz— sino porque, a tasa constante, la duración sale de los bytes sin
 * decodificar nada: `bytes × 8 / tasa`. Y la duración es lo que marca el ritmo
 * de todo el vídeo.
 */
const TASA_MP3 = 48_000

/** Deepgram corta por encima de ~2000 caracteres por petición. */
const MAX_CARACTERES = 1800

/** Trozos que caben en una petición, cortados por frase y nunca a media palabra. */
export function trocearParaVoz(texto: string, max = MAX_CARACTERES): string[] {
  const limpio = texto.replace(/\s+/g, ' ').trim()
  if (limpio.length <= max) return limpio ? [limpio] : []
  const frases = limpio.match(/[^.!?]+[.!?]*\s*/g) ?? [limpio]
  const trozos: string[] = []
  let actual = ''
  for (const frase of frases) {
    if ((actual + frase).length > max && actual) {
      trozos.push(actual.trim())
      actual = ''
    }
    // Una frase sola más larga que el tope se parte por palabras.
    if (frase.length > max) {
      for (const palabra of frase.split(' ')) {
        if ((actual + ' ' + palabra).length > max && actual) {
          trozos.push(actual.trim())
          actual = ''
        }
        actual += (actual ? ' ' : '') + palabra
      }
      continue
    }
    actual += frase
  }
  if (actual.trim()) trozos.push(actual.trim())
  return trozos
}

export interface CloudflareSpeechConfig extends CloudflareConfig {
  /** `@cf/deepgram/aura-2-es` (voces nativas en español) o `@cf/myshell-ai/melotts`. */
  speechModel?: string
  /** Voz por defecto del modelo, si la petición no pide otra. */
  voice?: string
}

/**
 * Voz en off con Workers AI, en la misma bolsa diaria de neuronas.
 *
 * Dos modelos detrás de la misma clase porque piden cosas distintas:
 * Aura-2 (Deepgram) tiene diez voces nativas en español y admite fijar el MP3
 * a tasa constante; MeloTTS es el respaldo barato, con una sola voz por idioma
 * y sin control del formato. Los dos pueden contestar el audio tal cual o
 * envuelto en JSON en base64, y se aceptan las dos formas.
 */
export class CloudflareSpeech implements SpeechProvider {
  readonly quotaKey = 'cloudflare'
  readonly free = true
  readonly locality = 'cloud' as const
  readonly dailyLimit: number | null
  readonly name: string
  private readonly model: string

  constructor(private readonly config: CloudflareSpeechConfig = {}) {
    this.model = config.speechModel ?? '@cf/deepgram/aura-2-es'
    this.name = this.model.includes('melotts') ? 'cloudflare-melotts' : 'cloudflare-aura'
    // Un guion de un minuto son ~900 caracteres; la bolsa se comparte con las
    // imágenes y la transcripción.
    this.dailyLimit = config.dailyLimit ?? 30
  }

  private get esAura(): boolean {
    return this.model.includes('aura')
  }

  async isAvailable(): Promise<Availability> {
    if (!this.config.accountId || !this.config.apiToken) {
      return { ok: false, reason: 'Faltan CLOUDFLARE_ACCOUNT_ID y CLOUDFLARE_API_TOKEN' }
    }
    return { ok: true, version: this.model }
  }

  async synthesize(req: SpeechRequest): Promise<ProviderResult<SynthesizedSpeech>> {
    const inicio = Date.now()
    const trozos = trocearParaVoz(req.text)
    if (trozos.length === 0) {
      throw new ContentOsError(`${this.name}: no hay texto que narrar`, {
        class: 'terminal',
        provider: this.name,
      })
    }

    const partes: Uint8Array[] = []
    for (const trozo of trozos) partes.push(await this.unTrozo(trozo, req))
    // MP3 es una sucesión de tramas: pegar los trozos uno detrás de otro da un
    // MP3 válido, y a tasa fija la duración sigue saliendo de los bytes.
    const bytes = Buffer.concat(partes)
    const durationMs = this.esAura ? Math.round((bytes.byteLength * 8 * 1000) / TASA_MP3) : null

    return {
      value: { bytes: new Uint8Array(bytes), mimeType: 'audio/mpeg', durationMs },
      usage: {
        provider: this.name,
        locality: 'cloud',
        free: true,
        costCents: 0,
        units: trozos.length,
        unitType: 'requests',
        elapsedMs: Date.now() - inicio,
      },
    }
  }

  private async unTrozo(texto: string, req: SpeechRequest): Promise<Uint8Array> {
    // De respaldo de ElevenLabs le puede llegar una voz de allí: no es suya.
    const voz = req.voice?.startsWith('eleven:')
      ? this.config.voice
      : (req.voice ?? this.config.voice)
    const cuerpo = this.esAura
      ? { text: texto, encoding: 'mp3', bit_rate: TASA_MP3, ...(voz ? { speaker: voz } : {}) }
      : { prompt: texto, lang: 'es' }
    const res = await pedirCloudflare(
      this.config,
      this.model,
      JSON.stringify(cuerpo),
      { 'content-type': 'application/json' },
      this.name,
      req.signal,
    )
    if ((res.headers.get('content-type') ?? '').includes('json')) {
      const r = await resultadoJson<{ audio?: string }>(res, this.name)
      if (!r.audio) {
        throw new ContentOsError(`${this.name}: respuesta sin audio`, {
          class: 'retryable',
          provider: this.name,
        })
      }
      return Uint8Array.from(Buffer.from(r.audio, 'base64'))
    }
    const audio = new Uint8Array(await res.arrayBuffer())
    if (audio.byteLength === 0) {
      throw new ContentOsError(`${this.name}: audio vacío`, {
        class: 'retryable',
        provider: this.name,
      })
    }
    return audio
  }
}
