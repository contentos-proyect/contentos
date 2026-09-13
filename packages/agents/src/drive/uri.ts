/**
 * El identificador de un contenido que vive fuera.
 *
 * Formato: `<esquema>:<id>@<version>`. Hoy solo hay un esquema —Drive— pero el
 * prefijo va desde el principio: el día que entre otro sitio, lo que ya está
 * guardado sigue diciendo de dónde venía sin tener que adivinarlo.
 *
 *     drive:1a2B3c4D5e@17
 *
 * La versión forma parte de la identidad. Drive la sube al editar un archivo
 * SIN cambiarle el id, así que un identificador sin versión haría que el vídeo
 * de ayer y su recorte de hoy fueran, para el sistema, el mismo contenido — y
 * cualquier caché en disco serviría los bytes viejos sin que nada fallara.
 */

export interface Remoto {
  esquema: 'drive'
  id: string
  version: string
}

export function uriRemota(fileId: string, version: string): string {
  return `drive:${fileId}@${version}`
}

export function leerRemoto(uri: string): Remoto | null {
  const m = /^drive:([^@]+)@(.+)$/.exec(uri)
  if (!m || !m[1] || !m[2]) return null
  return { esquema: 'drive', id: m[1], version: m[2] }
}

/**
 * Nombre del archivo con el que se guarda en disco lo que se trae.
 *
 * Determinista y derivado solo del identificador, que es lo que lo convierte en
 * caché sin necesitar invalidación: si el archivo ya existe, ES este contenido,
 * porque un contenido distinto tendría otra versión y por tanto otro nombre.
 *
 * Sin extensión a propósito: quien lee estos archivos es FFmpeg, que reconoce
 * el formato por el contenido, y una extensión inventada a partir del nombre en
 * Drive sería una pista que puede mentir.
 */
export function nombreCache(uri: string): string {
  return `remoto_${uri.replace(/[^A-Za-z0-9._-]/g, '_')}`
}
