import { z } from 'zod'

/**
 * EDL — la representación intermedia de vídeo (ADR-0006).
 *
 * Los agentes producen ESTO, nunca comandos de ffmpeg ni JSX. Un compilador
 * determinista lo traduce después al motor que toque.
 *
 * La decisión de diseño que hace que todo lo demás funcione: **las posiciones
 * son relativas (0..1), no píxeles**. Por eso un mismo EDL renderiza a 9:16,
 * 1:1 y 16:9 sin volver a pensar nada — y por eso los tres formatos no cuestan
 * el triple.
 */

// ---------------------------------------------------------------------------
// Formatos
// ---------------------------------------------------------------------------

export const ASPECTS = ['9:16', '1:1', '16:9', '4:5'] as const
export type Aspect = (typeof ASPECTS)[number]

/** Dimensiones canónicas por formato. Suficientes para todas las plataformas. */
export const ASPECT_SIZES: Record<Aspect, { width: number; height: number }> = {
  '9:16': { width: 1080, height: 1920 },
  '1:1': { width: 1080, height: 1080 },
  '16:9': { width: 1920, height: 1080 },
  '4:5': { width: 1080, height: 1350 },
}

/**
 * Zona segura por formato: fracción del alto que hay que dejar libre arriba y
 * abajo para que la interfaz de la plataforma no tape el texto.
 *
 * En vertical es donde más duele: TikTok e Instagram superponen la descripción,
 * los botones y el nombre de usuario. Un titular perfectamente centrado que
 * queda debajo del botón de "seguir" es contenido perdido.
 */
export const SAFE_AREA: Record<Aspect, { top: number; bottom: number }> = {
  '9:16': { top: 0.12, bottom: 0.2 },
  '4:5': { top: 0.08, bottom: 0.12 },
  '1:1': { top: 0.06, bottom: 0.06 },
  '16:9': { top: 0.05, bottom: 0.05 },
}

/**
 * Qué formato quiere cada sitio, en orden de preferencia.
 *
 * Se usa para responder a la única pregunta que separa un guion de un envío:
 * de los archivos que salieron de este timeline, **cuál subo a esta cuenta**.
 * Es una lista y no un formato único a propósito — el sistema renderiza lo que
 * el timeline pida, que puede no incluir el preferido, y subir un 1:1 a YouTube
 * es infinitamente mejor que no subir nada.
 *
 * YouTube es el único con dos respuestas legítimas: 16:9 es un vídeo del canal
 * y 9:16 de menos de tres minutos es un Short. Se prefiere el horizontal porque
 * es el formato del canal; el vertical entra solo cuando es lo que hay, que es
 * justo lo que pasa con las piezas cortas que produce el plan.
 */
export const ASPECTOS_POR_PLATAFORMA: Record<string, readonly Aspect[]> = {
  youtube: ['16:9', '9:16', '1:1', '4:5'],
  tiktok: ['9:16', '4:5', '1:1', '16:9'],
  instagram: ['9:16', '4:5', '1:1', '16:9'],
  facebook: ['9:16', '1:1', '4:5', '16:9'],
  x: ['16:9', '1:1', '9:16', '4:5'],
  blog: ['16:9', '1:1', '4:5', '9:16'],
  // El ensayo recorre el mismo circuito que los demás: si eligiera distinto,
  // probaría un camino que nadie va a usar.
  'dry-run': ['9:16', '1:1', '16:9', '4:5'],
}

/**
 * El formato que toca para una plataforma, entre los que existen de verdad.
 *
 * Devuelve `null` cuando no hay ninguno: quien pregunta necesita distinguir
 * «este sitio prefiere otra cosa» de «no hay vídeo», y las dos respuestas
 * llevan a sitios muy distintos.
 */
export function aspectoParaPlataforma(
  platform: string,
  disponibles: readonly string[],
): Aspect | null {
  const orden = ASPECTOS_POR_PLATAFORMA[platform] ?? ASPECTS
  for (const a of orden) if (disponibles.includes(a)) return a
  // Una plataforma desconocida, o un formato que no está en la lista: se coge
  // el primero que haya antes que devolver nada.
  return disponibles.find((d): d is Aspect => ASPECTS.includes(d as Aspect)) ?? null
}

// ---------------------------------------------------------------------------
// Piezas comunes
// ---------------------------------------------------------------------------

/** Rectángulo en coordenadas relativas: 0 = borde izquierdo/superior, 1 = derecho/inferior. */
const RectSchema = z.object({
  x: z.number().min(-1).max(2).default(0.5),
  y: z.number().min(-1).max(2).default(0.5),
  width: z.number().min(0).max(3).default(0.9),
  height: z.number().min(0).max(3).default(0.3),
  /** Punto de anclaje: 'center' centra en (x,y); 'topLeft' lo usa como esquina. */
  anchor: z.enum(['center', 'topLeft']).default('center'),
  rotation: z.number().min(-180).max(180).default(0),
})
export type Rect = z.output<typeof RectSchema>

const AnimationSchema = z.object({
  in: z
    .enum(['none', 'fade', 'slideUp', 'slideDown', 'slideLeft', 'slideRight', 'scale'])
    .default('fade'),
  out: z
    .enum(['none', 'fade', 'slideUp', 'slideDown', 'slideLeft', 'slideRight', 'scale'])
    .default('fade'),
  inMs: z.number().min(0).max(5000).default(300),
  outMs: z.number().min(0).max(5000).default(300),
})

const TypographySchema = z.object({
  /** Tamaño relativo al ALTO del lienzo: 0.06 ≈ 115 px en 1920. */
  size: z.number().min(0.01).max(0.5).default(0.06),
  weight: z.number().int().min(100).max(900).default(700),
  color: z.string().default('#ffffff'),
  align: z.enum(['left', 'center', 'right']).default('center'),
  lineHeight: z.number().min(0.8).max(3).default(1.15),
  /** Contorno oscuro: sin él, el texto blanco desaparece sobre fondos claros. */
  stroke: z.number().min(0).max(20).default(0),
  strokeColor: z.string().default('#000000'),
  shadow: z.boolean().default(true),
  uppercase: z.boolean().default(false),
  /** Fondo tras el texto. `null` = sin caja. */
  background: z.string().nullable().default(null),
})

/**
 * Valores por defecto ya resueltos.
 *
 * Zod v4 cambió la semántica de `.default()`: espera el tipo de SALIDA
 * completo, no un objeto parcial de entrada. Parsearlos una vez aquí
 * funciona igual en v3 y en v4, y deja el defecto visible en un solo sitio.
 */
const RECT_DEFECTO = RectSchema.parse({})
const ANIM_DEFECTO = AnimationSchema.parse({})
const TIPO_DEFECTO = TypographySchema.parse({})

const BaseLayer = {
  id: z.string().min(1),
  startMs: z.number().min(0).default(0),
  durationMs: z.number().min(1),
  /** Orden de pintado. Mayor = más arriba. */
  z: z.number().int().min(0).max(999).default(10),
  opacity: z.number().min(0).max(1).default(1),
  animation: AnimationSchema.default(ANIM_DEFECTO),
}

// ---------------------------------------------------------------------------
// Capas
// ---------------------------------------------------------------------------

const SolidLayer = z.object({
  ...BaseLayer,
  kind: z.literal('solid'),
  color: z.string().default('#000000'),
  /** Degradado CSS opcional; si está, gana sobre `color`. */
  gradient: z.string().nullable().default(null),
})

const VideoLayer = z.object({
  ...BaseLayer,
  kind: z.literal('video'),
  src: z.string().min(1),
  /** Recorte dentro del archivo de origen. */
  trimStartMs: z.number().min(0).default(0),
  volume: z.number().min(0).max(2).default(1),
  playbackRate: z.number().min(0.25).max(4).default(1),
  fit: z.enum(['cover', 'contain']).default('cover'),
  rect: RectSchema.default(RECT_DEFECTO),
  muted: z.boolean().default(false),
})

const ImageLayer = z.object({
  ...BaseLayer,
  kind: z.literal('image'),
  src: z.string().min(1),
  fit: z.enum(['cover', 'contain']).default('cover'),
  rect: RectSchema.default(RECT_DEFECTO),
  /** Zoom lento tipo Ken Burns. Da vida al B-roll estático casi gratis. */
  kenBurns: z.number().min(0).max(0.5).default(0),
})

const TextLayer = z.object({
  ...BaseLayer,
  kind: z.literal('text'),
  text: z.string(),
  rect: RectSchema.default(RECT_DEFECTO),
  typography: TypographySchema.default(TIPO_DEFECTO),
})

/** Un tramo de subtítulo. Los tiempos vienen de la transcripción. */
const CaptionCue = z.object({
  fromMs: z.number().min(0),
  toMs: z.number().min(0),
  text: z.string(),
})

const CaptionsLayer = z.object({
  ...BaseLayer,
  kind: z.literal('captions'),
  cues: z.array(CaptionCue).min(1),
  rect: RectSchema.default(RectSchema.parse({ x: 0.5, y: 0.78, width: 0.86, height: 0.2 })),
  typography: TypographySchema.default(TIPO_DEFECTO),
  /** Resalta la palabra en curso. Es lo que sube la retención en vertical. */
  highlight: z.boolean().default(false),
  highlightColor: z.string().default('#f0b429'),
})

const AudioLayer = z.object({
  ...BaseLayer,
  kind: z.literal('audio'),
  src: z.string().min(1),
  volume: z.number().min(0).max(2).default(1),
  trimStartMs: z.number().min(0).default(0),
  fadeInMs: z.number().min(0).default(0),
  fadeOutMs: z.number().min(0).default(0),
  /** Baja la música cuando hay voz. Sin esto la narración no se entiende. */
  duckToVolume: z.number().min(0).max(1).nullable().default(null),
})

const ShapeLayer = z.object({
  ...BaseLayer,
  kind: z.literal('shape'),
  shape: z.enum(['rect', 'circle', 'progressBar']).default('rect'),
  color: z.string().default('#f0b429'),
  rect: RectSchema.default(RECT_DEFECTO),
  radius: z.number().min(0).max(1).default(0.02),
})

export const LayerSchema = z.discriminatedUnion('kind', [
  SolidLayer,
  VideoLayer,
  ImageLayer,
  TextLayer,
  CaptionsLayer,
  AudioLayer,
  ShapeLayer,
])
export type Layer = z.output<typeof LayerSchema>
export type LayerKind = Layer['kind']

// ---------------------------------------------------------------------------
// Documento
// ---------------------------------------------------------------------------

const ThemeSchema = z.object({
  fontFamily: z.string().default('Inter, system-ui, sans-serif'),
  primary: z.string().default('#f0b429'),
  background: z.string().default('#0b0d10'),
  foreground: z.string().default('#ffffff'),
})

const THEME_DEFECTO = ThemeSchema.parse({})

export const EdlSchema = z
  .object({
    version: z.literal(1).default(1),
    /** Identificador legible; acaba en el nombre del archivo de salida. */
    slug: z
      .string()
      .min(1)
      .regex(/^[a-z0-9-]+$/, 'El slug va en minúsculas, dígitos y guiones'),
    title: z.string().default(''),
    fps: z.number().int().min(1).max(120).default(30),
    durationMs: z
      .number()
      .int()
      .min(100)
      .max(3 * 60 * 60 * 1000),
    /** Formatos a producir. Todos salen del MISMO documento. */
    formats: z.array(z.enum(ASPECTS)).min(1).default(['9:16']),
    theme: ThemeSchema.default(THEME_DEFECTO),
    layers: z.array(LayerSchema).default([]),
    /** Procedencia: de dónde salió cada dato. Permite auditar el vídeo. */
    provenance: z.record(z.string(), z.string()).default({}),
  })
  .superRefine((edl, ctx) => {
    const ids = new Set<string>()
    for (const l of edl.layers) {
      if (ids.has(l.id)) ctx.addIssue({ code: 'custom', message: `Capa duplicada: "${l.id}"` })
      ids.add(l.id)
      if (l.startMs >= edl.durationMs) {
        ctx.addIssue({
          code: 'custom',
          message: `La capa "${l.id}" empieza en ${l.startMs}ms, fuera de la duración (${edl.durationMs}ms)`,
        })
      }
    }
    for (const l of edl.layers) {
      if (l.kind !== 'captions') continue
      for (const cue of l.cues) {
        if (cue.toMs <= cue.fromMs) {
          ctx.addIssue({
            code: 'custom',
            message: `Subtítulo con tiempos invertidos en "${l.id}": ${cue.fromMs}→${cue.toMs}`,
          })
        }
      }
    }
  })

export type Edl = z.output<typeof EdlSchema>
export type EdlInput = z.input<typeof EdlSchema>

export function parseEdl(input: unknown): Edl {
  return EdlSchema.parse(input)
}

export function safeParseEdl(
  input: unknown,
): { ok: true; edl: Edl } | { ok: false; error: string } {
  const r = EdlSchema.safeParse(input)
  return r.success
    ? { ok: true, edl: r.data }
    : {
        ok: false,
        error: r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      }
}

// ---------------------------------------------------------------------------
// Utilidades puras
// ---------------------------------------------------------------------------

export const msToFrames = (ms: number, fps: number): number => Math.round((ms / 1000) * fps)
export const framesToMs = (frames: number, fps: number): number => Math.round((frames / fps) * 1000)

/**
 * Huella del contenido, para saltarse renders idénticos.
 *
 * Deliberadamente NO incluye `formats`: cada formato se renderiza por separado
 * y se cachea por su cuenta, así que añadir un cuarto formato no invalida los
 * tres que ya estaban hechos.
 */
export function edlFingerprint(edl: Edl, aspect: Aspect): string {
  const { formats: _formats, ...resto } = edl
  const json = JSON.stringify({ ...resto, aspect }, Object.keys({ ...resto, aspect }).sort())
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < json.length; i++) {
    h1 = Math.imul(h1 ^ json.charCodeAt(i), 0x01000193) >>> 0
    h2 = Math.imul(h2 + json.charCodeAt(i), 0x85ebca6b) >>> 0
  }
  return (h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')).slice(0, 16)
}

/** Capas visibles en un instante, ya ordenadas para pintar. */
export function layersAt(edl: Edl, ms: number): Layer[] {
  return edl.layers
    .filter((l) => ms >= l.startMs && ms < l.startMs + l.durationMs)
    .sort((a, b) => a.z - b.z)
}

/** ¿Alguna capa se sale de la zona segura de este formato? */
export function outsideSafeArea(edl: Edl, aspect: Aspect): string[] {
  const safe = SAFE_AREA[aspect]
  const fuera: string[] = []
  for (const l of edl.layers) {
    if (l.kind !== 'text' && l.kind !== 'captions') continue
    const rect = l.rect
    const top = rect.anchor === 'center' ? rect.y - rect.height / 2 : rect.y
    const bottom = top + rect.height
    if (top < safe.top || bottom > 1 - safe.bottom) fuera.push(l.id)
  }
  return fuera
}

/**
 * Recorta un EDL a una ventana temporal. Útil para previsualizar sin
 * renderizar el vídeo entero.
 *
 * La parte delicada es la capa que ya había empezado antes de la ventana: hay
 * que descontar el trozo perdido de su duración Y avanzar el punto de entrada
 * del material de origen. Si no, una previsualización a partir del segundo 30
 * reproduciría el clip desde su principio.
 */
export function sliceEdl(edl: Edl, fromMs: number, toMs: number): Edl {
  const layers = edl.layers
    .filter((l) => l.startMs < toMs && l.startMs + l.durationMs > fromMs)
    .map((l) => {
      const inicioVisible = Math.max(fromMs, l.startMs)
      const finVisible = Math.min(toMs, l.startMs + l.durationMs)
      const recortadoAlInicio = inicioVisible - l.startMs

      const base = {
        ...l,
        startMs: inicioVisible - fromMs,
        durationMs: Math.max(1, finVisible - inicioVisible),
      }

      // Vídeo y audio llevan un puntero dentro del archivo de origen: si la
      // capa se recorta por delante, ese puntero tiene que avanzar lo mismo.
      if ((base.kind === 'video' || base.kind === 'audio') && recortadoAlInicio > 0) {
        return { ...base, trimStartMs: base.trimStartMs + recortadoAlInicio }
      }
      return base
    })
  return { ...edl, durationMs: toMs - fromMs, layers: layers as Layer[] }
}
