/**
 * Qué se admite cuando alguien arrastra un archivo a la biblioteca.
 *
 * Está aparte de la acción de servidor por una razón práctica: es la única
 * parte de una subida que se puede comprobar sin base de datos, sin sesión y
 * sin bytes, y es justo la parte donde se cometen los errores. Además la usan
 * los dos lados —el navegador para avisar ANTES de mandar ocho megas, y el
 * servidor para decidir de verdad—, y dos listas de tipos que tienen que
 * coincidir es una que acabará sin coincidir.
 *
 * El criterio general: **la extensión manda sobre lo que diga el navegador**.
 * `file.type` sale de la tabla de tipos del sistema operativo y en Windows viene
 * vacío para cosas tan normales como un `.m4a`; la extensión, en cambio, la
 * escribió alguien. Para las imágenes, además, el servidor mira los bytes: ahí
 * ni la extensión ni el navegador deciden nada.
 */

/**
 * El techo, y no es una opinión: es el `check` de la migración 0016.
 *
 * Ponerlo aquí más bajo sería inventarse una restricción; ponerlo más alto sería
 * dejar que el error lo dé Postgres a mitad de una transacción, después de haber
 * subido el archivo entero por la red. Este número tiene que ser ESE número.
 */
export const TOPE_BYTES = 8 * 1024 * 1024

export interface TipoAceptado {
  /** Con el que se guarda y con el que se sirve después. */
  mime: string
  /** La columna `kind` de `assets`. */
  kind: 'image' | 'audio' | 'video' | 'document'
  /** Carpeta lógica del almacén. Solo es legibilidad; la identidad es el hash. */
  carpeta: string
}

const IMAGEN = (mime: string): TipoAceptado => ({ mime, kind: 'image', carpeta: 'imagenes' })
const AUDIO = (mime: string): TipoAceptado => ({ mime, kind: 'audio', carpeta: 'audio' })
const VIDEO = (mime: string): TipoAceptado => ({ mime, kind: 'video', carpeta: 'video' })
const DOC = (mime: string): TipoAceptado => ({ mime, kind: 'document', carpeta: 'documentos' })

/**
 * Lo que entra, por extensión.
 *
 * La carpeta de las imágenes es la misma que la de las generadas a propósito:
 * la clave del almacén es el hash del contenido, así que subir una imagen que
 * el sistema ya había generado no guarda una segunda copia.
 */
export const ACEPTADOS: Record<string, TipoAceptado> = {
  jpg: IMAGEN('image/jpeg'),
  jpeg: IMAGEN('image/jpeg'),
  png: IMAGEN('image/png'),
  webp: IMAGEN('image/webp'),
  gif: IMAGEN('image/gif'),

  mp3: AUDIO('audio/mpeg'),
  wav: AUDIO('audio/wav'),
  m4a: AUDIO('audio/mp4'),
  ogg: AUDIO('audio/ogg'),
  oga: AUDIO('audio/ogg'),

  mp4: VIDEO('video/mp4'),
  webm: VIDEO('video/webm'),
  mov: VIDEO('video/quicktime'),

  pdf: DOC('application/pdf'),
  txt: DOC('text/plain'),
  md: DOC('text/markdown'),
  csv: DOC('text/csv'),
  json: DOC('application/json'),
  vtt: DOC('text/vtt'),
  srt: DOC('application/x-subrip'),
}

/** El atributo `accept` del campo, sacado de la misma lista y no escrito a mano. */
export const ACCEPT = Object.keys(ACEPTADOS)
  .map((e) => `.${e}`)
  .join(',')

export function extensionDe(nombre: string): string {
  const punto = nombre.lastIndexOf('.')
  return punto > 0 ? nombre.slice(punto + 1).toLowerCase() : ''
}

/**
 * El nombre que se guarda.
 *
 * Se queda con el último tramo por si llega una ruta entera —pasa— y se corta a
 * 120 caracteres porque la columna es libre y un nombre de mil letras rompe la
 * fila de la lista sin aportar nada.
 */
export function nombreLimpio(nombre: string): string {
  const solo = nombre.split(/[\\/]/).pop() ?? ''
  const limpio = solo.replace(/\s+/g, ' ').trim()
  return limpio.slice(0, 120) || 'archivo'
}

/**
 * El tamaño como lo cuenta el sistema operativo: en múltiplos de 1024.
 *
 * Es la unidad del techo —8 MB son 8·1024·1024— y decirlo en megas decimales
 * dejaría el aviso en «hasta 8.4 MB», que nadie reconoce como un límite. Y el
 * mínimo es 1 KB: un archivo que existe no puede aparecer como «0 KB».
 */
export function tamano(bytes: number): string {
  if (!bytes) return '—'
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  const megas = bytes / (1024 * 1024)
  return `${Number.isInteger(megas) ? megas : megas.toFixed(1)} MB`
}

export type Veredicto =
  { ok: true; tipo: TipoAceptado; nombre: string } | { ok: false; motivo: string }

/**
 * Lo que la acción de servidor contesta.
 *
 * Vive aquí y no junto a la acción porque un fichero `'use server'` solo puede
 * exportar funciones asíncronas, y porque el formulario del navegador necesita
 * el mismo tipo para pintar la respuesta.
 */
export interface ResultadoSubida {
  ok: boolean
  mensaje: string
}

/**
 * ¿Entra esto?
 *
 * Los motivos son frases enteras y dicen qué hacer después, porque este texto
 * se le enseña a quien acaba de elegir el archivo: «tipo no soportado» le deja
 * en el mismo sitio donde estaba.
 */
export function revisar(nombre: string, declarado: string, bytes: number): Veredicto {
  const limpio = nombreLimpio(nombre)
  if (bytes <= 0) {
    return { ok: false, motivo: `«${limpio}» está vacío: no hay nada que guardar.` }
  }
  if (bytes > TOPE_BYTES) {
    return {
      ok: false,
      motivo:
        `«${limpio}» pesa ${tamano(bytes)} y el almacén admite hasta ${tamano(TOPE_BYTES)} ` +
        `por archivo. Para un vídeo largo, usa el campo de abajo con la ruta del archivo: ` +
        `así no viaja entero, se procesa donde está.`,
    }
  }

  const ext = extensionDe(limpio)
  const porExtension = ACEPTADOS[ext]
  if (porExtension) return { ok: true, tipo: porExtension, nombre: limpio }

  // Sin extensión conocida todavía queda una oportunidad: que el navegador haya
  // dicho un tipo que sí conocemos. Pasa con archivos guardados sin extensión.
  const porTipo = Object.values(ACEPTADOS).find((t) => t.mime === declarado.toLowerCase())
  if (porTipo) return { ok: true, tipo: porTipo, nombre: limpio }

  return {
    ok: false,
    motivo:
      `No sé qué hacer con «${limpio}». Se admiten imágenes (jpg, png, webp, gif), ` +
      `audio (mp3, wav, m4a, ogg), vídeo (mp4, webm, mov) y documentos ` +
      `(pdf, txt, md, csv, json, vtt, srt).`,
  }
}
