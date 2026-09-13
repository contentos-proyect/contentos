import { describe, expect, it } from 'vitest'
import { formatoDe, medirGif, medirImagen, medirJpeg, medirPng, medirWebp } from './medidas'

/**
 * Medir la imagen por sus bytes.
 *
 * Lo que se comprueba aquí no es aritmética de cabeceras: es que el sistema no
 * apunte en la base un tamaño que se pidió en vez del que llegó. El caso que
 * importa de verdad es el último —un proveedor que miente en su etiqueta— y es
 * el que justifica que `medirImagen` pruebe los dos formatos.
 */

const SOI = [0xff, 0xd8]
const EOI = [0xff, 0xd9]
const FIRMA_PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const IHDR = [0x49, 0x48, 0x44, 0x52]
/** Profundidad, tipo de color y los tres ceros de compresión, filtro y entrelazado. */
const RESTO_IHDR = [0x08, 0x06, 0x00, 0x00, 0x00]

const u16 = (n: number): number[] => [(n >> 8) & 0xff, n & 0xff]
const u32 = (n: number): number[] => [
  (n >>> 24) & 0xff,
  (n >>> 16) & 0xff,
  (n >>> 8) & 0xff,
  n & 0xff,
]

/**
 * Segmento JPEG con la longitud bien puesta.
 *
 * El `+ 2` es el detalle que se olvida: el campo de longitud **se cuenta a sí
 * mismo**. Calcularlo aquí en vez de escribirlo a mano es lo que hace que estas
 * pruebas no tengan números mágicos que se rompan al tocar una carga.
 */
const segmento = (marcador: number, carga: number[]): number[] => [
  0xff,
  marcador,
  ...u16(carga.length + 2),
  ...carga,
]

/** SOF0 de un componente: lleva el tamaño, que es lo único que el lector busca. */
const sof0 = (width: number, height: number): number[] =>
  segmento(0xc0, [0x08, ...u16(height), ...u16(width), 0x01, 0x01, 0x11, 0x00])

function jpeg(width: number, height: number, antes: number[] = []): Uint8Array {
  return Uint8Array.from([...SOI, ...antes, ...sof0(width, height), ...EOI])
}

function png(width: number, height: number): Uint8Array {
  return Uint8Array.from([
    ...FIRMA_PNG,
    ...u32(13),
    ...IHDR,
    ...u32(width),
    ...u32(height),
    ...RESTO_IHDR,
  ])
}

describe('JPEG', () => {
  it('lee el tamaño del marcador de fotograma', () => {
    expect(medirJpeg(jpeg(1024, 576))).toEqual({ width: 1024, height: 576 })
  })

  it('se salta los segmentos de antes', () => {
    const antes = [
      ...segmento(0xe0, new Array<number>(14).fill(0)), // APP0 con carga
      ...segmento(0xdb, [0x01, 0x02, 0x03]), // DQT
    ]
    expect(medirJpeg(jpeg(800, 600, antes))).toEqual({ width: 800, height: 600 })
  })

  /**
   * El error clásico: 0xC4 (tablas Huffman), 0xC8 y 0xCC caen dentro del rango
   * de los marcadores de fotograma y no son fotogramas. Leerlos como tal da un
   * tamaño inventado a partir de bytes de una tabla.
   */
  it('no confunde las tablas Huffman con el fotograma', () => {
    expect(medirJpeg(jpeg(320, 240, segmento(0xc4, [0x00, 0x01, 0x02, 0x03])))).toEqual({
      width: 320,
      height: 240,
    })
  })

  it('tolera el relleno de 0xFF entre segmentos', () => {
    expect(medirJpeg(jpeg(64, 64, [0xff, 0xff, 0xff]))).toEqual({ width: 64, height: 64 })
  })

  it('devuelve null si no es un JPEG, en vez de adivinar', () => {
    expect(medirJpeg(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]))).toBeNull()
    expect(medirJpeg(Uint8Array.from(SOI))).toBeNull()
    expect(medirJpeg(png(10, 10))).toBeNull()
  })

  it('un fotograma de tamaño cero no es un tamaño', () => {
    expect(medirJpeg(jpeg(0, 480))).toBeNull()
  })
})

describe('PNG', () => {
  it('lee el IHDR', () => {
    expect(medirPng(png(1920, 1080))).toEqual({ width: 1920, height: 1080 })
  })

  it('devuelve null sin la firma, aunque haya bytes de sobra', () => {
    // Con longitud suficiente a propósito: lo que descarta el PNG tiene que ser
    // la firma, no que el búfer sea corto.
    expect(medirPng(Uint8Array.from([...SOI, ...new Array<number>(30).fill(0)]))).toBeNull()
    expect(medirPng(Uint8Array.from(new Array<number>(10).fill(0x89)))).toBeNull()
  })
})

const u16le = (n: number): number[] => [n & 0xff, (n >> 8) & 0xff]
const u24le = (n: number): number[] => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff]
const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0))

function gif(width: number, height: number): Uint8Array {
  return Uint8Array.from([...ascii('GIF89a'), ...u16le(width), ...u16le(height), 0x00, 0x00])
}

/** RIFF con el trozo que se le diga; el tamaño del contenedor no se lee. */
function riff(trozo: string, carga: number[]): Uint8Array {
  const cuerpo = [...ascii('WEBP'), ...ascii(trozo), 0, 0, 0, 0, ...carga]
  return Uint8Array.from([...ascii('RIFF'), ...u16le(cuerpo.length), 0, 0, ...cuerpo])
}

function webpConPerdida(width: number, height: number): Uint8Array {
  return riff('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, ...u16le(width), ...u16le(height)])
}

function webpSinPerdida(width: number, height: number): Uint8Array {
  const w = width - 1
  const h = height - 1
  return riff('VP8L', [
    0x2f,
    w & 0xff,
    ((w >> 8) & 0x3f) | ((h & 0x03) << 6),
    (h >> 2) & 0xff,
    (h >> 10) & 0x0f,
  ])
}

function webpExtendido(width: number, height: number): Uint8Array {
  return riff('VP8X', [0, 0, 0, 0, ...u24le(width - 1), ...u24le(height - 1)])
}

describe('GIF', () => {
  it('lee el tamaño de la pantalla lógica', () => {
    expect(medirGif(gif(640, 480))).toEqual({ width: 640, height: 480 })
  })

  it('devuelve null si no es un GIF', () => {
    expect(medirGif(png(10, 10))).toBeNull()
  })
})

describe('WebP', () => {
  /**
   * Los tres a propósito: leer solo el primero dejaría sin medir justo a los
   * WebP modernos, que casi siempre son extendidos.
   */
  it('mide los tres formatos del contenedor', () => {
    expect(medirWebp(webpConPerdida(1024, 576))).toEqual({ width: 1024, height: 576 })
    expect(medirWebp(webpSinPerdida(1024, 576))).toEqual({ width: 1024, height: 576 })
    expect(medirWebp(webpExtendido(1024, 576))).toEqual({ width: 1024, height: 576 })
  })

  it('sin el código de sincronía no inventa un tamaño', () => {
    const roto = riff('VP8 ', [0, 0, 0, 0, 0, 0, ...u16le(100), ...u16le(100)])
    expect(medirWebp(roto)).toBeNull()
  })

  it('un trozo que no conoce se queda en null', () => {
    expect(medirWebp(riff('ANIM', new Array<number>(20).fill(0)))).toBeNull()
    expect(medirWebp(png(10, 10))).toBeNull()
  })
})

describe('formatoDe', () => {
  /**
   * Esto es lo que evita guardar un JPEG etiquetado como PNG. Como la ruta que
   * sirve los objetos manda `nosniff`, esa imagen no se vería nunca y el fallo
   * aparecería lejos de donde se cometió.
   */
  it('reconoce cada formato por su firma', () => {
    expect(formatoDe(png(4, 4))).toBe('image/png')
    expect(formatoDe(jpeg(4, 4))).toBe('image/jpeg')
    expect(formatoDe(gif(4, 4))).toBe('image/gif')
    expect(formatoDe(webpExtendido(4, 4))).toBe('image/webp')
  })

  it('lo que no es una imagen no tiene formato', () => {
    expect(formatoDe(Uint8Array.from(ascii('%PDF-1.7')))).toBeNull()
    expect(formatoDe(Uint8Array.from([]))).toBeNull()
    // RIFF sin WEBP es un WAV: mismo envoltorio, otra cosa.
    expect(formatoDe(Uint8Array.from([...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WAVE')]))).toBeNull()
  })
})

describe('medirImagen', () => {
  it('usa el tipo declarado cuando acierta', () => {
    expect(medirImagen(png(300, 200), 'image/png')).toEqual({ width: 300, height: 200 })
    expect(medirImagen(jpeg(300, 200), 'image/jpeg')).toEqual({ width: 300, height: 200 })
  })

  /**
   * Un proveedor que dice JPEG y devuelve PNG es un caso real. Acertar el
   * tamaño importa más que ser fiel a su etiqueta.
   */
  it('acierta aunque el proveedor mienta en el tipo', () => {
    expect(medirImagen(png(512, 512), 'image/jpeg')).toEqual({ width: 512, height: 512 })
    expect(medirImagen(jpeg(512, 384), 'image/png')).toEqual({ width: 512, height: 384 })
  })

  it('sin tipo declarado también mide', () => {
    expect(medirImagen(png(8, 8))).toEqual({ width: 8, height: 8 })
  })

  it('mide también lo que llega por una subida, no solo lo generado', () => {
    expect(medirImagen(gif(500, 500), 'image/gif')).toEqual({ width: 500, height: 500 })
    expect(medirImagen(webpConPerdida(720, 1280))).toEqual({ width: 720, height: 1280 })
  })

  it('con bytes que no son una imagen devuelve null', () => {
    expect(medirImagen(Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]))).toBeNull()
  })
})
