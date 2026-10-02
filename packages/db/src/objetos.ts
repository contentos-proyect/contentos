import { createHash } from 'node:crypto'
import type { ProjectId } from '@contentos/core'
import type { Sql } from './client'
import { peticionR2, r2Configurado } from './r2'

export const TOPE_OBJETO_EXTERNO = 512 * 1024 * 1024

/**
 * El almacén de objetos pequeños.
 *
 * Implementa en Postgres lo que el puerto `Storage` de `@contentos/core`
 * promete, y lo hace aquí —y no en el handler que genera imágenes— por una
 * razón concreta: el direccionamiento por contenido solo sirve si TODOS los
 * caminos calculan la clave igual. En cuanto haya un segundo productor (una
 * subida manual, un fotograma guardado, una portada recortada) la lógica de
 * «mismo contenido = misma clave» tiene que ser literalmente el mismo código,
 * o el deduplicado deja de existir sin que nada falle.
 *
 * El techo de tamaño vive en la base (8 MB por fila, migración 0016). Aquí no
 * se duplica la comprobación: se deja fallar a la base, que es la que manda.
 */

export interface ObjetoGuardado {
  id: string
  key: string
  mimeType: string
  bytes: number
  /** `false` si ese contenido exacto ya estaba guardado. */
  nuevo: boolean
}

export interface ObjetoLeido {
  body: Uint8Array
  mimeType: string
  bytes: number
  createdAt: string
}

/**
 * Extensión por tipo MIME.
 *
 * La clave lleva extensión aunque nada la necesite para funcionar: el día que
 * alguien mire la tabla a mano o estos objetos acaben en un bucket, saber qué
 * es cada cosa sin abrirla ahorra el rato tonto.
 */
const EXTENSION: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/mp4': 'm4a',
  'audio/ogg': 'ogg',
  'audio/webm': 'weba',
  // Vídeo aquí solo cabe si es corto: el techo de 8 MB por fila lo decide, no
  // esta tabla. Está porque un recorte de medio minuto sí entra, y hasta que
  // existió la subida desde el navegador no había forma de meterlo.
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'application/json': 'json',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/markdown': 'md',
  'text/csv': 'csv',
  'text/vtt': 'vtt',
  'application/x-subrip': 'srt',
}

function comoBuffer(body: Uint8Array): Buffer {
  return Buffer.isBuffer(body) ? body : Buffer.from(body)
}

/** SHA-256 del contenido en hexadecimal. Es la identidad del objeto. */
export function huellaDe(body: Uint8Array): string {
  return createHash('sha256').update(comoBuffer(body)).digest('hex')
}

/**
 * Clave de un objeto: `<carpeta>/<sha256>.<ext>`.
 *
 * La carpeta es solo legibilidad; la identidad es el hash. Dos llamadas con el
 * mismo contenido y carpetas distintas guardan dos filas, y está bien: la
 * carpeta dice PARA QUÉ se guardó.
 */
export function claveDeObjeto(carpeta: string, body: Uint8Array, mimeType: string): string {
  const ext = EXTENSION[mimeType] ?? 'bin'
  return `${carpeta}/${huellaDe(body)}.${ext}`
}

export interface GuardarObjeto {
  body: Uint8Array
  mimeType: string
  /** Carpeta lógica dentro del proyecto: 'imagenes', 'audio'… */
  carpeta: string
  origin?: 'generated' | 'upload' | 'external'
}

/**
 * Guarda bytes y devuelve su clave.
 *
 * Idempotente por contenido: repetir la llamada con los mismos bytes no
 * duplica nada y devuelve `nuevo: false`. Eso convierte «reintentar un paso
 * que ya había guardado» —el caso normal en un motor con reintentos— en una
 * operación gratuita en vez de en basura acumulada.
 */
export async function guardarObjeto(
  sql: Sql,
  projectId: ProjectId,
  { body, mimeType, carpeta, origin = 'generated' }: GuardarObjeto,
): Promise<ObjetoGuardado> {
  const key = claveDeObjeto(carpeta, body, mimeType)
  const previo = await sql.maybeOne<{ id: string; bytes: number; mime_type: string }>(
    `select id,coalesce(external_bytes,bytes) as bytes,mime_type from objects where project_id=$1 and key=$2`,
    [projectId, key],
  )
  if (previo)
    return {
      id: previo.id,
      key,
      mimeType: previo.mime_type,
      bytes: Number(previo.bytes),
      nuevo: false,
    }

  if (body.byteLength > TOPE_OBJETO_EXTERNO) throw new Error('El objeto supera el límite de 512 MB')
  const externo =
    r2Configurado() && (mimeType.startsWith('video/') || body.byteLength > 1024 * 1024)
  if (!externo && body.byteLength > 8388608)
    throw new Error('El objeto supera 8 MB; configura R2 para guardar archivos grandes')
  const externalKey = externo ? `${projectId}/${key}` : null
  if (externalKey) await peticionR2(externalKey, 'PUT', body)

  const insertado = await sql.maybeOne<{ id: string; bytes: number }>(
    `insert into objects (project_id, key, mime_type, body, origin, external_key, external_bytes)
     values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (project_id, key) do nothing
     returning id, coalesce(external_bytes, bytes) as bytes`,
    [
      projectId,
      key,
      mimeType,
      externo ? null : comoBuffer(body),
      origin,
      externalKey,
      externo ? body.byteLength : null,
    ],
  )
  if (insertado) {
    return { id: insertado.id, key, mimeType, bytes: Number(insertado.bytes), nuevo: true }
  }

  // Ya estaba. Se lee el id para poder devolver algo utilizable, pero NO el
  // cuerpo: quien llama quiere la clave, no los megas otra vez.
  const existente = await sql.one<{ id: string; bytes: number; mime_type: string }>(
    `select id, coalesce(external_bytes, bytes) as bytes, mime_type from objects where key = $1`,
    [key],
  )
  return {
    id: existente.id,
    key,
    mimeType: existente.mime_type,
    bytes: Number(existente.bytes),
    nuevo: false,
  }
}

/** Lee un objeto por su clave. `null` si no existe en este proyecto. */
export async function leerObjeto(sql: Sql, key: string): Promise<ObjetoLeido | null> {
  const fila = await sql.maybeOne<{
    body: Uint8Array
    mime_type: string
    bytes: number
    created_at: string
    external_key: string | null
  }>(
    `select body, mime_type, coalesce(external_bytes, bytes) as bytes, created_at, external_key from objects where key = $1`,
    [key],
  )
  if (!fila) return null
  return {
    body: fila.external_key
      ? new Uint8Array(await (await peticionR2(fila.external_key, 'GET')).arrayBuffer())
      : fila.body,
    mimeType: fila.mime_type,
    bytes: Number(fila.bytes),
    createdAt: fila.created_at,
  }
}

export interface MedidaObjeto {
  mimeType: string
  bytes: number
}

/**
 * Solo el tamaño y el tipo de un objeto, sin traer el cuerpo.
 *
 * La usa quien tiene que decidir si una petición `Range` tiene sentido —el
 * `Content-Range` necesita saber el total— antes de gastar memoria trayendo
 * megas que a lo mejor ni hacen falta.
 */
export async function medidaDeObjeto(sql: Sql, key: string): Promise<MedidaObjeto | null> {
  const fila = await sql.maybeOne<{ mime_type: string; bytes: number }>(
    `select mime_type, coalesce(external_bytes, bytes) as bytes from objects where key = $1`,
    [key],
  )
  if (!fila) return null
  return { mimeType: fila.mime_type, bytes: Number(fila.bytes) }
}

/**
 * Un trozo del cuerpo, para servir peticiones `Range` sin traer el objeto
 * entero a memoria — importante para vídeo, lo único de este almacén que
 * puede acercarse al techo de 8 MB por fila.
 *
 * `desde` es 0-based y `longitud` en bytes, como cualquier rango HTTP;
 * `substring` de Postgres es 1-based, así que el ajuste se hace aquí y no en
 * cada sitio que llame a esto.
 */
export async function leerObjetoParcial(
  sql: Sql,
  key: string,
  desde: number,
  longitud: number,
): Promise<{ body: Uint8Array; mimeType: string } | null> {
  if (!Number.isSafeInteger(desde) || !Number.isSafeInteger(longitud) || desde < 0 || longitud <= 0)
    throw new Error('Rango inválido')
  const fila = await sql.maybeOne<{
    body: Uint8Array
    mime_type: string
    external_key: string | null
  }>(
    `select substring(body from $2 for $3) as body, mime_type, external_key
       from objects where key = $1`,
    [key, desde + 1, longitud],
  )
  if (!fila) return null
  if (fila.external_key) {
    const res = await peticionR2(
      fila.external_key,
      'GET',
      undefined,
      `bytes=${desde}-${desde + longitud - 1}`,
    )
    if (res.status !== 206) throw new Error('R2 no respetó el rango')
    return { body: new Uint8Array(await res.arrayBuffer()), mimeType: fila.mime_type }
  }
  return { body: fila.body, mimeType: fila.mime_type }
}

/** Borra un objeto. Devuelve `true` si había algo que borrar. */
export async function borrarObjeto(sql: Sql, key: string): Promise<boolean> {
  const objeto = await sql.maybeOne<{ external_key: string | null }>(
    `select external_key from objects where key = $1`,
    [key],
  )
  if (objeto?.external_key) await peticionR2(objeto.external_key, 'DELETE')
  const filas = await sql.query<{ id: string }>(`delete from objects where key = $1 returning id`, [
    key,
  ])
  return filas.length > 0
}
