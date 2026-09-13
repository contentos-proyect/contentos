import { ContentOsError } from '@contentos/core'

/**
 * Llevar una imagen al lienzo que pide cada sitio.
 *
 * El problema es concreto y caro de ignorar: un generador de imágenes devuelve
 * lo que le sale —flux-1-schnell entrega cuadrado— y una historia de Instagram
 * es 1080×1920. Publicar el cuadrado tal cual significa que la plataforma lo
 * recorta ella, por el centro y sin preguntar. Así que o lo decide el sistema o
 * lo decide el algoritmo de otro.
 *
 * Todo esto es **FFmpeg y aritmética**: cero llamadas, cero claves, cero coste.
 * Por eso está aquí y no detrás de una API de edición de pago.
 *
 * El fichero se divide en dos mitades a propósito:
 *
 * - **Planificar** es aritmética pura y se puede comprobar sin ejecutar nada.
 *   Es donde están los errores de verdad: un píxel de más en el recorte, un
 *   redondeo que deja una franja negra de un píxel, un color que viene del
 *   usuario y acaba dentro de un grafo de filtros.
 * - **Ejecutar** es una llamada a FFmpeg con lo que dijo el plan.
 *
 * La salida es **siempre JPEG**, y conviene decir por qué: estas imágenes son
 * derivadas para publicar, toda plataforma las recodifica a JPEG de todos
 * modos, y un PNG de 1080×1920 se pasa del techo de 8 MB por fila del almacén
 * más veces de las que uno esperaría. El original no se toca.
 */

export interface Lienzo {
  width: number
  height: number
}

/** Qué hacer cuando el original y el lienzo no tienen la misma forma. */
export type Ajuste =
  /** Ampliar hasta cubrir y cortar lo que sobra. Se pierde imagen. */
  | 'recortar'
  /** Encajar entera y rellenar los lados con una copia ampliada y borrosa. */
  | 'difuminar'
  /** Encajar entera y rellenar los lados con un color plano. */
  | 'color'

export interface OpcionesLienzo {
  /**
   * Dónde está lo que no se puede perder, en coordenadas relativas (0..1).
   * Solo lo usa `recortar`; el centro es lo razonable por defecto.
   */
  foco?: { x: number; y: number }
  /** Relleno de `color`. Se acepta `#rgb` o `#rrggbb`; cualquier otra cosa, negro. */
  color?: string
}

export interface PlanLienzo {
  ajuste: Ajuste
  origen: Lienzo
  destino: Lienzo
  /** El grafo entero, listo para `-filter_complex`. Termina en `[out]`. */
  filtro: string
  /**
   * Factor que se le aplica al original. Por encima de 1 se está ampliando, y
   * ampliar se ve: el que llama decide si eso le vale, pero se le dice.
   */
  ampliacion: number
  /** Fracción del original que se tira por el recorte, 0..1. */
  recorte: number
  /** El original ya tiene ese tamaño exacto: no hay nada que hacer. */
  identico: boolean
}

/**
 * A partir de aquí recortar deja de ser encuadrar y empieza a ser mutilar.
 *
 * Un cuadrado a 4:5 pierde el 20% —eso lo recorta cualquiera a mano y queda
 * mejor a pantalla completa—. Un cuadrado a 9:16 pierde el 44%, y ahí ya no se
 * está encuadrando: se está tirando media imagen. El umbral cae entre los dos.
 */
export const PERDIDA_MAXIMA = 0.25

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i

/**
 * El color del relleno sale de la paleta de la marca, o sea de algo que
 * escribe una persona en un formulario, y acaba dentro de un grafo de filtros
 * de FFmpeg donde una coma abre otro filtro. Así que no se "escapa": se
 * reconoce un color o no se usa.
 */
export function colorSeguro(valor: string | undefined): string {
  const m = HEX.exec((valor ?? '').trim())
  if (!m) return 'black'
  const h = m[1]!.toLowerCase()
  return `0x${h.length === 3 ? [...h].map((c) => c + c).join('') : h}`
}

function acotar(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n))
}

/** Escala mínima que hace que el original cubra el lienzo entero. */
function cubre(o: Lienzo, d: Lienzo): { k: number; width: number; height: number } {
  const k = Math.max(d.width / o.width, d.height / o.height)
  // `ceil` y no `round`: quedarse un píxel corto deja una franja negra en el
  // borde, y ese es el fallo que nadie ve hasta que está publicado.
  return {
    k,
    width: Math.max(d.width, Math.ceil(o.width * k)),
    height: Math.max(d.height, Math.ceil(o.height * k)),
  }
}

/** Escala máxima que hace que el original quepa entero dentro del lienzo. */
function cabe(o: Lienzo, d: Lienzo): { k: number; width: number; height: number } {
  const k = Math.min(d.width / o.width, d.height / o.height)
  return {
    k,
    width: acotar(Math.round(o.width * k), 1, d.width),
    height: acotar(Math.round(o.height * k), 1, d.height),
  }
}

/** Qué fracción del original se pierde si se recorta al lienzo. */
export function perdidaAlRecortar(origen: Lienzo, destino: Lienzo): number {
  const k = Math.max(destino.width / origen.width, destino.height / origen.height)
  const visible = (destino.width / k) * (destino.height / k)
  return acotar(1 - visible / (origen.width * origen.height), 0, 1)
}

/**
 * El ajuste que elegiría alguien con criterio, sin preguntárselo.
 *
 * No es un valor por defecto cómodo: es la decisión. Recortar cuando se pierde
 * poco da una imagen limpia y a pantalla completa; difuminar cuando se perdería
 * mucho conserva la imagen entera y encima se ve como lo que hace todo el
 * mundo en vertical.
 */
export function ajusteAutomatico(origen: Lienzo, destino: Lienzo): Ajuste {
  return perdidaAlRecortar(origen, destino) <= PERDIDA_MAXIMA ? 'recortar' : 'difuminar'
}

function entero(n: number): number {
  return Math.round(n)
}

/**
 * Qué habría que hacerle a esta imagen para que quepa en este lienzo.
 *
 * Devuelve números y un grafo de filtros, no efectos secundarios: se puede
 * comprobar entero sin tocar un archivo.
 */
export function planLienzo(
  origen: Lienzo,
  destino: Lienzo,
  ajuste: Ajuste | 'auto' = 'auto',
  opts: OpcionesLienzo = {},
): PlanLienzo {
  const o = { width: entero(origen.width), height: entero(origen.height) }
  const d = { width: entero(destino.width), height: entero(destino.height) }
  if (!(o.width > 0 && o.height > 0 && d.width > 0 && d.height > 0)) {
    throw new ContentOsError(
      `Lienzo imposible: ${o.width}×${o.height} → ${d.width}×${d.height}. ` +
        'Sin las medidas del original no se puede encuadrar nada.',
      { class: 'terminal' },
    )
  }

  const elegido: Ajuste = ajuste === 'auto' ? ajusteAutomatico(o, d) : ajuste
  const identico = o.width === d.width && o.height === d.height

  if (elegido === 'recortar') {
    const c = cubre(o, d)
    const fx = acotar(opts.foco?.x ?? 0.5, 0, 1)
    const fy = acotar(opts.foco?.y ?? 0.5, 0, 1)
    const x = entero(acotar(c.width * fx - d.width / 2, 0, c.width - d.width))
    const y = entero(acotar(c.height * fy - d.height / 2, 0, c.height - d.height))
    return {
      ajuste: elegido,
      origen: o,
      destino: d,
      identico,
      ampliacion: c.k,
      recorte: perdidaAlRecortar(o, d),
      filtro:
        `[0:v]scale=${c.width}:${c.height},` +
        `crop=${d.width}:${d.height}:${x}:${y},format=yuv420p[out]`,
    }
  }

  const f = cabe(o, d)
  const ox = entero((d.width - f.width) / 2)
  const oy = entero((d.height - f.height) / 2)

  if (elegido === 'difuminar') {
    const c = cubre(o, d)
    const xc = entero((c.width - d.width) / 2)
    const yc = entero((c.height - d.height) / 2)
    // El desenfoque se mide contra el lienzo, no contra el original: así una
    // historia y una miniatura salen con el mismo aire, aunque partan de
    // imágenes de tamaños muy distintos.
    const sigma = Math.max(6, entero(Math.min(d.width, d.height) / 32))
    return {
      ajuste: elegido,
      origen: o,
      destino: d,
      identico,
      ampliacion: f.k,
      recorte: 0,
      filtro:
        `[0:v]split=2[fondo][frente];` +
        `[fondo]scale=${c.width}:${c.height},crop=${d.width}:${d.height}:${xc}:${yc},` +
        `gblur=sigma=${sigma}[b];` +
        `[frente]scale=${f.width}:${f.height}[f];` +
        `[b][f]overlay=${ox}:${oy},format=yuv420p[out]`,
    }
  }

  // El fondo se genera como fuente de color y la imagen se superpone encima,
  // en vez de `pad`: `pad` no compone la transparencia del original contra el
  // color, y un PNG con alfa acabaría con el fondo en negro a trozos.
  return {
    ajuste: 'color',
    origen: o,
    destino: d,
    identico,
    ampliacion: f.k,
    recorte: 0,
    filtro:
      `color=c=${colorSeguro(opts.color)}:s=${d.width}x${d.height}:d=1[fondo];` +
      `[0:v]scale=${f.width}:${f.height}[f];` +
      `[fondo][f]overlay=${ox}:${oy}:shortest=1,format=yuv420p[out]`,
  }
}

/**
 * Los argumentos de FFmpeg para ejecutar un plan.
 *
 * Aparte de la ejecución para poder comprobarlos sin binario: `-update 1` y
 * `-frames:v 1` son justo lo que separa «escribe una imagen» de «escribe una
 * secuencia», y de un GIF animado interesa el primer fotograma, no los ciento
 * veinte que trae.
 */
export function argsLienzo(
  entrada: string,
  salida: string,
  plan: PlanLienzo,
  calidad = 2,
): string[] {
  return [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    entrada,
    '-filter_complex',
    plan.filtro,
    '-map',
    '[out]',
    '-frames:v',
    '1',
    '-update',
    '1',
    '-q:v',
    String(acotar(entero(calidad), 1, 31)),
    salida,
  ]
}
