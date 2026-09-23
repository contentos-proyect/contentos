import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * URLs firmadas para que una plataforma descargue un archivo de la biblioteca.
 *
 * Instagram no acepta que se le suba una imagen: pide una URL pública y la
 * descarga él. Los archivos de ContentOS viven en `objects`, detrás del inicio
 * de sesión, así que hace falta una puerta que abra UN archivo, durante un rato,
 * a quien traiga la firma. Ni un listado, ni un comodín, ni una URL que sirva
 * para siempre si se filtra en un registro.
 *
 * La firma cubre proyecto, clave y caducidad. Cambiar cualquiera de las tres
 * —pedir otro archivo con la misma firma, alargar el plazo— la invalida.
 *
 * La clave de firma se DERIVA de la clave maestra en vez de usarla tal cual:
 * si alguna vez se filtrara una URL y alguien intentara atacar la firma, lo que
 * tendría delante es una clave que solo firma URLs, no la que descifra los
 * tokens de las cuentas.
 */

function claveDeFirma(kek: Buffer): Buffer {
  return createHmac('sha256', kek).update('contentos:firma-de-medios:v1').digest()
}

function firma(kek: Buffer, projectId: string, key: string, expira: number): string {
  return createHmac('sha256', claveDeFirma(kek))
    .update(`${projectId}\n${key}\n${expira}`)
    .digest('base64url')
}

export interface MedioFirmado {
  projectId: string
  key: string
  /** Segundos desde epoch. */
  expira: number
  firma: string
}

/** La ruta relativa firmada: `/api/media/<proyecto>/<clave>?e=…&s=…`. */
export function rutaDeMedio(
  kek: Buffer,
  projectId: string,
  key: string,
  ttlS = 3600,
  ahoraMs = Date.now(),
): string {
  const expira = Math.floor(ahoraMs / 1000) + Math.max(60, Math.round(ttlS))
  const s = firma(kek, projectId, key, expira)
  const clave = key.split('/').map(encodeURIComponent).join('/')
  return `/api/media/${encodeURIComponent(projectId)}/${clave}?e=${expira}&s=${s}`
}

/** La misma ruta con el dominio delante, que es lo que necesita la plataforma. */
export function urlDeMedio(
  base: string,
  kek: Buffer,
  projectId: string,
  key: string,
  ttlS = 3600,
  ahoraMs = Date.now(),
): string {
  return `${base.replace(/\/+$/, '')}${rutaDeMedio(kek, projectId, key, ttlS, ahoraMs)}`
}

/**
 * `true` solo si la firma corresponde a ese proyecto, esa clave y ese plazo, y
 * el plazo no ha pasado. Comparación en tiempo constante.
 */
export function medioValido(kek: Buffer, m: MedioFirmado, ahoraMs = Date.now()): boolean {
  if (!Number.isFinite(m.expira) || m.expira * 1000 < ahoraMs) return false
  const esperada = Buffer.from(firma(kek, m.projectId, m.key, m.expira))
  const recibida = Buffer.from(m.firma)
  return esperada.length === recibida.length && timingSafeEqual(esperada, recibida)
}
