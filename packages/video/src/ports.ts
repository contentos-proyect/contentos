import type { Aspect, Edl } from './edl'

/**
 * Puerto de renderizado.
 *
 * ContentOS no depende de Remotion: depende de ESTA interfaz. Es lo que evita
 * quedar bloqueado por una dependencia única — y aquí importa más de lo normal,
 * porque Remotion **no es open source**: es gratis para individuos y equipos de
 * hasta 3 personas, y a partir de ahí cuesta dinero (ver LICENSING.md).
 *
 * Que exista un segundo motor sin ataduras (FFmpeg) no es redundancia: es el
 * plan de contingencia frente a un cambio de licencia o de tamaño del equipo.
 */

export interface RenderCapabilities {
  /** Texto animado, tipografía compuesta, gráficos de datos. */
  animatedText: boolean
  /** Subtítulos con la palabra en curso resaltada. */
  highlightedCaptions: boolean
  /** Varias capas superpuestas con transparencia y transiciones. */
  compositing: boolean
  /** Efecto Ken Burns sobre imágenes fijas. */
  kenBurns: boolean
  /** Mezcla de audio con ducking. */
  audioDucking: boolean
  /** Renderiza por segmentos y puede reanudar desde un checkpoint. */
  resumable: boolean
}

export interface RenderProgress {
  /** 0..1 */
  progress: number
  stage: 'bundling' | 'preparing' | 'rendering' | 'encoding' | 'done'
  renderedFrames?: number
  totalFrames?: number
}

export interface RenderRequest {
  edl: Edl
  aspect: Aspect
  /** Ruta absoluta del archivo de salida (.mp4). */
  outputPath: string
  /** Directorio de trabajo para temporales y assets. */
  workDir: string
  onProgress?: (p: RenderProgress) => void
  signal?: AbortSignal
  /** Baja la resolución para previsualizar rápido. 1 = completa. */
  scale?: number
  /** Renderiza solo un tramo. Para previsualizar sin pagar el render entero. */
  rangeMs?: { fromMs: number; toMs: number }
  /**
   * Techo de peso del archivo. La calidad no cambia en lo que ya cabe: solo se
   * limita el caudal, que es lo que dispara el peso con clips a pantalla completa.
   */
  maxBytes?: number
}

export interface PlanDePeso {
  videoKbps: number
  audioKbps: number
  /** Por debajo de ~900 kbps, 720p se ve mejor que 1080p con artefactos. */
  escala: number
}

const CAUDAL_MINIMO_KBPS = 150
const MARGEN_CONTENEDOR = 0.97
const CAUDAL_PARA_RESOLUCION_COMPLETA = 900

/** Traduce un techo de peso en caudales para una duración dada. */
export function planDePeso(maxBytes: number, durationMs: number): PlanDePeso {
  const totalKbps = (maxBytes * 8) / 1000 / Math.max(1, durationMs / 1000)
  const audioKbps = totalKbps < 400 ? 64 : 128
  const videoKbps = Math.max(
    CAUDAL_MINIMO_KBPS,
    Math.floor(totalKbps * MARGEN_CONTENEDOR - audioKbps),
  )
  return {
    videoKbps,
    audioKbps,
    escala: videoKbps < CAUDAL_PARA_RESOLUCION_COMPLETA ? 2 / 3 : 1,
  }
}

export interface RenderResult {
  outputPath: string
  bytes: number
  width: number
  height: number
  durationMs: number
  /** Cuánto tardó de verdad, para poder estimar el siguiente. */
  elapsedMs: number
  renderer: string
  engineVersion: string
  /** Renderizado local = 0. Existe para que el libro de costes no mienta. */
  costCents: number
}

export interface Availability {
  ok: boolean
  /** Por qué no está disponible, en lenguaje llano y accionable. */
  reason?: string
  version?: string
}

// ---------------------------------------------------------------------------
// Imagen fija
// ---------------------------------------------------------------------------

/**
 * Un fotograma en vez de un vídeo.
 *
 * Vive aquí, junto al puerto de vídeo, porque es el mismo EDL y el mismo motor:
 * una tarjeta con texto encima de una foto es un documento de una capa de
 * imagen, una forma y un texto, congelado. Ver `still.ts`.
 *
 * No entra en `VideoRenderer` a propósito: Remotion no lo implementa y no se le
 * va a pedir. Un puerto que obliga a la mitad de sus implementaciones a lanzar
 * «no lo hago» no es un puerto, es una mentira con tipos.
 */
export interface StillRequest {
  edl: Edl
  aspect: Aspect
  /** Ruta absoluta del archivo de salida (.jpg). */
  outputPath: string
  workDir: string
  /** Instante del que se saca el fotograma. Cero para una tarjeta. */
  atMs?: number
  /** Calidad JPEG, 1 (mejor) a 31. */
  quality?: number
  scale?: number
  signal?: AbortSignal
}

export interface StillResult {
  outputPath: string
  bytes: number
  width: number
  height: number
  elapsedMs: number
  renderer: string
  engineVersion: string
  /** Renderizado local = 0. Existe para que el libro de costes no mienta. */
  costCents: number
}

export interface VideoRenderer {
  readonly name: string
  readonly capabilities: RenderCapabilities
  /**
   * ¿Está utilizable AHORA? Comprueba binarios, dependencias y permisos.
   * Nunca lanza: devuelve el motivo para que el selector pueda decidir.
   */
  isAvailable(): Promise<Availability>
  render(req: RenderRequest): Promise<RenderResult>
}

// ---------------------------------------------------------------------------
// Selección de motor
// ---------------------------------------------------------------------------

/** Qué capacidades exige un EDL concreto. Se deduce de sus capas, no se declara. */
export function requiredCapabilities(edl: Edl): Partial<RenderCapabilities> {
  const req: Partial<RenderCapabilities> = {}
  for (const l of edl.layers) {
    if (l.kind === 'text') req.animatedText = true
    if (l.kind === 'captions') {
      req.compositing = true
      if (l.highlight) req.highlightedCaptions = true
    }
    if (l.kind === 'image' && l.kenBurns > 0) req.kenBurns = true
    if (l.kind === 'audio' && l.duckToVolume !== null) req.audioDucking = true
    if (l.kind === 'shape') req.compositing = true
  }
  const conAnimacion = edl.layers.filter(
    (l) => l.animation.in !== 'none' || l.animation.out !== 'none',
  )
  if (conAnimacion.length > 0) req.compositing = true
  return req
}

export interface RendererChoice {
  renderer: VideoRenderer
  /** Por qué se eligió este. Va al log y al registro del render. */
  reason: string
  /** Capacidades que el EDL pedía y este motor no cubre. */
  missing: (keyof RenderCapabilities)[]
}

/**
 * Elige motor: el primero disponible que cubra lo que el EDL necesita.
 *
 * Si ninguno cubre todo, se queda con el que menos carencias tenga y las
 * declara en `missing`, en lugar de fallar. Un vídeo sin la palabra resaltada
 * sigue siendo un vídeo; no renderizar nada no sirve a nadie.
 */
export async function chooseRenderer(
  renderers: readonly VideoRenderer[],
  edl: Edl,
): Promise<RendererChoice | null> {
  const necesita = requiredCapabilities(edl)
  const claves = Object.keys(necesita) as (keyof RenderCapabilities)[]

  let mejor: RendererChoice | null = null

  for (const r of renderers) {
    const disponible = await r.isAvailable()
    if (!disponible.ok) continue

    const missing = claves.filter((k) => necesita[k] === true && r.capabilities[k] !== true)
    if (missing.length === 0) {
      return { renderer: r, reason: `${r.name} cubre todo lo que pide el EDL`, missing: [] }
    }
    if (!mejor || missing.length < mejor.missing.length) {
      mejor = {
        renderer: r,
        reason: `${r.name} es el más capaz disponible, pero no cubre: ${missing.join(', ')}`,
        missing,
      }
    }
  }

  return mejor
}
