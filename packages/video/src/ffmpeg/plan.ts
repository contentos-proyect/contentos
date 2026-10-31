import { ASPECT_SIZES, type Aspect, type Edl, type Layer, type Rect } from '../edl'

/**
 * Compilador EDL → invocación de FFmpeg.
 *
 * Es una FUNCIÓN PURA a propósito: devuelve los argumentos y los ficheros
 * auxiliares, sin ejecutar nada. Así el compilador se prueba entero sin
 * necesitar el binario — que es justo lo que permite tener cobertura real de
 * la parte más propensa a errores tontos (escapes, rutas, tiempos).
 *
 * Dos decisiones tomadas tras estrellarse contra FFmpeg de verdad:
 *
 *  1. **Todo el texto va por ASS, no por `drawtext`.** `textfile=` está roto en
 *     la build 6.1.1 que distribuye `ffmpeg-static` (da "Both text and text
 *     file provided" siempre), y escapar `text=` a mano es un campo de minas.
 *     ASS además da fundidos, desplazamientos y karaoke de regalo.
 *
 *  2. **Los ficheros auxiliares se referencian por nombre relativo**, y FFmpeg
 *     se ejecuta con `cwd` en el directorio de trabajo. Sin letra de unidad no
 *     hay dos puntos que escapar, y desaparece la clase entera de problema de
 *     rutas de Windows dentro del grafo de filtros.
 */

export interface Sidecar {
  /** Nombre relativo al directorio de trabajo. */
  name: string
  content: string
}

export interface FfmpegPlan {
  args: string[]
  sidecars: Sidecar[]
  /** Rutas de entrada, para poder comprobar que existen antes de ejecutar. */
  inputPaths: string[]
  width: number
  height: number
  fps: number
  durationMs: number
}

export interface PlanOptions {
  outputPath: string
  /** Donde se escriben los auxiliares. FFmpeg debe ejecutarse con este cwd. */
  workDir: string
  /** Raíz de los assets con ruta relativa. */
  publicDir: string
  crf?: number
  preset?: string
  scale?: number
  /** Techo de caudal: mantiene el CRF en lo sencillo y frena en lo complejo. */
  maxVideoKbps?: number
  audioKbps?: number
  /**
   * Escribe UN fotograma en vez de un vídeo.
   *
   * Es lo que convierte este compilador en un motor de imagen fija sin
   * duplicarlo: el mismo grafo —capas, recortes, formas y el ASS por encima—
   * termina en un JPEG en lugar de en un MP4. Ver `still.ts`.
   */
  still?: boolean
  /** Calidad JPEG del fotograma, 1 (mejor) a 31. Solo con `still`. */
  quality?: number
}

// ---------------------------------------------------------------------------
// Escapes
// ---------------------------------------------------------------------------

/** Escapa una ruta para usarla dentro de un filtro (barras y dos puntos). */
export function escapeFilterPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/:/g, '\\:')
}

/**
 * Ruta absoluta lista para un filtro: escapada **y entrecomillada**.
 *
 * Las comillas no son opcionales. Sin ellas, `C\:/ruta` hace que FFmpeg tome
 * el resto como la siguiente opción del filtro y falle con un error que no
 * menciona la ruta por ningún lado.
 */
export function quoteFilterPath(p: string): string {
  return `'${escapeFilterPath(p)}'`
}

/** Escapa un valor de texto dentro de un filtro (comas, comillas, dos puntos). */
export function escapeFilterValue(v: string): string {
  return v.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/:/g, '\\:').replace(/,/g, '\\,')
}

/** Color `#rrggbb` → `0xRRGGBB`, que es lo que entiende FFmpeg. */
export function toFfmpegColor(css: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(css.trim())
  if (m) return `0x${m[1]!.toUpperCase()}`
  const short = /^#([0-9a-f]{3})$/i.exec(css.trim())
  if (short) {
    const [r, g, b] = short[1]!.split('')
    return `0x${(r! + r! + g! + g! + b! + b!).toUpperCase()}`
  }
  return css
}

const ms = (v: number): string => (v / 1000).toFixed(3)

/** Rectángulo relativo → píxeles enteros. */
export function rectToPixels(
  rect: Rect,
  width: number,
  height: number,
): { x: number; y: number; w: number; h: number } {
  const w = Math.max(1, Math.round(rect.width * width))
  const h = Math.max(1, Math.round(rect.height * height))
  const x = Math.round(rect.anchor === 'center' ? rect.x * width - w / 2 : rect.x * width)
  const y = Math.round(rect.anchor === 'center' ? rect.y * height - h / 2 : rect.y * height)
  return { x, y, w, h }
}

/** Centro del rectángulo, que es lo que necesita `\pos` de ASS. */
function rectCenter(rect: Rect, width: number, height: number): { cx: number; cy: number } {
  const { x, y, w, h } = rectToPixels(rect, width, height)
  return { cx: Math.round(x + w / 2), cy: Math.round(y + h / 2) }
}

// ---------------------------------------------------------------------------
// ASS
// ---------------------------------------------------------------------------

const assTime = (msValue: number): string => {
  const cs = Math.max(0, Math.round(msValue / 10))
  const h = Math.floor(cs / 360000)
  const m = Math.floor((cs % 360000) / 6000)
  const s = Math.floor((cs % 6000) / 100)
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`
}

/** `#rrggbb` → `&HAABBGGRR`, el orden invertido que usa ASS. */
export function toAssColor(css: string, alpha = 0): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(css.trim())
  if (!m) return '&H00FFFFFF'
  const [, r, g, b] = m
  return `&H${alpha.toString(16).padStart(2, '0')}${b!}${g!}${r!}`.toUpperCase()
}

/** Escapa texto para una línea de diálogo ASS. */
export function escapeAssText(t: string): string {
  return t
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/\r?\n/g, '\\N')
}

/**
 * Reparte el texto en líneas.
 *
 * Sin métricas tipográficas reales se estima el ancho medio de carácter en
 * ~0,52 del cuerpo, que es una aproximación decente para tipografías latinas.
 * Se prefiere partir de más que de menos: una línea que se sale del lienzo es
 * peor que una línea de más.
 */
export function wrapText(text: string, maxChars: number): string[] {
  if (maxChars <= 0) return [text]
  const palabras = text.split(/\s+/).filter(Boolean)
  const lineas: string[] = []
  let actual = ''
  for (const p of palabras) {
    if (actual.length === 0) actual = p
    else if (actual.length + 1 + p.length <= maxChars) actual += ' ' + p
    else {
      lineas.push(actual)
      actual = p
    }
  }
  if (actual) lineas.push(actual)
  return lineas.length > 0 ? lineas : ['']
}

const ESTILO_FORMATO =
  'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, ' +
  'Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, ' +
  'Shadow, Alignment, MarginL, MarginR, MarginV, Encoding'

type TextoLike = Extract<Layer, { kind: 'text' | 'captions' }>

function estiloDe(layer: TextoLike, height: number, fontFamily: string): string {
  const t = layer.typography
  const size = Math.max(8, Math.round(t.size * height))
  const secundario =
    layer.kind === 'captions' && layer.highlight
      ? toAssColor(layer.typography.color)
      : toAssColor(t.color)
  const primario =
    layer.kind === 'captions' && layer.highlight
      ? toAssColor(layer.highlightColor)
      : toAssColor(t.color)

  return [
    `Style: L_${layer.id}`,
    fontFamily.split(',')[0]!.trim(),
    size,
    primario,
    secundario,
    toAssColor(t.strokeColor),
    '&H80000000',
    t.weight >= 600 ? -1 : 0,
    0,
    0,
    0,
    100,
    100,
    0,
    0,
    1,
    Math.max(1, Math.round(t.stroke > 0 ? t.stroke : size * 0.05)),
    t.shadow ? 2 : 0,
    5, // \an5: anclado al centro, que es lo que espera \pos
    10,
    10,
    10,
    1,
  ].join(',')
}

/** Etiquetas de animación: fundido y desplazamiento, en el dialecto de ASS. */
function tagsAnimacion(layer: TextoLike, cx: number, cy: number, durationMs: number): string {
  const inMs = layer.animation.in === 'none' ? 0 : layer.animation.inMs
  const outMs = layer.animation.out === 'none' ? 0 : layer.animation.outMs
  const desplazamiento = 60

  const origen: Record<string, [number, number]> = {
    slideUp: [cx, cy + desplazamiento],
    slideDown: [cx, cy - desplazamiento],
    slideLeft: [cx + desplazamiento, cy],
    slideRight: [cx - desplazamiento, cy],
  }

  const partes: string[] = ['\\an5']
  const desde = origen[layer.animation.in]
  if (desde && inMs > 0) {
    partes.push(`\\move(${desde[0]},${desde[1]},${cx},${cy},0,${Math.round(inMs)})`)
  } else {
    partes.push(`\\pos(${cx},${cy})`)
  }
  if (inMs > 0 || outMs > 0) {
    partes.push(`\\fad(${Math.round(inMs)},${Math.round(outMs)})`)
  }
  void durationMs
  return `{${partes.join('')}}`
}

/**
 * Un único fichero ASS con TODAS las capas de texto y subtítulos.
 *
 * Se agrupan a propósito: un solo filtro `subtitles` en el grafo en vez de N
 * filtros encadenados. Menos superficie de error y un grafo más rápido.
 */
export function buildAssFile(
  layers: readonly Layer[],
  width: number,
  height: number,
  fontFamily: string,
): string | null {
  const textos = layers.filter((l): l is TextoLike => l.kind === 'text' || l.kind === 'captions')
  if (textos.length === 0) return null

  const estilos = textos.map((l) => estiloDe(l, height, fontFamily))
  const eventos: string[] = []

  for (const layer of textos) {
    const { cx, cy } = rectCenter(layer.rect, width, height)
    const { w } = rectToPixels(layer.rect, width, height)
    const size = Math.max(8, Math.round(layer.typography.size * height))
    const maxChars = Math.max(8, Math.floor(w / (size * 0.52)))

    if (layer.kind === 'text') {
      const bruto = layer.typography.uppercase ? layer.text.toUpperCase() : layer.text
      const texto = wrapText(bruto, maxChars).map(escapeAssText).join('\\N')
      const tags = tagsAnimacion(layer, cx, cy, layer.durationMs)
      eventos.push(
        `Dialogue: 0,${assTime(layer.startMs)},${assTime(layer.startMs + layer.durationMs)},` +
          `L_${layer.id},,0,0,0,,${tags}${texto}`,
      )
      continue
    }

    for (const cue of layer.cues) {
      const bruto = layer.typography.uppercase ? cue.text.toUpperCase() : cue.text
      let texto: string

      if (layer.highlight) {
        // Karaoke: `\k` rellena palabra a palabra del color secundario al
        // primario. Es el resaltado de la palabra en curso, hecho por libass
        // en vez de a mano.
        const palabras = bruto.split(/\s+/).filter(Boolean)
        const cs = Math.max(
          1,
          Math.round((cue.toMs - cue.fromMs) / 10 / Math.max(1, palabras.length)),
        )
        texto = palabras.map((p) => `{\\k${cs}}${escapeAssText(p)}`).join(' ')
      } else {
        texto = wrapText(bruto, maxChars).map(escapeAssText).join('\\N')
      }

      eventos.push(
        `Dialogue: 0,${assTime(layer.startMs + cue.fromMs)},${assTime(layer.startMs + cue.toMs)},` +
          `L_${layer.id},,0,0,0,,{\\an5\\pos(${cx},${cy})}${texto}`,
      )
    }
  }

  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    ESTILO_FORMATO,
    ...estilos,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...eventos,
    '',
  ].join('\n')
}

// ---------------------------------------------------------------------------
// Compilador
// ---------------------------------------------------------------------------

export function buildFfmpegPlan(edl: Edl, aspect: Aspect, opts: PlanOptions): FfmpegPlan {
  const base = ASPECT_SIZES[aspect]
  const escala = opts.scale ?? 1
  const width = Math.round((base.width * escala) / 2) * 2
  const height = Math.round((base.height * escala) / 2) * 2
  const fps = edl.fps
  const durS = edl.durationMs / 1000

  const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error', '-stats']
  const sidecars: Sidecar[] = []
  const inputPaths: string[] = []
  const filtros: string[] = []

  const resolverSrc = (src: string): string =>
    /^https?:\/\//i.test(src) || /^[a-z]:[\\/]/i.test(src) || src.startsWith('/')
      ? src
      : `${opts.publicDir}/${src}`

  const capas = [...edl.layers].sort((a, b) => a.z - b.z)

  // --- Entrada 0: el lienzo de fondo ---
  const fondo = capas.find((l) => l.kind === 'solid')
  const colorFondo = toFfmpegColor(fondo?.kind === 'solid' ? fondo.color : edl.theme.background)
  args.push('-f', 'lavfi', '-i', `color=c=${colorFondo}:s=${width}x${height}:r=${fps}:d=${durS}`)

  let etiqueta = 'base'
  filtros.push(`[0:v]setsar=1,format=yuv420p[${etiqueta}]`)

  let indiceEntrada = 1
  const entradasAudio: { idx: number; layer: Extract<Layer, { kind: 'audio' }> }[] = []

  // --- Capas visuales (imagen, vídeo, formas) ---
  for (const layer of capas) {
    if (layer.kind === 'image' || layer.kind === 'video') {
      const src = resolverSrc(layer.src)
      inputPaths.push(src)
      const { x, y, w, h } = rectToPixels(layer.rect, width, height)

      if (layer.kind === 'image') {
        args.push('-loop', '1', '-t', ms(layer.durationMs), '-i', src)
      } else {
        args.push('-ss', ms(layer.trimStartMs), '-t', ms(layer.durationMs), '-i', src)
      }

      const cadena: string[] = []
      if (layer.kind === 'image' && layer.kenBurns > 0) {
        const frames = Math.max(1, Math.round((layer.durationMs / 1000) * fps))
        const zoomMax = (1 + layer.kenBurns).toFixed(4)
        cadena.push(
          `scale=${w * 2}:${h * 2}:force_original_aspect_ratio=increase`,
          `zoompan=z='min(zoom+${(layer.kenBurns / frames).toFixed(6)},${zoomMax})':d=${frames}:s=${w}x${h}:fps=${fps}`,
        )
      } else {
        const modo = layer.fit === 'cover' ? 'increase' : 'decrease'
        cadena.push(`scale=${w}:${h}:force_original_aspect_ratio=${modo}`)
        if (layer.fit === 'cover') cadena.push(`crop=${w}:${h}`)
      }
      cadena.push('format=yuva420p')

      const fadeIn = layer.animation.in !== 'none' ? layer.animation.inMs : 0
      const fadeOut = layer.animation.out !== 'none' ? layer.animation.outMs : 0
      if (fadeIn > 0) cadena.push(`fade=t=in:st=0:d=${ms(fadeIn)}:alpha=1`)
      if (fadeOut > 0) {
        cadena.push(`fade=t=out:st=${ms(layer.durationMs - fadeOut)}:d=${ms(fadeOut)}:alpha=1`)
      }
      if (layer.opacity < 1) cadena.push(`colorchannelmixer=aa=${layer.opacity.toFixed(3)}`)

      const lab = `l${indiceEntrada}`
      filtros.push(`[${indiceEntrada}:v]${cadena.join(',')}[${lab}]`)

      const siguiente = `v${indiceEntrada}`
      filtros.push(
        `[${etiqueta}][${lab}]overlay=x=${x}:y=${y}:` +
          `enable='between(t,${ms(layer.startMs)},${ms(layer.startMs + layer.durationMs)})':shortest=0[${siguiente}]`,
      )
      etiqueta = siguiente
      indiceEntrada++
      continue
    }

    if (layer.kind === 'shape') {
      const { x, y, w, h } = rectToPixels(layer.rect, width, height)
      const siguiente = `s${filtros.length}`
      filtros.push(
        `[${etiqueta}]drawbox=x=${x}:y=${y}:w=${w}:h=${h}:` +
          `color=${toFfmpegColor(layer.color)}@${layer.opacity.toFixed(2)}:t=fill:` +
          `enable='between(t,${ms(layer.startMs)},${ms(layer.startMs + layer.durationMs)})'[${siguiente}]`,
      )
      etiqueta = siguiente
    }
  }

  // --- Texto y subtítulos: un solo ASS al final, por encima de todo ---
  const ass = buildAssFile(capas, width, height, edl.theme.fontFamily)
  if (ass) {
    const nombre = 'texto.ass'
    sidecars.push({ name: nombre, content: ass })
    const siguiente = 'vtxt'
    // Nombre RELATIVO: FFmpeg se ejecuta con cwd en el directorio de trabajo,
    // así no hay letra de unidad ni dos puntos que escapar.
    filtros.push(`[${etiqueta}]subtitles=${nombre}[${siguiente}]`)
    etiqueta = siguiente
  }

  // --- Audio ---
  // Un fotograma no suena. Se salta la sección entera y no solo el `-map`:
  // abrir la pista sería decodificar un archivo para nada, y si ese archivo
  // faltara, una imagen fija fallaría por culpa de la música.
  for (const layer of opts.still ? [] : capas) {
    if (layer.kind !== 'audio') continue
    const src = resolverSrc(layer.src)
    inputPaths.push(src)
    args.push('-ss', ms(layer.trimStartMs), '-t', ms(layer.durationMs), '-i', src)
    entradasAudio.push({ idx: indiceEntrada, layer })
    indiceEntrada++
  }

  let etiquetaAudio: string | null = null
  if (entradasAudio.length > 0) {
    const pistas: string[] = []
    for (const { idx, layer } of entradasAudio) {
      const cadena = [`adelay=${Math.round(layer.startMs)}|${Math.round(layer.startMs)}`]
      if (layer.volume !== 1) cadena.push(`volume=${layer.volume.toFixed(3)}`)
      if (layer.fadeInMs > 0) cadena.push(`afade=t=in:st=0:d=${ms(layer.fadeInMs)}`)
      if (layer.fadeOutMs > 0) {
        cadena.push(
          `afade=t=out:st=${ms(layer.durationMs - layer.fadeOutMs)}:d=${ms(layer.fadeOutMs)}`,
        )
      }
      const lab = `a${idx}`
      pistas.push(`[${lab}]`)
      filtros.push(`[${idx}:a]${cadena.join(',')}[${lab}]`)
    }
    if (pistas.length === 1) {
      etiquetaAudio = pistas[0]!.slice(1, -1)
    } else {
      // `normalize=0` evita que amix baje el volumen al sumar pistas, que es
      // el comportamiento por defecto y sorprende a todo el mundo.
      filtros.push(
        `${pistas.join('')}amix=inputs=${pistas.length}:normalize=0:duration=longest[aout]`,
      )
      etiquetaAudio = 'aout'
    }
  }

  args.push('-filter_complex', filtros.join(';'))
  args.push('-map', `[${etiqueta}]`)

  // --- Un fotograma ---
  // `-frames:v 1` y `-update 1` son justo lo que separa «escribe una imagen» de
  // «escribe una secuencia numerada». Sin ellos FFmpeg intentaría `salida.jpg`
  // como patrón y escribiría un archivo por fotograma, o ninguno.
  if (opts.still) {
    const q = Math.max(1, Math.min(31, Math.round(opts.quality ?? 2)))
    args.push('-frames:v', '1', '-update', '1', '-q:v', String(q), opts.outputPath)
    return { args, sidecars, inputPaths, width, height, fps, durationMs: edl.durationMs }
  }

  if (etiquetaAudio)
    args.push('-map', `[${etiquetaAudio}]`, '-c:a', 'aac', '-b:a', `${opts.audioKbps ?? 192}k`)
  args.push(
    '-c:v',
    'libx264',
    '-preset',
    opts.preset ?? 'medium',
    '-crf',
    String(opts.crf ?? 23),
    ...(opts.maxVideoKbps
      ? ['-maxrate', `${opts.maxVideoKbps}k`, '-bufsize', `${opts.maxVideoKbps * 2}k`]
      : []),
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(fps),
    '-t',
    String(durS),
    // Sin `+faststart` varias plataformas tardan en arrancar la reproducción
    // o rechazan el archivo directamente.
    '-movflags',
    '+faststart',
    opts.outputPath,
  )

  return { args, sidecars, inputPaths, width, height, fps, durationMs: edl.durationMs }
}
