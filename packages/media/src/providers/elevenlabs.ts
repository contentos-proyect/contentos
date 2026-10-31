import { ContentOsError } from '@contentos/core'
import type {
  Availability,
  ProviderResult,
  SpeechProvider,
  SpeechRequest,
  SynthesizedSpeech,
} from '../ports'
import { trocearParaVoz } from './cloudflare'

/**
 * ElevenLabs: la voz de pago, por delante de Aura cuando está activada.
 *
 * Es `free: false` de verdad, así que pasa por el pestillo como todo lo que
 * cuesta dinero: tener la clave no basta, hace falta `ALLOW_PAID_VOICE=true`.
 * El gasto tiene techo solo: el plan da unos créditos al mes y, al acabarse, la
 * API contesta que no y el vídeo sigue con la voz gratuita.
 *
 * Las voces de ElevenLabs viajan con el prefijo `eleven:` para que nadie las
 * confunda con los nombres de Aura en la configuración o en un encargo.
 */

const BASE = 'https://api.elevenlabs.io'
/** Multilingüe v2: el modelo por defecto de su API, estable y con español. */
const MODELO_POR_DEFECTO = 'eleven_multilingual_v2'
/** El MP3 estándar: incluido en Starter, y a 128 kbps fijos la duración sale de los bytes. */
const FORMATO = 'mp3_44100_128'
const TASA_MP3 = 128_000
/** Por debajo del tope de todos sus modelos actuales (5.000 en el más estricto). */
const MAX_CARACTERES = 4500
/** Una voz colgada no puede comerse el tiempo del paso: Aura tiene que poder entrar. */
const ESPERA_MS = 60_000
/** 6 $ por 30.000 créditos en Starter: 0,02 céntimos el carácter. Es una estimación. */
const CENTIMOS_POR_CARACTER = 0.02

export const PREFIJO_VOZ_ELEVENLABS = 'eleven:'

export function esVozElevenLabs(v: unknown): v is string {
  return typeof v === 'string' && /^eleven:[A-Za-z0-9_-]{6,64}$/.test(v)
}

/**
 * Quién puede decir la voz elegida. Sirve cuando alguien eligió una voz concreta
 * (el estudio, una muestra): oír otra distinta sería engañarle.
 */
export function proveedoresDeLaVoz<P extends { name: string }>(
  proveedores: readonly P[],
  voz: unknown,
): P[] {
  const nombre = esVozElevenLabs(voz) ? 'elevenlabs' : 'cloudflare-aura'
  return proveedores.filter((p) => p.name === nombre)
}

export interface ElevenLabsConfig {
  apiKey?: string | undefined
  /** Voz de reserva, con o sin prefijo. Sin ella, se elige una de la cuenta. */
  voice?: string | undefined
  model?: string | undefined
  /** Narraciones al día, para que un bucle no se coma los créditos del mes. */
  dailyLimit?: number | undefined
}

export interface VozElevenLabs {
  /** Con prefijo: es lo que se guarda en la configuración. */
  id: string
  nombre: string
  categoria: string | null
  enEspanol: boolean
}

export interface CreditosElevenLabs {
  usados: number
  limite: number
  renuevaEl: string | null
  plan: string | null
}

async function fallo(res: Response): Promise<ContentOsError> {
  const detalle = (await res.text().catch(() => '')).slice(0, 300)
  const sinCredito = /quota_exceeded|insufficient|credits?/i.test(detalle)
  if (res.status === 429 || sinCredito) {
    const espera = Number(res.headers.get('retry-after'))
    return new ContentOsError(
      sinCredito ? 'elevenlabs: sin créditos este mes' : 'elevenlabs: demasiadas peticiones',
      {
        class: 'rate_limited',
        provider: 'elevenlabs',
        status: res.status,
        retryAfterMs: espera > 0 ? espera * 1000 : null,
      },
    )
  }
  if (res.status === 401 || res.status === 403) {
    return new ContentOsError(`elevenlabs: clave rechazada (${res.status}). ${detalle}`, {
      class: 'needs_auth',
      provider: 'elevenlabs',
      status: res.status,
    })
  }
  return new ContentOsError(`elevenlabs: respuesta ${res.status} ${detalle}`, {
    class: res.status >= 500 ? 'retryable' : 'terminal',
    provider: 'elevenlabs',
    status: res.status,
  })
}

function limitar(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const reloj = AbortSignal.timeout(ms)
  return signal ? AbortSignal.any([signal, reloj]) : reloj
}

async function consultar<T>(ruta: string, apiKey: string, signal?: AbortSignal): Promise<T> {
  let res: Response
  try {
    res = await globalThis.fetch(`${BASE}${ruta}`, {
      headers: { 'xi-api-key': apiKey },
      signal: limitar(signal, 10_000),
    })
  } catch (err) {
    throw new ContentOsError('elevenlabs: fallo de red', {
      class: 'retryable',
      provider: 'elevenlabs',
      cause: err,
    })
  }
  if (!res.ok) throw await fallo(res)
  return (await res.json()) as T
}

/** Las voces de la cuenta, con las que hablan español primero. */
export async function vocesDeElevenLabs(
  apiKey: string,
  signal?: AbortSignal,
): Promise<VozElevenLabs[]> {
  const cuerpo = await consultar<{
    voices?: {
      voice_id?: string
      name?: string
      category?: string
      labels?: Record<string, string>
      verified_languages?: { language?: string }[]
    }[]
  }>('/v2/voices?page_size=100&sort=name', apiKey, signal)
  const voces = (cuerpo.voices ?? [])
    .filter((v) => esVozElevenLabs(`${PREFIJO_VOZ_ELEVENLABS}${v.voice_id ?? ''}`))
    .map((v) => ({
      id: `${PREFIJO_VOZ_ELEVENLABS}${v.voice_id}`,
      nombre: v.name?.trim() || 'Sin nombre',
      categoria: v.category ?? null,
      enEspanol:
        v.labels?.['language'] === 'es' ||
        (v.verified_languages ?? []).some((l) => l.language === 'es'),
    }))
  return [...voces.filter((v) => v.enEspanol), ...voces.filter((v) => !v.enEspanol)]
}

/** Lo gastado del mes. Consulta gratuita: es la que demuestra que la clave vale. */
export async function creditosDeElevenLabs(
  apiKey: string,
  signal?: AbortSignal,
): Promise<CreditosElevenLabs> {
  const c = await consultar<{
    character_count?: number
    character_limit?: number
    next_character_count_reset_unix?: number
    tier?: string
  }>('/v1/user/subscription', apiKey, signal)
  return {
    usados: c.character_count ?? 0,
    limite: c.character_limit ?? 0,
    renuevaEl: c.next_character_count_reset_unix
      ? new Date(c.next_character_count_reset_unix * 1000).toISOString()
      : null,
    plan: c.tier ?? null,
  }
}

export class ElevenLabsSpeech implements SpeechProvider {
  readonly name = 'elevenlabs'
  readonly free = false
  readonly locality = 'cloud' as const
  readonly dailyLimit: number
  private vozDeLaCuenta: string | null = null

  constructor(private readonly config: ElevenLabsConfig = {}) {
    this.dailyLimit = config.dailyLimit ?? 12
  }

  async isAvailable(): Promise<Availability> {
    if (!this.config.apiKey) return { ok: false, reason: 'Falta ELEVENLABS_API_KEY' }
    return { ok: true, version: this.config.model ?? MODELO_POR_DEFECTO }
  }

  /** Los nombres de Aura no le dicen nada: se tratan como «sin voz pedida». */
  private async vozId(req: SpeechRequest, apiKey: string): Promise<string> {
    const elegida = esVozElevenLabs(req.voice) ? req.voice : this.config.voice
    if (elegida) return elegida.replace(PREFIJO_VOZ_ELEVENLABS, '')
    if (!this.vozDeLaCuenta) {
      const [primera] = await vocesDeElevenLabs(apiKey, req.signal)
      if (!primera) {
        throw new ContentOsError('elevenlabs: la cuenta no tiene ninguna voz', {
          class: 'terminal',
          provider: this.name,
        })
      }
      this.vozDeLaCuenta = primera.id.replace(PREFIJO_VOZ_ELEVENLABS, '')
    }
    return this.vozDeLaCuenta
  }

  async synthesize(req: SpeechRequest): Promise<ProviderResult<SynthesizedSpeech>> {
    const inicio = Date.now()
    const apiKey = this.config.apiKey
    if (!apiKey) {
      throw new ContentOsError('Falta ELEVENLABS_API_KEY', {
        class: 'needs_auth',
        provider: this.name,
      })
    }
    const trozos = trocearParaVoz(req.text, MAX_CARACTERES)
    if (trozos.length === 0) {
      throw new ContentOsError(`${this.name}: no hay texto que narrar`, {
        class: 'terminal',
        provider: this.name,
      })
    }

    const voz = await this.vozId(req, apiKey)
    const partes: Uint8Array[] = []
    for (const trozo of trozos) partes.push(await this.unTrozo(trozo, voz, apiKey, req.signal))
    // Tramas MP3 a tasa fija: pegarlas da un MP3 válido y la duración sale de los bytes.
    const bytes = Buffer.concat(partes)
    const caracteres = trozos.reduce((total, t) => total + t.length, 0)

    return {
      value: {
        bytes: new Uint8Array(bytes),
        mimeType: 'audio/mpeg',
        durationMs: Math.round((bytes.byteLength * 8 * 1000) / TASA_MP3),
      },
      usage: {
        provider: this.name,
        locality: 'cloud',
        free: false,
        costCents: caracteres * CENTIMOS_POR_CARACTER,
        units: trozos.length,
        unitType: 'requests',
        elapsedMs: Date.now() - inicio,
      },
    }
  }

  private async unTrozo(
    texto: string,
    voz: string,
    apiKey: string,
    signal?: AbortSignal,
  ): Promise<Uint8Array> {
    let res: Response
    try {
      res = await globalThis.fetch(
        `${BASE}/v1/text-to-speech/${encodeURIComponent(voz)}?output_format=${FORMATO}`,
        {
          method: 'POST',
          headers: { 'xi-api-key': apiKey, 'content-type': 'application/json' },
          body: JSON.stringify({
            text: texto,
            model_id: this.config.model ?? MODELO_POR_DEFECTO,
          }),
          signal: limitar(signal, ESPERA_MS),
        },
      )
    } catch (err) {
      throw new ContentOsError(`${this.name}: fallo de red`, {
        class: 'retryable',
        provider: this.name,
        cause: err,
      })
    }
    if (!res.ok) throw await fallo(res)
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
