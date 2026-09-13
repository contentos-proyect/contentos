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

const GIF_FIRMA = [0x47, 0x49, 0x46, 0x38] // 'GIF8', que cubre 87a y 89a.

/** Dimensiones de un GIF. Están en la pantalla lógica, y van en little-endian. */
export function medirGif(bytes: Uint8Array): Medidas | null {
  if (bytes.length < 10) return null
  for (let i = 0; i < GIF_FIRMA.length; i++) if (bytes[i] !== GIF_FIRMA[i]) return null
  const width = (bytes[6] as number) | ((bytes[7] as number) << 8)
  const height = (bytes[8] as number) | ((bytes[9] as number) << 8)
  return width > 0 && height > 0 ? { width, height } : null
}

function etiqueta(bytes: Uint8Array, desde: number, largo: number): string {
  let texto = ''
  for (let i = desde; i < desde + largo; i++) texto += String.fromCharCode(bytes[i] ?? 0)
  return texto
}

/**
 * Dimensiones de un WebP, que son tres formatos en un contenedor.
 *
 * El envoltorio RIFF es el mismo para los tres, pero el tamaño se guarda en un
 * sitio distinto en cada uno: `VP8 ` con pérdida lo pone en la cabecera del
 * fotograma, `VP8L` sin pérdida lo empaqueta en catorce bits cada lado, y
 * `VP8X` —el extendido, el que usan las animaciones— lo lleva en el lienzo.
 * Leer solo el primero es el error fácil: devolvería `null` justo para los
 * WebP modernos, que son casi todos.
 */
export function medirWebp(bytes: Uint8Array): Medidas | null {
  if (bytes.length < 20) return null
  if (etiqueta(bytes, 0, 4) !== 'RIFF' || etiqueta(bytes, 8, 4) !== 'WEBP') return null
  const b = (i: number): number => bytes[i] as number

  // Cada uno necesita llegar hasta un byte distinto, así que el largo se
  // comprueba en su rama y no arriba: el sin pérdida es cinco bytes más corto.
  switch (etiqueta(bytes, 12, 4)) {
    case 'VP8 ': {
      if (bytes.length < 30) return null
      // Código de sincronía del fotograma clave: sin él no hay tamaño que leer.
      if (b(23) !== 0x9d || b(24) !== 0x01 || b(25) !== 0x2a) return null
      const width = (b(26) | (b(27) << 8)) & 0x3fff
      const height = (b(28) | (b(29) << 8)) & 0x3fff
      return width > 0 && height > 0 ? { width, height } : null
    }
    case 'VP8L': {
      if (bytes.length < 25 || b(20) !== 0x2f) return null
      const width = 1 + (((b(22) & 0x3f) << 8) | b(21))
      const height = 1 + (((b(24) & 0x0f) << 10) | (b(23) << 2) | ((b(22) & 0xc0) >> 6))
      return { width, height }
    }
    case 'VP8X': {
      if (bytes.length < 30) return null
      // El lienzo se guarda menos uno, en tres bytes y al revés.
      const width = 1 + (b(24) | (b(25) << 8) | (b(26) << 16))
      const height = 1 + (b(27) | (b(28) << 8) | (b(29) << 16))
      return { width, height }
    }
    default:
      return null
  }
}

export type FormatoImagen = 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp'

function empiezaPor(bytes: Uint8Array, firma: number[]): boolean {
  if (bytes.length < firma.length) return false
  for (let i = 0; i < firma.length; i++) if (bytes[i] !== firma[i]) return false
  return true
}

/**
 * Qué imagen es esto, según sus bytes y no según quien la trae.
 *
 * Importa desde que se puede subir un archivo: el navegador manda el tipo que
 * deduce de la extensión, y un `.png` que en realidad es un JPEG se guardaría
 * con la etiqueta equivocada. Como la ruta que los sirve manda `nosniff` —y
 * hace bien—, esa imagen no se vería NUNCA, y el fallo aparecería lejos de
 * aquí. Mirar la firma cuesta cuatro bytes.
 */
export function formatoDe(bytes: Uint8Array): FormatoImagen | null {
  if (empiezaPor(bytes, PNG_FIRMA)) return 'image/png'
  if (empiezaPor(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (empiezaPor(bytes, GIF_FIRMA)) return 'image/gif'
  if (bytes.length >= 12 && etiqueta(bytes, 0, 4) === 'RIFF' && etiqueta(bytes, 8, 4) === 'WEBP') {
    return 'image/webp'
  }
  return null
}

/**
 * Mide lo que sea, por la firma y, si no la reconoce, probando.
 *
 * Probar no es pereza: un proveedor que dice devolver JPEG y devuelve PNG es un
 * caso real, y es mejor acertar el tamaño que ser fiel a su etiqueta.
 */
export function medirImagen(bytes: Uint8Array, mimeType?: string): Medidas | null {
  switch (formatoDe(bytes)) {
    case 'image/png':
      return medirPng(bytes)
    case 'image/jpeg':
      return medirJpeg(bytes)
    case 'image/gif':
      return medirGif(bytes)
    case 'image/webp':
      return medirWebp(bytes)
    default:
      break
  }
  if (mimeType === 'image/png') return medirPng(bytes) ?? medirJpeg(bytes)
  return medirJpeg(bytes) ?? medirPng(bytes)
}
