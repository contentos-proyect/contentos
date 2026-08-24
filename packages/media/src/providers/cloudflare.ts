import { readFile } from 'node:fs/promises'
import { ContentOsError } from '@contentos/core'
import type {
  Availability,
  GeneratedImage,
  ImageGenProvider,
  ImageGenRequest,
  ProviderResult,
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
    const width = req.width ?? 1024
    const height = req.height ?? 1024

    const result = await callCloudflare<CfImageResult>(
      this.config,
      this.model,
      JSON.stringify({
        prompt: req.prompt,
        ...(req.negativePrompt ? { negative_prompt: req.negativePrompt } : {}),
        width,
        height,
      }),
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

    return {
      value: {
        bytes: Uint8Array.from(Buffer.from(result.image, 'base64')),
        mimeType: 'image/jpeg',
        width,
        height,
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
