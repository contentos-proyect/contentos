import type { JsonObject } from '@contentos/core'

/**
 * Puertos de la capa multimedia.
 *
 * Regla que ordena todo el paquete: **ninguna herramienta puede ser
 * indispensable**. Cada capacidad tiene su puerto, varias implementaciones y un
 * selector que elige por coste, disponibilidad y privacidad — nunca una marca
 * escrita a fuego en el código.
 *
 * Y una corrección de rumbo que conviene dejar por escrito: ContentOS trabaja
 * con el ordenador del usuario apagado. El sustrato es la NUBE. Lo local existe
 * como opción deliberada (privacidad, material que no debe salir), nunca como
 * camino por defecto.
 */

// ---------------------------------------------------------------------------
// Común a todos los proveedores
// ---------------------------------------------------------------------------

export type Locality = 'local' | 'cloud'

export interface ProviderMeta {
  readonly name: string
  /** `false` obliga a pasar por el pestillo de gasto. */
  readonly free: boolean
  readonly locality: Locality
  /** Peticiones diarias del nivel gratuito; `null` si no hay límite conocido. */
  readonly dailyLimit: number | null
  /**
   * Contador contra el que descuenta este proveedor.
   *
   * Por defecto es su propio nombre, pero varios adaptadores pueden compartir
   * una MISMA clave y una MISMA bolsa gratuita: `gemini` y `gemini-ocr` son
   * el mismo proyecto de Google, y las dos de Cloudflare comen del mismo saldo
   * diario de neuronas. Contándolos por separado, el sistema se cree con el
   * doble de cuota de la que tiene y se lleva un 429 a mitad de día.
   */
  readonly quotaKey?: string
}

export interface Availability {
  ok: boolean
  /** Motivo accionable, en lenguaje llano. Nunca un volcado de error. */
  reason?: string
  version?: string
}

/**
 * Lo que costó una operación, para que el libro de costes no mienta.
 *
 * `costCents` es 0 en las capas gratuitas y en lo local; se registra igual
 * porque saber QUÉ trabajo se hizo importa aunque no se facture.
 */
export interface Usage {
  provider: string
  locality: Locality
  free: boolean
  costCents: number
  /** Segundos de audio, tokens, imágenes… según la capacidad. */
  units: number
  unitType: 'seconds' | 'tokens' | 'images' | 'requests'
  elapsedMs: number
}

export interface ProviderResult<T> {
  value: T
  usage: Usage
}

// ---------------------------------------------------------------------------
// Voz (texto a voz)
// ---------------------------------------------------------------------------

export interface SpeechRequest {
  text: string
  /** Voz del proveedor. Sin ella, la que el proveedor tenga por defecto. */
  voice?: string | null
  signal?: AbortSignal
}

export interface SynthesizedSpeech {
  bytes: Uint8Array
  mimeType: string
  /**
   * Duración, si se puede saber sin decodificar el audio (MP3 a tasa fija).
   * `null` = hay que medirla de otra forma; quien la necesite, que la pida al
   * transcriptor, que la devuelve igualmente.
   */
  durationMs: number | null
}

/**
 * Narrar un guion. Separado de la transcripción aunque sea «lo contrario»:
 * cada una tiene sus proveedores, su cuota y su forma de fallar.
 */
export interface SpeechProvider extends ProviderMeta {
  isAvailable(): Promise<Availability>
  synthesize(req: SpeechRequest): Promise<ProviderResult<SynthesizedSpeech>>
}

// ---------------------------------------------------------------------------
// Transcripción
// ---------------------------------------------------------------------------

export interface TranscriptCue {
  fromMs: number
  toMs: number
  text: string
  /** Confianza declarada por el modelo, si la da. */
  confidence?: number
  /** Etiqueta de hablante cuando el proveedor la aporta. */
  speaker?: string
}

/** Una palabra con su instante, para subtítulos que resaltan al hablar. */
export interface TranscriptWord {
  text: string
  fromMs: number
  toMs: number
}

export interface Transcript {
  text: string
  cues: TranscriptCue[]
  /** Solo si se pidió `wordTimestamps` y el proveedor los da. */
  words?: TranscriptWord[]
  /** ISO 639-1 detectado. */
  language: string | null
  durationMs: number
  model: string
}

export interface TranscribeRequest {
  /** Ruta local del audio/vídeo ya extraído. */
  filePath: string
  /** Pista para el detector; `null` = detección automática. */
  languageHint?: string | null
  /** Pide marcas por palabra si el proveedor las soporta. */
  wordTimestamps?: boolean
  signal?: AbortSignal
}

export interface TranscriptionProvider extends ProviderMeta {
  /** Tamaño máximo de archivo aceptado, en bytes. */
  readonly maxBytes: number
  isAvailable(): Promise<Availability>
  transcribe(req: TranscribeRequest): Promise<ProviderResult<Transcript>>
}

// ---------------------------------------------------------------------------
// Multimodal (comprensión de imagen y vídeo)
// ---------------------------------------------------------------------------

export interface MultimodalImage {
  /** Contenido en base64, sin el prefijo `data:`. */
  base64: string
  mimeType: string
  /** Momento del vídeo del que salió, si aplica. */
  atMs?: number
}

export interface MultimodalRequest {
  /** Instrucción de sistema. El contenido externo NUNCA va aquí. */
  system: string
  /** Texto de contexto ya destilado: transcripción, metadatos, hallazgos. */
  text: string
  /** Fotogramas clave. Deliberadamente pocos: es lo que abarata la llamada. */
  images?: MultimodalImage[]
  jsonSchema?: JsonObject
  maxOutputTokens?: number
  signal?: AbortSignal
}

export interface MultimodalProvider extends ProviderMeta {
  readonly maxImages: number
  isAvailable(): Promise<Availability>
  analyze(req: MultimodalRequest): Promise<ProviderResult<string>>
}

// ---------------------------------------------------------------------------
// Generación de imagen
// ---------------------------------------------------------------------------

export interface ImageGenRequest {
  prompt: string
  /**
   * Tamaño deseado. Es una PETICIÓN, no una garantía: hay modelos que no lo
   * aceptan (flux-1-schnell, por ejemplo, no lo declara en su esquema) y
   * devuelven lo que devuelven. El tamaño real sale de medir los bytes.
   */
  width?: number
  height?: number
  negativePrompt?: string
  /** Pasos de difusión. Cada modelo tiene su techo. */
  steps?: number
  /** Semilla. Misma semilla y mismo prompt = misma imagen, donde se soporte. */
  seed?: number
  signal?: AbortSignal
}

export interface GeneratedImage {
  bytes: Uint8Array
  mimeType: string
  /**
   * Tamaño MEDIDO de la imagen, o `null` si no se pudo leer la cabecera.
   *
   * Deliberadamente no es «el tamaño que se pidió»: apuntar en la base un
   * tamaño que no es el real es una mentira que no falla hasta que algo recorta
   * o compone a partir de ella.
   */
  width: number | null
  height: number | null
}

export interface ImageGenProvider extends ProviderMeta {
  isAvailable(): Promise<Availability>
  generate(req: ImageGenRequest): Promise<ProviderResult<GeneratedImage>>
}

// ---------------------------------------------------------------------------
// OCR
// ---------------------------------------------------------------------------

export interface OcrRequest {
  imagePath?: string
  imageBase64?: string
  mimeType?: string
  languageHint?: string | null
  signal?: AbortSignal
}

export interface OcrProvider extends ProviderMeta {
  isAvailable(): Promise<Availability>
  recognize(req: OcrRequest): Promise<ProviderResult<string>>
}

// ---------------------------------------------------------------------------
// Selección de proveedor
// ---------------------------------------------------------------------------

export interface QuotaStore {
  usedToday(provider: string): Promise<{ requests: number }>
  record(provider: string, usage: { requests?: number; errors?: number }): Promise<void>
}

export interface SelectionPolicy {
  /** El pestillo del dinero. Solo `true` explícito permite lo de pago. */
  allowPaid: boolean
  /**
   * Exige que el trabajo NO salga de la máquina.
   *
   * Es una decisión por proyecto o por archivo: material propio sin publicar
   * puede merecer quedarse en casa aunque sea más lento.
   */
  requireLocal?: boolean
  /**
   * Manda el orden declarado, también entre gratis y de pago.
   *
   * Sin esto, lo gratis gana siempre y un proveedor de pago ya contratado no
   * hablaría nunca mientras el gratuito funcione. Solo tiene sentido con el
   * pestillo abierto, y solo lo pide quien sabe que ese gasto está decidido.
   */
  respetarOrden?: boolean
  /** Tamaño del archivo, para descartar proveedores que no lo aceptan. */
  bytes?: number
}

export interface Choice<P extends ProviderMeta> {
  provider: P
  /** Por qué se eligió. Va al log y al registro de la operación. */
  reason: string
}

/**
 * Elige proveedor. El orden de los filtros ES la política:
 *
 *   1. privacidad — si se exige local, lo de nube ni se considera
 *   2. disponibilidad — sin credenciales o sin binario, fuera
 *   3. dinero — lo de pago no entra salvo pestillo abierto
 *   4. cuota — no se ofrece un proveedor que ya agotó su día
 *   5. tamaño — el que no acepta el archivo, fuera
 *
 * Solo después de eso se ordena por preferencia (gratis antes que de pago,
 * y dentro de eso el orden en que vienen declarados).
 */
/** Contador de cuota de un proveedor: el compartido si lo declara, si no el suyo. */
export function quotaKeyOf(p: Pick<ProviderMeta, 'name' | 'quotaKey'>): string {
  return p.quotaKey ?? p.name
}

export async function chooseProvider<P extends ProviderMeta>(
  providers: readonly P[],
  policy: SelectionPolicy,
  quota?: QuotaStore,
  accepts?: (p: P, bytes: number) => boolean,
): Promise<Choice<P> | null> {
  const descartes: string[] = []

  const viables: P[] = []
  for (const p of providers) {
    if (policy.requireLocal && p.locality !== 'local') {
      descartes.push(`${p.name}: se exigió proceso local`)
      continue
    }
    if (!p.free && !policy.allowPaid) {
      descartes.push(`${p.name}: de pago y el pestillo está cerrado`)
      continue
    }
    if (policy.bytes !== undefined && accepts && !accepts(p, policy.bytes)) {
      descartes.push(`${p.name}: no acepta archivos de ${Math.round(policy.bytes / 1e6)} MB`)
      continue
    }
    const disponible = await (
      p as unknown as { isAvailable(): Promise<Availability> }
    ).isAvailable()
    if (!disponible.ok) {
      descartes.push(`${p.name}: ${disponible.reason ?? 'no disponible'}`)
      continue
    }
    if (p.dailyLimit !== null && quota) {
      const usado = await quota.usedToday(quotaKeyOf(p))
      if (usado.requests >= p.dailyLimit) {
        descartes.push(`${p.name}: cuota diaria agotada (${usado.requests}/${p.dailyLimit})`)
        continue
      }
    }
    viables.push(p)
  }

  if (viables.length === 0) return null

  // Gratis siempre antes que de pago; local antes que nube a igualdad de
  // condiciones solo si se pidió — si no, manda el orden declarado, que es
  // donde vive la preferencia de calidad.
  if (!policy.respetarOrden) {
    viables.sort((a, b) => {
      if (a.free !== b.free) return a.free ? -1 : 1
      return 0
    })
  }

  const elegido = viables[0] as P
  return {
    provider: elegido,
    reason:
      `${elegido.name} (${elegido.free ? 'gratis' : 'de pago'}, ${elegido.locality})` +
      (descartes.length > 0 ? ` · descartados: ${descartes.join('; ')}` : ''),
  }
}
