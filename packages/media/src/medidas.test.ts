import { describe, expect, it } from 'vitest'
import { medirImagen, medirJpeg, medirPng } from './medidas'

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

  it('con bytes que no son una imagen devuelve null', () => {
    expect(medirImagen(Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]))).toBeNull()
  })
})
