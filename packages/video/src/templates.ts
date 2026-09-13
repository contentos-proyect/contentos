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
