/**
 * Medir una imagen por sus bytes.
 *
 * Existe porque un generador de imagen **no siempre dice de qué tamaño es lo
 * que devolvió**, y apuntar en la base el tamaño que se pidió en vez del que
 * llegó es la clase de mentira que no falla hoy: falla el día que algo recorta
 * un 1024×1024 que en realidad medía 1024×576.
 *
 * Es una lectura de cabecera, no un decodificador: lee los primeros bytes y no
 * toca el resto. Cuesta microsegundos y no trae ninguna dependencia.
 */

export interface Medidas {
  width: number
  height: number
}

/** Dimensiones de un JPEG leyendo su marcador SOF. `null` si no es un JPEG. */
export function medirJpeg(bytes: Uint8Array): Medidas | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null

  let i = 2
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) {
      i++
      continue
    }
    const marcador = bytes[i + 1] as number
    // Una ristra de 0xFF entre segmentos es legal: es relleno.
    if (marcador === 0xff) {
      i++
      continue
    }
    // Marcadores sin carga: SOI, TEM y los de reinicio.
    if (marcador === 0xd8 || marcador === 0x01 || (marcador >= 0xd0 && marcador <= 0xd7)) {
      i += 2
      continue
    }
    const largo = ((bytes[i + 2] as number) << 8) | (bytes[i + 3] as number)
    // SOF0..SOFF excepto DHT (C4), JPG (C8) y DAC (CC), que no son cabeceras de
    // fotograma aunque caigan en el rango.
    const esSof =
      marcador >= 0xc0 &&
      marcador <= 0xcf &&
      marcador !== 0xc4 &&
      marcador !== 0xc8 &&
      marcador !== 0xcc
    if (esSof) {
      const height = ((bytes[i + 5] as number) << 8) | (bytes[i + 6] as number)
      const width = ((bytes[i + 7] as number) << 8) | (bytes[i + 8] as number)
      return width > 0 && height > 0 ? { width, height } : null
    }
    if (largo < 2) return null
    i += 2 + largo
  }
  return null
}

const PNG_FIRMA = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** Dimensiones de un PNG leyendo su IHDR. `null` si no es un PNG. */
export function medirPng(bytes: Uint8Array): Medidas | null {
  if (bytes.length < 24) return null
  for (let i = 0; i < PNG_FIRMA.length; i++) if (bytes[i] !== PNG_FIRMA[i]) return null
  const leer32 = (o: number): number =>
    ((bytes[o] as number) << 24) |
    ((bytes[o + 1] as number) << 16) |
    ((bytes[o + 2] as number) << 8) |
    (bytes[o + 3] as number)
  const width = leer32(16)
  const height = leer32(20)
  return width > 0 && height > 0 ? { width, height } : null
}

/**
 * Mide lo que sea, por el tipo declarado y, si no cuadra, probando.
 *
 * Probar los dos no es pereza: un proveedor que dice devolver JPEG y devuelve
 * PNG es un caso real, y es mejor acertar el tamaño que ser fiel a su etiqueta.
 */
export function medirImagen(bytes: Uint8Array, mimeType?: string): Medidas | null {
  if (mimeType === 'image/png') return medirPng(bytes) ?? medirJpeg(bytes)
  return medirJpeg(bytes) ?? medirPng(bytes)
}
