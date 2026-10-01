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
  /**
   * Voz en off. Si está, MANDA EL RITMO: cada bloque dura lo que tarda en
   * decirse, y el texto de las escenas pasa a subtítulos que resaltan la
   * palabra que suena. Sin ella, el vídeo es el de siempre, a ritmo de lectura.
   */
  narracion?: Narracion | undefined
  /**
   * Fondos para las escenas que no traen imagen propia (las fotos y clips de
   * la Biblioteca). Se reparten en orden y se repiten si hay pocos.
   */
  fondos?: Fondo[] | undefined
  /**
   * El plano elegido para cada bloque —0 la portada, 1..n las escenas, n+1 el
   * cierre—: el clip que se buscó para ESA escena. Manda sobre `fondos`; la
   * imagen propia de una escena manda sobre los dos.
   */
  planos?: (Fondo | null | undefined)[] | undefined
}

/**
 * Un plano de fondo: una foto (su ruta, tal cual) o un clip de vídeo con lo
 * que dura, para repetirlo si la escena es más larga que él.
 */
export type Fondo = string | { src: string; tipo: 'video' | 'foto'; durationMs?: number | null }

/**
 * El velo que oscurece el fondo para que el texto se lea. Más oscuro abajo,
 * donde van los subtítulos, y arriba, donde va el rótulo; casi limpio en el
 * centro, donde el plano tiene que verse.
 */
const VELO =
  'linear-gradient(180deg, rgba(0,0,0,0.5) 0%, rgba(0,0,0,0.22) 30%, rgba(0,0,0,0.3) 55%, rgba(0,0,0,0.62) 100%)'

/** Un tramo de tiempo dentro del audio de la voz. */
export interface Tramo {
  fromMs: number
  toMs: number
}

export interface Narracion {
  /** El audio (ruta pública u `objeto:<clave>`, que el render materializa). */
  src: string
  durationMs: number
  /** Un tramo por bloque, en orden: portada, cada escena y, si hay, el cierre. */
  tramos: Tramo[]
  /** Subtítulos de las escenas, en tiempo absoluto del vídeo. */
  cues: { fromMs: number; toMs: number; text: string }[]
}

/** Lo que dura el vídeo tras la última palabra: sin esto, corta en seco. */
const COLA_VOZ_MS = 700

/**
 * Dónde cae cada bloque y cada grupo de palabras dentro del audio narrado.
 *
 * Con las palabras del transcriptor (tiempos reales), un punto del texto se
 * sitúa en la palabra que ocupa esa misma fracción de caracteres; sin ellas,
 * se reparte linealmente sobre la duración, que en una voz sintética —ritmo
 * constante— se aleja poco. Se mide por caracteres y no por palabras porque
 * el transcriptor no trocea igual que el guion («2026», «EE. UU.»), y una
 * palabra de más o de menos no debe desplazar todo lo que viene detrás.
 *
 * Devuelve los tramos de cada parte y, por parte, sus subtítulos: grupos de
 * hasta cuatro palabras, cortados antes si hay puntuación, con el texto del
 * GUION (bien escrito) y el tiempo de la VOZ.
 */
export function alinearNarracion(
  partes: string[],
  durationMs: number,
  palabras: { text: string; fromMs: number; toMs: number }[] = [],
): { tramos: Tramo[]; cues: { fromMs: number; toMs: number; text: string }[][] } {
  const total = partes.reduce((n, p) => n + p.length + 1, 0)
  const acumulado: number[] = []
  let suma = 0
  const totalVoz = palabras.reduce((n, w) => n + w.text.length + 1, 0)
  for (const w of palabras) {
    acumulado.push(totalVoz > 0 ? suma / totalVoz : 0)
    suma += w.text.length + 1
  }

  const instante = (fraccion: number): number => {
    if (fraccion <= 0) return 0
    if (fraccion >= 1) return durationMs
    if (palabras.length === 0) return Math.round(fraccion * durationMs)
    let i = acumulado.findIndex((a) => a >= fraccion)
    if (i === -1) i = palabras.length - 1
    return Math.min(durationMs, palabras[i]!.fromMs)
  }

  const tramos: Tramo[] = []
  const cues: { fromMs: number; toMs: number; text: string }[][] = []
  let offset = 0
  partes.forEach((parte, idx) => {
    const inicio = offset / Math.max(1, total)
    const fin = (offset + parte.length + 1) / Math.max(1, total)
    const esUltima = idx === partes.length - 1
    const desde = idx === 0 ? 0 : instante(inicio)
    const hasta = esUltima ? durationMs : instante(fin)
    tramos.push({ fromMs: desde, toMs: Math.max(desde + 1, hasta) })

    const grupos: { texto: string; ini: number; fin: number }[] = []
    let cursor = 0
    let actual: string[] = []
    let iniGrupo = 0
    for (const palabra of parte.split(/\s+/).filter(Boolean)) {
      const pos = parte.indexOf(palabra, cursor)
      if (actual.length === 0) iniGrupo = pos
      actual.push(palabra)
      cursor = pos + palabra.length
      if (actual.length >= 4 || /[.,;:!?]$/.test(palabra)) {
        grupos.push({ texto: actual.join(' '), ini: iniGrupo, fin: cursor })
        actual = []
      }
    }
    if (actual.length > 0) grupos.push({ texto: actual.join(' '), ini: iniGrupo, fin: cursor })

    const propios: { fromMs: number; toMs: number; text: string }[] = []
    grupos.forEach((g, gi) => {
      const de = Math.max(desde, instante((offset + g.ini) / total))
      const a =
        gi === grupos.length - 1 ? hasta : Math.min(hasta, instante((offset + g.fin + 1) / total))
      const previo = propios[propios.length - 1]
      const fromMs = Math.max(de, previo ? previo.toMs : de)
      // Un grupo que se queda sin tiempo (la voz lo dijo de corrido) se pega
      // al anterior en vez de aparecer 0 ms o solaparse.
      if (a - fromMs < 150 && previo) {
        previo.text = `${previo.text} ${g.texto}`
        previo.toMs = Math.max(previo.toMs, a)
        return
      }
      // El primero no tiene a quién pegarse: se queda con un mínimo visible
      // en vez de perderse (el siguiente empieza donde este acabe).
      propios.push({
        fromMs,
        toMs: Math.max(a, Math.min(hasta, fromMs + 150), fromMs + 1),
        text: g.texto,
      })
    })
    cues.push(propios)
    offset += parte.length + 1
  })

  return { tramos, cues }
}

/**
 * Espacios y guiones que el navegador no puede partir, cambiados por los que
 * sí. Los modelos escriben «primavera-verano» con el guion no separable
 * (U+2011) en vez del normal: el renglón no se puede cortar ahí y, en el
 * primer vídeo narrado de producción (29/09/2026), la palabra llegó hasta el
 * borde de la portada. Aquí van escritos como escapes, nunca tal cual: a
 * simple vista no se distinguen de un guion o un espacio normales.
 */
export function partible(texto: string): string {
  return texto.replace(/\u2011/g, '-').replace(/[\u00a0\u202f]/g, ' ')
}

function textosPartibles(input: ScriptEdlInput): ScriptEdlInput {
  const cta = input.cta ? partible(input.cta) : input.cta
  return {
    ...input,
    hook: partible(input.hook),
    ...(cta !== undefined ? { cta } : {}),
    scenes: input.scenes.map((e) => ({
      ...e,
      text: partible(e.text),
      ...(e.heading ? { heading: partible(e.heading) } : {}),
      ...(e.source ? { source: partible(e.source) } : {}),
    })),
    ...(input.narracion
      ? {
          narracion: {
            ...input.narracion,
            cues: input.narracion.cues.map((c) => ({ ...c, text: partible(c.text) })),
          },
        }
      : {}),
  }
}

/**
 * Tamaño de un titular según lo largo que sea. A tamaño fijo, un gancho de
 * 80 caracteres ocupaba seis renglones y se salía del hueco reservado.
 */
function tamanoTitular(texto: string | undefined, base: number): number {
  const n = texto?.length ?? 0
  if (n > 100) return Math.round(base * 0.76 * 1000) / 1000
  if (n > 60) return Math.round(base * 0.88 * 1000) / 1000
  return base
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
export function scriptEdl(entrada: ScriptEdlInput): Edl {
  const input = textosPartibles(entrada)
  const theme = { ...TEMA_POR_DEFECTO, ...input.theme }
  const fps = input.fps ?? 30
  const escenas = input.scenes.slice(0, 12)
  // La voz solo vale si trae un tramo por bloque; si no cuadra (un guion que
  // cambió después de narrarse), se ignora antes que desincronizar el vídeo.
  const bloques = 1 + escenas.length + (input.cta ? 1 : 0)
  const narr =
    input.narracion && input.narracion.tramos.length === bloques && escenas.length > 0
      ? input.narracion
      : null

  let portadaMs: number
  let duraciones: number[]
  let cierreMs: number
  let total: number
  if (narr) {
    // Cada bloque empieza donde la voz empieza a decirlo y dura hasta que
    // empieza el siguiente: los silencios entre frases caen dentro del bloque.
    total = narr.durationMs + COLA_VOZ_MS
    const inicios = narr.tramos.map((t, i) => (i === 0 ? 0 : t.fromMs))
    const finDe = (i: number): number => (i + 1 < inicios.length ? inicios[i + 1]! : total)
    portadaMs = Math.max(1, finDe(0))
    duraciones = escenas.map((_, i) => Math.max(1, finDe(i + 1) - inicios[i + 1]!))
    cierreMs = input.cta ? Math.max(1, total - inicios[bloques - 1]!) : 0
  } else {
    ;({ portadaMs, duraciones } = repartirTiempos(input.hook, escenas))
    cierreMs = input.cta ? 3000 : 0
    total = portadaMs + duraciones.reduce((a, b) => a + b, 0) + cierreMs
  }
  const fondos = (input.fondos ?? []).filter(Boolean)
  const planos = input.planos ?? []
  /** El fondo de un bloque: el propio de la escena, el buscado para él, o el que toque. */
  const fondoDe = (bloque: number, propio?: string): Fondo | undefined =>
    propio ?? planos[bloque] ?? (fondos.length > 0 ? fondos[bloque % fondos.length] : undefined)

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
        size: tamanoTitular(input.hook, vertical ? 0.052 : 0.07),
        weight: 800,
        color: theme.foreground,
        stroke: 2,
        lineHeight: 1.2,
      },
      animation: { in: 'scale', out: 'fade', inMs: 450, outMs: 300 },
    },
  ]

  const pantalla = { x: 0.5, y: 0.5, width: 1, height: 1, anchor: 'center' as const, rotation: 0 }
  let conFondo = false

  /**
   * Pinta el fondo de un bloque a pantalla completa. Una foto, con un zoom
   * lento; un clip, sin sonido (la voz y la música mandan) y repetido si la
   * escena dura más que él: congelar el último fotograma se nota mucho más
   * que volver a empezar.
   */
  const pintarFondo = (
    bloque: number,
    fondo: Fondo | undefined,
    inicio: number,
    dura: number,
    opts: { kenBurns?: number; salida?: 'fade' | 'none' } = {},
  ): void => {
    if (!fondo || dura <= 0) return
    conFondo = true
    const f = typeof fondo === 'string' ? { src: fondo, tipo: 'foto' as const } : fondo
    const salida = opts.salida ?? 'fade'
    if (f.tipo === 'video') {
      const largo = f.durationMs && f.durationMs > 1500 ? f.durationMs - 300 : dura
      let t = 0
      for (let n = 0; t < dura && n < 8; n++) {
        const tramo = n === 7 ? dura - t : Math.min(largo, dura - t)
        const ultimo = t + tramo >= dura
        layers.push({
          id: n === 0 ? `clip-${bloque}` : `clip-${bloque}-${n}`,
          kind: 'video',
          startMs: inicio + t,
          durationMs: Math.max(1, tramo),
          src: f.src,
          muted: true,
          volume: 0,
          fit: 'cover',
          rect: pantalla,
          z: 5,
          animation: {
            in: n === 0 ? 'fade' : 'none',
            out: ultimo ? salida : 'none',
            inMs: n === 0 ? 300 : 0,
            outMs: ultimo && salida === 'fade' ? 300 : 0,
          },
        })
        t += tramo
      }
      return
    }
    layers.push({
      id: `img-${bloque}`,
      kind: 'image',
      startMs: inicio,
      durationMs: dura,
      src: f.src,
      fit: 'cover',
      kenBurns: opts.kenBurns ?? 0.08,
      rect: pantalla,
      z: 5,
      animation: {
        in: 'fade',
        out: salida,
        inMs: bloque === 0 ? 300 : 400,
        outMs: salida === 'fade' ? 400 : 0,
      },
    })
  }

  // La portada también lleva plano: es el fotograma que decide si alguien se
  // queda, y un fondo liso ahí es lo primero que delata un vídeo automático.
  pintarFondo(0, fondoDe(0), 0, portadaMs, { kenBurns: 0.1 })

  let reloj = portadaMs
  escenas.forEach((escena, i) => {
    const dura = duraciones[i]!
    const idx = i + 1
    const inicio = reloj
    reloj += dura

    pintarFondo(idx, fondoDe(idx, escena.image), inicio, dura)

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

    // Con voz, el texto de la escena lo llevan los subtítulos: repetirlo en
    // grande en el centro serían las mismas palabras dos veces en pantalla.
    if (!narr)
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
    // El cierre también con plano: es el último fotograma, el que se queda
    // en pantalla cuando el vídeo acaba.
    pintarFondo(escenas.length + 1, fondoDe(escenas.length + 1), reloj, cierreMs, {
      salida: 'none',
    })
  }

  // El velo, por encima de cualquier plano y por debajo de todo el texto: con
  // el fondo a plena luz (antes iba al 40 %, apagado) es lo que deja leer.
  if (conFondo) {
    layers.push({
      id: 'velo',
      kind: 'solid',
      durationMs: total,
      color: 'rgba(0,0,0,0.35)',
      gradient: VELO,
      z: 8,
    })
  }

  if (input.cta) {
    layers.push({
      id: 'cierre',
      kind: 'text',
      startMs: reloj,
      durationMs: cierreMs,
      text: input.cta,
      z: 100,
      rect: { x: 0.5, y: centro, width: 0.84, height: 0.24, anchor: 'center', rotation: 0 },
      typography: {
        size: tamanoTitular(input.cta, vertical ? 0.046 : 0.06),
        weight: 800,
        color: theme.primary,
        stroke: 2,
      },
      animation: { in: 'scale', out: 'fade', inMs: 450, outMs: 400 },
    })
  }

  if (narr) {
    layers.push({
      id: 'voz',
      kind: 'audio',
      startMs: 0,
      durationMs: total,
      src: narr.src,
      volume: 1,
    })
    const cues = narr.cues.filter((c) => c.toMs > c.fromMs && c.fromMs < total)
    if (cues.length > 0) {
      layers.push({
        id: 'subtitulos',
        kind: 'captions',
        startMs: 0,
        durationMs: total,
        cues: cues.map((c) => ({ ...c, toMs: Math.min(c.toMs, total) })),
        // Resaltar la palabra que suena es lo que retiene en vertical.
        highlight: true,
        highlightColor: theme.primary,
        z: 120,
        rect: {
          x: 0.5,
          y: centro + 0.02,
          width: 0.88,
          height: 0.26,
          anchor: 'center',
          rotation: 0,
        },
        typography: {
          size: vertical ? 0.05 : 0.062,
          weight: 800,
          color: theme.foreground,
          stroke: 3,
          lineHeight: 1.25,
        },
        animation: { in: 'none', out: 'none', inMs: 0, outMs: 0 },
      })
    }
  }

  if (input.music) {
    layers.push({
      id: 'musica',
      kind: 'audio',
      startMs: 0,
      durationMs: total,
      src: input.music,
      // Con voz encima, la música se queda de fondo de verdad: a 0,25 tapaba
      // la narración.
      volume: narr ? 0.1 : 0.25,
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
    // auditar el vídeo sin volver al guion. Con voz no hay capa de texto por
    // escena (lo dicen la voz y los subtítulos), así que la clave es la escena.
    provenance: Object.fromEntries(
      escenas.flatMap((e, i) =>
        e.source ? [[narr ? `escena-${i + 1}` : `texto-${i + 1}`, e.source] as const] : [],
      ),
    ),
  })
}
