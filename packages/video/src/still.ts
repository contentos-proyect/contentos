import {
  ASPECT_SIZES,
  SAFE_AREA,
  parseEdl,
  type Aspect,
  type Edl,
  type EdlInput,
  type Rect,
} from './edl'
import { buildFfmpegPlan, wrapText, type FfmpegPlan } from './ffmpeg/plan'
import { TEMA_POR_DEFECTO, type Theme } from './templates'

/**
 * Imagen fija: texto encima de una foto, y collages.
 *
 * La decisión que sostiene el archivo entero: **una tarjeta es un EDL de un
 * fotograma**. No hay un segundo motor de composición, ni un segundo dialecto
 * de maquetación, ni un segundo sitio donde escapar texto. Lo que ya existía
 * para vídeo —capas, rectángulos relativos, zona segura, tipografía, y sobre
 * todo el texto por ASS— vale igual cuando la duración es un instante.
 *
 * Eso trae tres cosas de regalo:
 *
 * - **El texto va por ASS y no por `drawtext`**, que en este repositorio ya se
 *   descartó tras estrellarse contra la realidad (ver la cabecera de `plan.ts`).
 *   Una tarjeta hereda esa decisión sin volver a tomarla.
 * - **Los collages salen solos.** Varias capas de imagen con su rectángulo ya
 *   eran una composición; lo único que faltaba era congelar el tiempo.
 * - **Una portada de vídeo es el mismo vídeo en el instante N.** `stillEdl`
 *   acepta cualquier EDL, así que la miniatura de una pieza sale de la pieza y
 *   no de un diseño paralelo que se desincroniza.
 *
 * Y cuesta cero: FFmpeg y aritmética. Ni clave, ni cuota, ni una llamada a
 * nadie.
 */

/**
 * Las capas tal y como se escriben, antes de que Zod rellene los defectos.
 *
 * `EdlInput['layers']` incluye `undefined` porque tiene valor por defecto; al
 * declarar una variable se estrecha solo, pero como tipo de retorno no, y
 * entonces no se puede ni recorrer lo que devuelve.
 */
type Capas = NonNullable<EdlInput['layers']>

// ---------------------------------------------------------------------------
// Congelar
// ---------------------------------------------------------------------------

/**
 * Duración nominal de un fotograma fijo.
 *
 * El EDL exige al menos 100 ms y el compilador reparte `enable='between(...)'`
 * por tiempo, así que un instante necesita durar algo. Un segundo es holgado y
 * no cuesta nada: solo se escribe el primer fotograma.
 */
const UN_INSTANTE = 1000

const SIN_ANIMACION = { in: 'none', out: 'none', inMs: 0, outMs: 0 } as const

/**
 * El mismo documento, quieto en un instante.
 *
 * Existe porque congelar no es «renderizar un fotograma»: hay cuatro cosas que
 * hay que deshacer o el resultado sale mal de formas que no avisan.
 *
 * 1. **Las animaciones.** Una capa con entrada en fundido es TRANSPARENTE en el
 *    milisegundo cero. Un EDL de vídeo perfectamente correcto daría una tarjeta
 *    en negro, y el fallo no se parecería en nada a su causa.
 * 2. **El audio.** Un fotograma no suena, y abrir la pista sería decodificar un
 *    archivo para nada —o fallar por un archivo que no hace falta—.
 * 3. **El punto del vídeo.** Si se congela el segundo 30 de un clip, hay que
 *    avanzar el puntero dentro del archivo de origen; si no, saldría su primer
 *    fotograma con el texto del segundo 30.
 * 4. **El karaoke.** El resaltado palabra a palabra se rellena con el tiempo:
 *    parado en un instante no resalta nada. Se cambia por el subtítulo entero,
 *    que es lo que se querría leer en una portada.
 */
export function stillEdl(edl: Edl, atMs = 0): Edl {
  const capas: Capas = []

  for (const capa of edl.layers) {
    if (capa.kind === 'audio') continue
    if (atMs < capa.startMs || atMs >= capa.startMs + capa.durationMs) continue

    const quieto = { startMs: 0, durationMs: UN_INSTANTE, animation: SIN_ANIMACION }

    switch (capa.kind) {
      case 'image':
        // Ken Burns es movimiento: en una imagen fija solo sería un zoom
        // arbitrario sobre el encuadre que alguien ya decidió.
        capas.push({ ...capa, ...quieto, kenBurns: 0 })
        break
      case 'video':
        capas.push({ ...capa, ...quieto, trimStartMs: capa.trimStartMs + (atMs - capa.startMs) })
        break
      case 'captions': {
        const enCurso = capa.cues.find(
          (c) => atMs - capa.startMs >= c.fromMs && atMs - capa.startMs < c.toMs,
        )
        if (!enCurso) break
        capas.push({
          ...capa,
          ...quieto,
          cues: [{ fromMs: 0, toMs: UN_INSTANTE, text: enCurso.text }],
          highlight: false,
        })
        break
      }
      default:
        capas.push({ ...capa, ...quieto })
    }
  }

  return parseEdl({ ...edl, fps: 1, durationMs: UN_INSTANTE, layers: capas })
}

export interface StillOptions {
  outputPath: string
  /** Donde se escriben los auxiliares. FFmpeg debe ejecutarse con este cwd. */
  workDir: string
  /** Raíz de los assets con ruta relativa. */
  publicDir: string
  /** Instante del que se saca el fotograma. Cero para una tarjeta. */
  atMs?: number
  /** Calidad JPEG, 1 (mejor) a 31. */
  quality?: number
  scale?: number
}

/**
 * Los argumentos de FFmpeg para escribir un fotograma.
 *
 * Congela por dentro a propósito: quien pide una imagen no debería tener que
 * acordarse de que los fundidos existen.
 */
export function buildStillPlan(edl: Edl, aspect: Aspect, opts: StillOptions): FfmpegPlan {
  return buildFfmpegPlan(stillEdl(edl, opts.atMs ?? 0), aspect, {
    outputPath: opts.outputPath,
    workDir: opts.workDir,
    publicDir: opts.publicDir,
    still: true,
    ...(opts.quality !== undefined ? { quality: opts.quality } : {}),
    ...(opts.scale !== undefined ? { scale: opts.scale } : {}),
  })
}

// ---------------------------------------------------------------------------
// Maquetación del texto
// ---------------------------------------------------------------------------

/** Dónde va el bloque de texto dentro de la zona segura. */
export type Posicion = 'top' | 'center' | 'bottom'

/**
 * Cuerpo de cada pieza, en fracción del ALTO del lienzo.
 *
 * Por formato y no una sola cifra porque el tamaño se mide contra el alto: un
 * 0,05 son 96 px en una historia y 54 px en una miniatura, y el que se lee de
 * lejos es el segundo. Lo que se persigue es que la línea ocupe un ancho
 * parecido en los cuatro, no que el número sea el mismo.
 */
const CUERPO: Record<Aspect, { titular: number; subtitulo: number; pie: number }> = {
  '9:16': { titular: 0.048, subtitulo: 0.026, pie: 0.018 },
  '4:5': { titular: 0.055, subtitulo: 0.03, pie: 0.021 },
  '1:1': { titular: 0.065, subtitulo: 0.035, pie: 0.024 },
  '16:9': { titular: 0.075, subtitulo: 0.04, pie: 0.028 },
}

/** Anchos del bloque, en fracción del ancho del lienzo. */
const ANCHO = { titular: 0.86, subtitulo: 0.82, pie: 0.8, acento: 0.12 }

const ALTO_ACENTO = 0.008
const HUECO = 0.022

/**
 * Un pelo de aire contra el borde de la zona segura.
 *
 * La zona segura se mide en fracciones y se pinta en píxeles enteros: un bloque
 * apoyado exactamente en la línea puede redondear hacia fuera. Cuatro milésimas
 * son unos 8 px en vertical — invisibles, y suficientes para que «dentro» sea
 * dentro también después de redondear.
 */
const MARGEN = 0.004

/**
 * Interlineado con el que se reserva sitio.
 *
 * libass usa el espaciado natural de la tipografía, que ronda 1,2 veces el
 * cuerpo. Se reserva un poco de más: quedarse corto significa que el titular se
 * sale de la zona segura, y eso ya no se arregla mirando.
 */
const INTERLINEADO = 1.25

/**
 * Cuánto alto va a ocupar de verdad este texto.
 *
 * Usa la MISMA aritmética que el generador de ASS (`wrapText` con el ancho
 * medio de carácter en 0,52 del cuerpo). Que sea la misma es el punto entero:
 * si la maquetación estimara por su cuenta, la zona segura se comprobaría
 * contra un alto que no es el que se pinta.
 */
export function altoDelTexto(
  texto: string,
  cuerpoRel: number,
  anchoRel: number,
  aspect: Aspect,
): number {
  const { width, height } = ASPECT_SIZES[aspect]
  const cuerpo = Math.max(8, Math.round(cuerpoRel * height))
  const maxChars = Math.max(8, Math.floor((anchoRel * width) / (cuerpo * 0.52)))
  const alto = (wrapText(texto, maxChars).length * cuerpo * INTERLINEADO) / height
  // Tope en el lienzo entero: un texto absurdamente largo desborda igual, pero
  // desborda pintado. Sin el tope, el rectángulo se sale del rango que admite
  // el EDL y lo que falla es el documento, no la maquetación.
  return Math.min(1, alto)
}

interface Texto {
  headline: string
  subtitle?: string | undefined
  /** Pie pequeño: la cuenta, la fuente, la fecha. */
  footer?: string | undefined
  position?: Posicion | undefined
}

function rect(y: number, ancho: number, alto: number): Rect {
  return { x: 0.5, y, width: ancho, height: alto, anchor: 'center', rotation: 0 }
}

/**
 * El bloque de texto de una tarjeta, ya colocado dentro de la zona segura.
 *
 * Lo comparten la tarjeta y el collage: un titular sobre una foto y un titular
 * sobre cuatro fotos es el mismo titular, y tenerlo dos veces es tenerlo
 * distinto dentro de dos meses.
 */
function capasDeTexto(
  texto: Texto,
  aspect: Aspect,
  theme: typeof TEMA_POR_DEFECTO,
  z: number,
): Capas {
  const safe = SAFE_AREA[aspect]
  const cuerpo = CUERPO[aspect]

  const altoTitular = altoDelTexto(texto.headline, cuerpo.titular, ANCHO.titular, aspect)
  const altoSubtitulo = texto.subtitle
    ? altoDelTexto(texto.subtitle, cuerpo.subtitulo, ANCHO.subtitulo, aspect)
    : 0
  const altoPie = texto.footer ? altoDelTexto(texto.footer, cuerpo.pie, ANCHO.pie, aspect) : 0

  const total =
    ALTO_ACENTO +
    HUECO +
    altoTitular +
    (texto.subtitle ? HUECO + altoSubtitulo : 0) +
    (texto.footer ? HUECO + altoPie : 0)

  const desde = safe.top + MARGEN
  const hasta = 1 - safe.bottom - MARGEN
  const banda = hasta - desde
  // Un texto que no cabe en la zona segura se centra pase lo que pase: pegarlo
  // arriba o abajo lo sacaría por un solo lado, y centrado al menos se pierde
  // lo mismo por los dos. Que quepa es responsabilidad de quien escribe.
  const posicion = total > banda ? 'center' : (texto.position ?? 'bottom')
  const arriba =
    posicion === 'top' ? desde : posicion === 'center' ? desde + (banda - total) / 2 : hasta - total

  let y = arriba
  const centro = (alto: number): number => {
    const c = y + alto / 2
    y += alto
    return c
  }

  const capas: Capas = [
    {
      id: 'acento',
      kind: 'shape',
      shape: 'rect',
      durationMs: UN_INSTANTE,
      color: theme.primary,
      rect: rect(centro(ALTO_ACENTO), ANCHO.acento, ALTO_ACENTO),
      z: z + 1,
      animation: SIN_ANIMACION,
    },
  ]

  y += HUECO
  capas.push({
    id: 'titular',
    kind: 'text',
    durationMs: UN_INSTANTE,
    text: texto.headline,
    z: z + 10,
    rect: rect(centro(altoTitular), ANCHO.titular, altoTitular),
    typography: {
      size: cuerpo.titular,
      weight: 800,
      color: theme.foreground,
      lineHeight: 1.15,
      // `stroke: 0` NO significa sin contorno: el generador de ASS lo pone al
      // 5% del cuerpo. Es lo que hace que el blanco sobreviva a una foto clara.
      stroke: 0,
      shadow: true,
    },
    animation: SIN_ANIMACION,
  })

  if (texto.subtitle) {
    y += HUECO
    capas.push({
      id: 'subtitulo',
      kind: 'text',
      durationMs: UN_INSTANTE,
      text: texto.subtitle,
      z: z + 8,
      rect: rect(centro(altoSubtitulo), ANCHO.subtitulo, altoSubtitulo),
      typography: {
        size: cuerpo.subtitulo,
        weight: 500,
        color: theme.foreground,
        lineHeight: 1.25,
        shadow: true,
      },
      animation: SIN_ANIMACION,
    })
  }

  if (texto.footer) {
    y += HUECO
    capas.push({
      id: 'pie',
      kind: 'text',
      durationMs: UN_INSTANTE,
      text: texto.footer,
      z: z + 6,
      rect: rect(centro(altoPie), ANCHO.pie, altoPie),
      typography: {
        size: cuerpo.pie,
        weight: 600,
        color: theme.primary,
        lineHeight: 1.2,
        shadow: true,
      },
      animation: SIN_ANIMACION,
    })
  }

  return capas
}

// ---------------------------------------------------------------------------
// Tarjeta
// ---------------------------------------------------------------------------

export interface CardInput {
  slug: string
  aspect: Aspect
  /** Titular. Es lo único obligatorio: una tarjeta sin texto es una foto. */
  headline: string
  /**
   * Imagen de fondo. Ruta absoluta o relativa a la carpeta pública.
   *
   * Se coloca a sangre y recortada al centro, así que conviene que ya venga en
   * el lienzo de destino: el encuadre lo decide `planLienzo`, que sabe cuándo
   * recortar pierde demasiado y hay que difuminar los lados en su lugar.
   */
  image?: string | undefined
  subtitle?: string | undefined
  footer?: string | undefined
  theme?: Theme | undefined
  position?: Posicion | undefined
  /**
   * Velo oscuro sobre la foto, 0..1.
   *
   * Sin él, un titular blanco sobre un cielo desaparece. Es plano y no
   * degradado porque `drawbox` no hace degradados y una caja uniforme se ve
   * mejor que un degradado falso hecho con tres cajas.
   */
  scrim?: number | undefined
}

/** Velo por defecto cuando hay foto. Suficiente para leer sin apagar la imagen. */
const VELO = 0.38

/**
 * Una tarjeta: foto, velo y texto.
 *
 * Es la pieza que faltaba para que el sistema produzca algo publicable sin
 * vídeo: la mayoría de lo que se publica en redes es una imagen con una frase
 * encima, y hasta ahora esto solo sabía generar la imagen.
 */
export function cardEdl(input: CardInput): Edl {
  const theme = { ...TEMA_POR_DEFECTO, ...input.theme }
  const capas: Capas = [
    {
      id: 'fondo',
      kind: 'solid',
      durationMs: UN_INSTANTE,
      color: theme.background,
      z: 0,
      // Explícito aunque `stillEdl` lo apagaría igual: el fundido por defecto
      // del EDL es de vídeo, y una tarjeta puede acabar siendo el primer plano
      // de uno. Que su fondo aparezca desde el negro no lo quiere nadie.
      animation: SIN_ANIMACION,
    },
  ]

  if (input.image) {
    capas.push({
      id: 'imagen',
      kind: 'image',
      durationMs: UN_INSTANTE,
      src: input.image,
      fit: 'cover',
      kenBurns: 0,
      rect: { x: 0.5, y: 0.5, width: 1, height: 1, anchor: 'center', rotation: 0 },
      z: 5,
      animation: SIN_ANIMACION,
    })

    const velo = Math.max(0, Math.min(1, input.scrim ?? VELO))
    if (velo > 0) {
      capas.push({
        id: 'velo',
        kind: 'shape',
        shape: 'rect',
        durationMs: UN_INSTANTE,
        color: '#000000',
        opacity: velo,
        rect: { x: 0.5, y: 0.5, width: 1, height: 1, anchor: 'center', rotation: 0 },
        z: 10,
        animation: SIN_ANIMACION,
      })
    }
  }

  capas.push(...capasDeTexto(input, input.aspect, theme, 90))

  return parseEdl({
    slug: input.slug,
    title: input.headline.slice(0, 80),
    fps: 1,
    durationMs: UN_INSTANTE,
    formats: [input.aspect],
    theme,
    layers: capas,
  })
}

// ---------------------------------------------------------------------------
// Collage
// ---------------------------------------------------------------------------

/** Cuántas viñetas caben en un collage antes de que cada una sea un sello. */
export const MAXIMO_VINETAS = 4

/**
 * Separación entre viñetas, en fracción del ANCHO del lienzo.
 *
 * Se mide contra el ancho en las dos direcciones a propósito: un 0,012 del alto
 * y un 0,012 del ancho son separaciones distintas en una historia, y el ojo ve
 * la diferencia enseguida.
 */
const SEPARACION = 0.012

/**
 * Dónde va cada viñeta.
 *
 * Función pura y exportada porque es donde están los errores de verdad: una
 * viñeta que se sale por la derecha, una fila que no suma uno, un hueco que en
 * vertical sale del doble de ancho que en horizontal.
 */
export function collageGrid(cuantas: number, aspect: Aspect, separacion = SEPARACION): Rect[] {
  const n = Math.max(1, Math.min(MAXIMO_VINETAS, Math.round(cuantas)))
  const { width, height } = ASPECT_SIZES[aspect]
  const gx = separacion
  const gy = (separacion * width) / height

  const caja = (x: number, y: number, w: number, h: number): Rect => ({
    x,
    y,
    width: w,
    height: h,
    anchor: 'topLeft',
    rotation: 0,
  })

  const mitadX = (1 - gx) / 2
  const mitadY = (1 - gy) / 2
  const vertical = height > width

  if (n === 1) return [caja(0, 0, 1, 1)]

  if (n === 2) {
    return vertical
      ? [caja(0, 0, 1, mitadY), caja(0, mitadY + gy, 1, mitadY)]
      : [caja(0, 0, mitadX, 1), caja(mitadX + gx, 0, mitadX, 1)]
  }

  if (n === 3) {
    // Una grande y dos pequeñas: tres iguales en tira dejan cada una demasiado
    // estrecha para que se vea nada. La grande se lleva el 62%.
    if (vertical) {
      const alta = (1 - gy) * 0.62
      const baja = 1 - gy - alta
      return [
        caja(0, 0, 1, alta),
        caja(0, alta + gy, mitadX, baja),
        caja(mitadX + gx, alta + gy, mitadX, baja),
      ]
    }
    const ancha = (1 - gx) * 0.62
    const estrecha = 1 - gx - ancha
    return [
      caja(0, 0, ancha, 1),
      caja(ancha + gx, 0, estrecha, mitadY),
      caja(ancha + gx, mitadY + gy, estrecha, mitadY),
    ]
  }

  return [
    caja(0, 0, mitadX, mitadY),
    caja(mitadX + gx, 0, mitadX, mitadY),
    caja(0, mitadY + gy, mitadX, mitadY),
    caja(mitadX + gx, mitadY + gy, mitadX, mitadY),
  ]
}

export interface CollageInput {
  slug: string
  aspect: Aspect
  /** Rutas de las imágenes. De la quinta en adelante se ignoran. */
  images: string[]
  headline?: string | undefined
  subtitle?: string | undefined
  footer?: string | undefined
  theme?: Theme | undefined
  position?: Posicion | undefined
  scrim?: number | undefined
  separacion?: number | undefined
}

/**
 * Varias imágenes en un lienzo, con texto opcional encima.
 *
 * El hueco entre viñetas no se dibuja: se deja ver el fondo. Por eso el color
 * del hueco es el de la marca sin tener que pintarlo, y por eso no hay ni un
 * filtro de más.
 */
export function collageEdl(input: CollageInput): Edl {
  const theme = { ...TEMA_POR_DEFECTO, ...input.theme }
  const fotos = input.images.filter((s) => s.trim().length > 0).slice(0, MAXIMO_VINETAS)
  const rejilla = collageGrid(fotos.length, input.aspect, input.separacion ?? SEPARACION)

  const capas: Capas = [
    {
      id: 'fondo',
      kind: 'solid',
      durationMs: UN_INSTANTE,
      color: theme.background,
      z: 0,
      // Explícito aunque `stillEdl` lo apagaría igual: el fundido por defecto
      // del EDL es de vídeo, y una tarjeta puede acabar siendo el primer plano
      // de uno. Que su fondo aparezca desde el negro no lo quiere nadie.
      animation: SIN_ANIMACION,
    },
  ]

  fotos.forEach((src, i) => {
    capas.push({
      id: `foto-${i + 1}`,
      kind: 'image',
      durationMs: UN_INSTANTE,
      src,
      fit: 'cover',
      kenBurns: 0,
      rect: rejilla[i] as Rect,
      z: 5 + i,
      animation: SIN_ANIMACION,
    })
  })

  if (input.headline) {
    const velo = Math.max(0, Math.min(1, input.scrim ?? VELO))
    if (velo > 0) {
      capas.push({
        id: 'velo',
        kind: 'shape',
        shape: 'rect',
        durationMs: UN_INSTANTE,
        color: '#000000',
        opacity: velo,
        rect: { x: 0.5, y: 0.5, width: 1, height: 1, anchor: 'center', rotation: 0 },
        z: 50,
        animation: SIN_ANIMACION,
      })
    }
    capas.push(...capasDeTexto({ ...input, headline: input.headline }, input.aspect, theme, 90))
  }

  return parseEdl({
    slug: input.slug,
    title: input.headline?.slice(0, 80) ?? '',
    fps: 1,
    durationMs: UN_INSTANTE,
    formats: [input.aspect],
    theme,
    layers: capas,
  })
}
