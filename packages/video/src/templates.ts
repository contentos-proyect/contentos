import { SAFE_AREA, parseEdl, type Aspect, type Edl, type EdlInput } from './edl'

/**
 * Plantillas reutilizables: datos → EDL.
 *
 * Los agentes NO construyen EDLs a mano. Llaman a una plantilla con datos
 * tipados y reciben un timeline válido. Esto es lo que evita que cada agente
 * reinvente la maquetación, y lo que hace que cambiar el estilo de todos los
 * vídeos de un proyecto sea tocar una función, no cien documentos.
 *
 * Todas respetan la zona segura del formato vertical: un titular perfectamente
 * centrado que queda debajo del botón de "seguir" es contenido perdido.
 */

export interface Theme {
  fontFamily?: string
  primary?: string
  background?: string
  foreground?: string
}

/**
 * El tema cuando no se dice otro.
 *
 * Se exporta porque las plantillas de imagen fija (`still.ts`) parten del mismo
 * sitio: dos tablas de colores por defecto acabarían dando una tarjeta que no
 * se parece al vídeo del mismo proyecto.
 */
export const TEMA_POR_DEFECTO = {
  fontFamily: 'Inter, system-ui, sans-serif',
  primary: '#f0b429',
  background: '#0b0d10',
  foreground: '#ffffff',
}

/** Centro vertical útil de un formato, ya descontada la zona segura. */
export function safeCenterY(aspect: Aspect): number {
  const s = SAFE_AREA[aspect]
  return s.top + (1 - s.top - s.bottom) / 2
}

// ---------------------------------------------------------------------------
// Resumen de hallazgos
// ---------------------------------------------------------------------------

export interface DigestItem {
  title: string
  /** De dónde salió. Se pinta pequeño: la atribución no es opcional. */
  source?: string | undefined
  url?: string | undefined
  /** Imagen de fondo para este tramo, relativa a la carpeta pública. */
  image?: string | undefined
}

export interface NewsDigestInput {
  slug: string
  /** Rótulo de portada. Ej.: "Vacas · lo que encontré hoy". */
  headline: string
  items: DigestItem[]
  theme?: Theme
  formats?: Aspect[]
  /** Segundos por hallazgo. Menos de 2,5 no da tiempo a leer. */
  secondsPerItem?: number
  fps?: number
  /** Música de fondo, relativa a la carpeta pública. */
  music?: string | undefined
}

/**
 * Vídeo de resumen: portada + un tramo por hallazgo, con su fuente.
 *
 * Es el puente directo entre la fase 2 y el vídeo: lo que el agente
 * investigador encontró se convierte en una pieza publicable sin intervención.
 */
export function newsDigestEdl(input: NewsDigestInput): Edl {
  const theme = { ...TEMA_POR_DEFECTO, ...input.theme }
  const fps = input.fps ?? 30
  const porItem = Math.max(2.5, input.secondsPerItem ?? 3.5) * 1000
  const portada = 2500
  const items = input.items.slice(0, 8)
  const total = portada + items.length * porItem

  const formats = input.formats ?? ['9:16']
  // La maquetación se calcula para el formato MÁS estrecho de los pedidos: lo
  // que cabe en vertical cabe en horizontal, nunca al revés.
  const referencia: Aspect = formats.includes('9:16') ? '9:16' : (formats[0] as Aspect)
  const centro = safeCenterY(referencia)

  const layers: EdlInput['layers'] = [
    { id: 'fondo', kind: 'solid', durationMs: total, color: theme.background, z: 0 },
    {
      id: 'barra',
      kind: 'shape',
      shape: 'progressBar',
      durationMs: total,
      color: theme.primary,
      rect: { x: 0.5, y: 0.985, width: 0.9, height: 0.006, anchor: 'center', rotation: 0 },
      z: 900,
      animation: { in: 'none', out: 'none', inMs: 0, outMs: 0 },
    },
    // --- Portada ---
    {
      id: 'portada',
      kind: 'text',
      startMs: 0,
      durationMs: portada,
      text: input.headline,
      z: 100,
      rect: { x: 0.5, y: centro, width: 0.86, height: 0.34, anchor: 'center', rotation: 0 },
      typography: {
        size: referencia === '9:16' ? 0.055 : 0.075,
        weight: 800,
        color: theme.foreground,
        stroke: 2,
        uppercase: true,
      },
      animation: { in: 'scale', out: 'fade', inMs: 500, outMs: 300 },
    },
    {
      id: 'acento',
      kind: 'shape',
      shape: 'rect',
      startMs: 300,
      durationMs: portada - 300,
      color: theme.primary,
      rect: { x: 0.5, y: centro + 0.13, width: 0.16, height: 0.008, anchor: 'center', rotation: 0 },
      z: 101,
      animation: { in: 'fade', out: 'fade', inMs: 400, outMs: 200 },
    },
  ]

  items.forEach((item, i) => {
    const start = portada + i * porItem
    const idx = i + 1

    if (item.image) {
      layers.push({
        id: `img-${idx}`,
        kind: 'image',
        startMs: start,
        durationMs: porItem,
        src: item.image,
        fit: 'cover',
        // Ken Burns suave: da vida a una imagen fija por coste casi nulo.
        kenBurns: 0.08,
        opacity: 0.45,
        rect: { x: 0.5, y: 0.5, width: 1, height: 1, anchor: 'center', rotation: 0 },
        z: 5,
        animation: { in: 'fade', out: 'fade', inMs: 400, outMs: 400 },
      })
    }

    layers.push({
      id: `num-${idx}`,
      kind: 'text',
      startMs: start,
      durationMs: porItem,
      text: String(idx).padStart(2, '0'),
      z: 90,
      rect: { x: 0.5, y: centro - 0.17, width: 0.3, height: 0.09, anchor: 'center', rotation: 0 },
      typography: { size: 0.05, weight: 800, color: theme.primary, shadow: false },
      animation: { in: 'slideDown', out: 'fade', inMs: 350, outMs: 250 },
    })

    layers.push({
      id: `titulo-${idx}`,
      kind: 'text',
      startMs: start + 120,
      durationMs: porItem - 120,
      text: item.title,
      z: 100,
      rect: { x: 0.5, y: centro, width: 0.86, height: 0.3, anchor: 'center', rotation: 0 },
      typography: {
        size: referencia === '9:16' ? 0.042 : 0.055,
        weight: 700,
        color: theme.foreground,
        stroke: 2,
        lineHeight: 1.25,
      },
      animation: { in: 'slideUp', out: 'fade', inMs: 400, outMs: 250 },
    })

    if (item.source) {
      layers.push({
        id: `fuente-${idx}`,
        kind: 'text',
        startMs: start + 250,
        durationMs: porItem - 250,
        text: item.source,
        z: 95,
        rect: { x: 0.5, y: centro + 0.19, width: 0.8, height: 0.06, anchor: 'center', rotation: 0 },
        typography: { size: 0.022, weight: 500, color: theme.primary, shadow: true },
        animation: { in: 'fade', out: 'fade', inMs: 400, outMs: 200 },
      })
    }
  })

  if (input.music) {
    layers.push({
      id: 'musica',
      kind: 'audio',
      startMs: 0,
      durationMs: total,
      src: input.music,
      volume: 0.25,
      fadeInMs: 800,
      fadeOutMs: 1200,
    })
  }

  return parseEdl({
    slug: input.slug,
    title: input.headline,
    fps,
    durationMs: Math.round(total),
    formats,
    theme,
    layers,
    provenance: Object.fromEntries(
      items.map((it, i) => [`titulo-${i + 1}`, it.url ?? it.source ?? 'sin procedencia']),
    ),
  })
}

// ---------------------------------------------------------------------------
// Clip con subtítulos
// ---------------------------------------------------------------------------

export interface CaptionedClipInput {
  slug: string
  videoSrc: string
  cues: { fromMs: number; toMs: number; text: string }[]
  durationMs: number
  title?: string | undefined
  theme?: Theme
  formats?: Aspect[]
  fps?: number
  highlight?: boolean
  trimStartMs?: number
}

/**
 * Un clip hablado con subtítulos quemados.
 *
 * Es la forma del vídeo que llegará en la fase 3, cuando exista transcripción.
 * La plantilla ya está lista para recibir sus tramos.
 */
export function captionedClipEdl(input: CaptionedClipInput): Edl {
  const theme = { ...TEMA_POR_DEFECTO, ...input.theme }
  const formats = input.formats ?? ['9:16']
  const referencia: Aspect = formats.includes('9:16') ? '9:16' : (formats[0] as Aspect)
  const safe = SAFE_AREA[referencia]

  const layers: EdlInput['layers'] = [
    { id: 'fondo', kind: 'solid', durationMs: input.durationMs, color: theme.background, z: 0 },
    {
      id: 'clip',
      kind: 'video',
      durationMs: input.durationMs,
      src: input.videoSrc,
      trimStartMs: input.trimStartMs ?? 0,
      fit: 'cover',
      rect: { x: 0.5, y: 0.5, width: 1, height: 1, anchor: 'center', rotation: 0 },
      z: 10,
      animation: { in: 'none', out: 'none', inMs: 0, outMs: 0 },
    },
    {
      id: 'subtitulos',
      kind: 'captions',
      durationMs: input.durationMs,
      cues: input.cues,
      highlight: input.highlight ?? true,
      highlightColor: theme.primary,
      z: 200,
      // Justo por encima de la zona que tapa la interfaz de la plataforma.
      rect: {
        x: 0.5,
        y: 1 - safe.bottom - 0.09,
        width: 0.88,
        height: 0.16,
        anchor: 'center',
        rotation: 0,
      },
      typography: {
        size: 0.038,
        weight: 800,
        color: theme.foreground,
        stroke: 6,
        uppercase: false,
      },
      animation: { in: 'none', out: 'none', inMs: 0, outMs: 0 },
    },
  ]

  if (input.title) {
    layers.push({
      id: 'rotulo',
      kind: 'text',
      startMs: 0,
      durationMs: Math.min(3000, input.durationMs),
      text: input.title,
      z: 210,
      rect: {
        x: 0.5,
        y: safe.top + 0.07,
        width: 0.86,
        height: 0.14,
        anchor: 'center',
        rotation: 0,
      },
      typography: {
        size: 0.04,
        weight: 800,
        color: theme.foreground,
        stroke: 3,
        background: 'rgba(0,0,0,0.35)',
      },
      animation: { in: 'slideDown', out: 'fade', inMs: 450, outMs: 400 },
    })
  }

  return parseEdl({
    slug: input.slug,
    title: input.title ?? '',
    fps: input.fps ?? 30,
    durationMs: input.durationMs,
    formats,
    theme,
    layers,
  })
}

// ---------------------------------------------------------------------------
// Tarjeta de cita
// ---------------------------------------------------------------------------

export interface QuoteCardInput {
  slug: string
  quote: string
  attribution?: string | undefined
  durationMs?: number
  theme?: Theme
  formats?: Aspect[]
  backgroundImage?: string | undefined
}

/** Una afirmación con su atribución. La pieza más simple y la más reutilizada. */
export function quoteCardEdl(input: QuoteCardInput): Edl {
  const theme = { ...TEMA_POR_DEFECTO, ...input.theme }
  const durationMs = input.durationMs ?? 5000
  const formats = input.formats ?? ['1:1']
  const referencia: Aspect = formats.includes('9:16') ? '9:16' : (formats[0] as Aspect)
  const centro = safeCenterY(referencia)

  const layers: EdlInput['layers'] = [
    { id: 'fondo', kind: 'solid', durationMs, color: theme.background, z: 0 },
  ]

  if (input.backgroundImage) {
    layers.push({
      id: 'imagen',
      kind: 'image',
      durationMs,
      src: input.backgroundImage,
      fit: 'cover',
      kenBurns: 0.06,
      opacity: 0.35,
      rect: { x: 0.5, y: 0.5, width: 1, height: 1, anchor: 'center', rotation: 0 },
      z: 5,
    })
  }

  layers.push(
    {
      id: 'comillas',
      kind: 'text',
      durationMs,
      text: '“',
      z: 50,
      rect: { x: 0.5, y: centro - 0.18, width: 0.3, height: 0.12, anchor: 'center', rotation: 0 },
      typography: { size: 0.12, weight: 800, color: theme.primary, shadow: false },
      animation: { in: 'fade', out: 'fade', inMs: 500, outMs: 300 },
    },
    {
      id: 'cita',
      kind: 'text',
      startMs: 200,
      durationMs: durationMs - 200,
      text: input.quote,
      z: 100,
      rect: { x: 0.5, y: centro, width: 0.84, height: 0.34, anchor: 'center', rotation: 0 },
      typography: { size: 0.045, weight: 700, color: theme.foreground, stroke: 2, lineHeight: 1.3 },
      animation: { in: 'slideUp', out: 'fade', inMs: 500, outMs: 300 },
    },
  )

  if (input.attribution) {
    layers.push({
      id: 'atribucion',
      kind: 'text',
      startMs: 500,
      durationMs: durationMs - 500,
      text: `— ${input.attribution}`,
      z: 95,
      rect: { x: 0.5, y: centro + 0.21, width: 0.8, height: 0.07, anchor: 'center', rotation: 0 },
      typography: { size: 0.026, weight: 500, color: theme.primary },
      animation: { in: 'fade', out: 'fade', inMs: 600, outMs: 250 },
    })
  }

  return parseEdl({
    slug: input.slug,
    title: input.quote.slice(0, 80),
    durationMs,
    formats,
    theme,
    layers,
  })
}

// ---------------------------------------------------------------------------
// Guion escrito
// ---------------------------------------------------------------------------

/** Una sección del guion, tal y como la guarda `scripts.sections`. */
export interface ScriptScene {
  /** Rótulo pequeño de la sección. Opcional: no todas lo llevan. */
  heading?: string | undefined
  /** Lo que se lee en pantalla. */
  text: string
  /** Segundo en el que arranca, si el guion trae su propio ritmo. */
  atS?: number | undefined
  /** De dónde sale la afirmación, cuando viene respaldada. */
  source?: string | undefined
  /** Imagen de fondo para este tramo, relativa a la carpeta pública. */
  image?: string | undefined
}

export interface ScriptEdlInput {
  slug: string
  /** La primera frase. Es la portada y es lo que decide si alguien se queda. */
  hook: string
  scenes: ScriptScene[]
  /** Cierre: lo que se pide al que ha llegado hasta el final. */
  cta?: string | undefined
  theme?: Theme
  formats?: Aspect[]
  fps?: number
  music?: string | undefined
}

/** Palabras por segundo que da tiempo a leer en pantalla, sin ir sobrado. */
const LECTURA_PPS = 2.6
const MIN_ESCENA_MS = 2500
const MAX_ESCENA_MS = 9000
const MIN_PORTADA_MS = 1600

/**
 * Cuánto dura cada escena.
 *
 * Si el guion trae `atS` en todas sus secciones y en orden, manda el guion: ese
 * ritmo lo decidió quien escribió, y recalcularlo sería ignorarlo. Si no lo
 * trae —o viene desordenado, que es como llega cuando lo escribe un modelo—, se
 * estima por tiempo de lectura.
 *
 * Lo que NO se hace es comprimir para que quepa en `duration_s`. Un texto que
 * necesita cuarenta segundos metido en treinta no es un vídeo más corto: es un
 * vídeo ilegible. El largo se corrige en el guion, no en el montaje.
 */
function repartirTiempos(
  hook: string,
  scenes: ScriptScene[],
): { portadaMs: number; duraciones: number[] } {
  const lectura = (texto: string): number => {
    const palabras = texto.trim().split(/\s+/).filter(Boolean).length
    return Math.min(MAX_ESCENA_MS, Math.max(MIN_ESCENA_MS, (palabras / LECTURA_PPS) * 1000))
  }

  const marcas = scenes.map((s) => (typeof s.atS === 'number' && s.atS >= 0 ? s.atS : null))
  const conRitmo =
    marcas.length > 0 &&
    marcas.every((m): m is number => m !== null) &&
    marcas.every((m, i) => i === 0 || m > marcas[i - 1]!)

  if (conRitmo) {
    const portadaMs = Math.max(MIN_PORTADA_MS, Math.round(marcas[0]! * 1000))
    const duraciones = marcas.map((inicio, i) => {
      const siguiente = marcas[i + 1]
      // La última no tiene marca de fin: dura lo que tarde en leerse.
      if (siguiente === undefined) return Math.round(lectura(scenes[i]!.text))
      return Math.max(MIN_ESCENA_MS, Math.round((siguiente - inicio) * 1000))
    })
    return { portadaMs, duraciones }
  }

  return {
    portadaMs: Math.round(lectura(hook)),
    duraciones: scenes.map((s) => Math.round(lectura(s.text))),
  }
}

/**
 * Un guion escrito convertido en timeline.
 *
 * Es el tramo que faltaba entre la fase 5 y la 6: hasta ahora el sistema sabía
 * escribir un guion y sabía renderizar un vídeo, pero no había ningún camino
 * del uno al otro, así que un envío nunca llegaba a tener archivo que subir.
 *
 * No gasta ni un token, y eso no es una casualidad: `scripts.sections` se
 * guarda desde el principio como `[{heading, text, atS}]` —y no como un bloque
 * de texto— precisamente para que esto fuese un reparto y no una segunda
 * redacción.
 */
export function scriptEdl(input: ScriptEdlInput): Edl {
  const theme = { ...TEMA_POR_DEFECTO, ...input.theme }
  const fps = input.fps ?? 30
  const escenas = input.scenes.slice(0, 12)
  const { portadaMs, duraciones } = repartirTiempos(input.hook, escenas)
  const cierreMs = input.cta ? 3000 : 0
  const total = portadaMs + duraciones.reduce((a, b) => a + b, 0) + cierreMs

  const formats = input.formats ?? ['9:16']
  const referencia: Aspect = formats.includes('9:16') ? '9:16' : (formats[0] as Aspect)
  const centro = safeCenterY(referencia)
  const vertical = referencia === '9:16'

  const layers: EdlInput['layers'] = [
    { id: 'fondo', kind: 'solid', durationMs: total, color: theme.background, z: 0 },
    {
      id: 'barra',
      kind: 'shape',
      shape: 'progressBar',
      durationMs: total,
      color: theme.primary,
      rect: { x: 0.5, y: 0.985, width: 0.9, height: 0.006, anchor: 'center', rotation: 0 },
      z: 900,
      animation: { in: 'none', out: 'none', inMs: 0, outMs: 0 },
    },
    {
      id: 'gancho',
      kind: 'text',
      startMs: 0,
      durationMs: portadaMs,
      text: input.hook,
      z: 100,
      rect: { x: 0.5, y: centro, width: 0.86, height: 0.36, anchor: 'center', rotation: 0 },
      typography: {
        size: vertical ? 0.052 : 0.07,
        weight: 800,
        color: theme.foreground,
        stroke: 2,
        lineHeight: 1.2,
      },
      animation: { in: 'scale', out: 'fade', inMs: 450, outMs: 300 },
    },
  ]

  let reloj = portadaMs
  escenas.forEach((escena, i) => {
    const dura = duraciones[i]!
    const idx = i + 1
    const inicio = reloj
    reloj += dura

    if (escena.image) {
      layers.push({
        id: `img-${idx}`,
        kind: 'image',
        startMs: inicio,
        durationMs: dura,
        src: escena.image,
        fit: 'cover',
        kenBurns: 0.08,
        opacity: 0.4,
        rect: { x: 0.5, y: 0.5, width: 1, height: 1, anchor: 'center', rotation: 0 },
        z: 5,
        animation: { in: 'fade', out: 'fade', inMs: 400, outMs: 400 },
      })
    }

    if (escena.heading) {
      layers.push({
        id: `rotulo-${idx}`,
        kind: 'text',
        startMs: inicio,
        durationMs: dura,
        text: escena.heading,
        z: 90,
        rect: { x: 0.5, y: centro - 0.19, width: 0.8, height: 0.07, anchor: 'center', rotation: 0 },
        typography: { size: 0.026, weight: 700, color: theme.primary, uppercase: true },
        animation: { in: 'slideDown', out: 'fade', inMs: 350, outMs: 250 },
      })
    }

    layers.push({
      id: `texto-${idx}`,
      kind: 'text',
      startMs: inicio + 120,
      durationMs: dura - 120,
      text: escena.text,
      z: 100,
      rect: { x: 0.5, y: centro, width: 0.86, height: 0.34, anchor: 'center', rotation: 0 },
      typography: {
        size: vertical ? 0.04 : 0.052,
        weight: 700,
        color: theme.foreground,
        stroke: 2,
        lineHeight: 1.3,
      },
      animation: { in: 'slideUp', out: 'fade', inMs: 400, outMs: 250 },
    })

    if (escena.source) {
      layers.push({
        id: `fuente-${idx}`,
        kind: 'text',
        startMs: inicio + 250,
        durationMs: dura - 250,
        text: escena.source,
        z: 95,
        rect: { x: 0.5, y: centro + 0.2, width: 0.8, height: 0.06, anchor: 'center', rotation: 0 },
        typography: { size: 0.022, weight: 500, color: theme.primary, shadow: true },
        animation: { in: 'fade', out: 'fade', inMs: 400, outMs: 200 },
      })
    }
  })

  if (input.cta) {
    layers.push({
      id: 'cierre',
      kind: 'text',
      startMs: reloj,
      durationMs: cierreMs,
      text: input.cta,
      z: 100,
      rect: { x: 0.5, y: centro, width: 0.84, height: 0.24, anchor: 'center', rotation: 0 },
      typography: { size: vertical ? 0.046 : 0.06, weight: 800, color: theme.primary, stroke: 2 },
      animation: { in: 'scale', out: 'fade', inMs: 450, outMs: 400 },
    })
  }

  if (input.music) {
    layers.push({
      id: 'musica',
      kind: 'audio',
      startMs: 0,
      durationMs: total,
      src: input.music,
      volume: 0.25,
      fadeInMs: 800,
      fadeOutMs: 1200,
    })
  }

  return parseEdl({
    slug: input.slug,
    title: input.hook.slice(0, 120),
    fps,
    durationMs: Math.round(total),
    formats,
    theme,
    layers,
    // Cada afirmación con su respaldo, cuando lo trae. Es lo que permite
    // auditar el vídeo sin volver al guion.
    provenance: Object.fromEntries(
      escenas.flatMap((e, i) => (e.source ? [[`texto-${i + 1}`, e.source] as const] : [])),
    ),
  })
}
