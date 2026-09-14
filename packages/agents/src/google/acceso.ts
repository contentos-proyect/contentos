import { ContentOsError, type ProjectId } from '@contentos/core'
import type { ScopedDb } from '@contentos/engine'
import { caducada, guardarAcceso, leerCredencial } from '../credenciales'

/**
 * Un token de Google vivo, desde cualquier paso.
 *
 * Drive y YouTube son **la misma conexión**: el mismo proyecto de Google Cloud,
 * el mismo consentimiento y el mismo `refresh_token` guardado con proveedor
 * `google`. Por eso la renovación vive aquí y no dentro de ninguno de los dos.
 *
 * Cuando solo existía Drive esto estaba en `drive/acceso.ts` con un comentario
 * que decía por qué no podía estar repartido. Al aparecer YouTube ese comentario
 * dejó de ser una precaución y pasó a ser el motivo de mover el fichero: dos
 * copias de la renovación significan arreglar una y que la otra siga caducando.
 */

export const PROVEEDOR_GOOGLE = 'google'

const TOKEN_URL = 'https://oauth2.googleapis.com/token'

export interface TokenRenovado {
  accessToken: string
  expiresInS: number | null
}

/**
 * Cambia el permiso de larga duración por un acceso nuevo.
 *
 * Es lo que permite que el sistema trabaje de noche: el acceso de Google dura
 * una hora, así que sin esto cualquier ciclo automático moriría en cuanto
 * pasara la primera.
 */
export async function renovarAcceso(
  refreshToken: string,
  clientId: string,
  clientSecret: string,
  signal?: AbortSignal,
): Promise<TokenRenovado> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
    ...(signal ? { signal } : {}),
  })
  const cuerpo = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok || typeof cuerpo['access_token'] !== 'string') {
    const descripcion =
      typeof cuerpo['error_description'] === 'string' ? cuerpo['error_description'] : ''
    throw new ContentOsError(
      `No se pudo renovar el acceso a Google (${res.status}). ${descripcion} ` +
        'Desconecta y vuelve a conectar la cuenta.',
      { class: 'needs_auth', provider: PROVEEDOR_GOOGLE, status: res.status },
    )
  }
  return {
    accessToken: cuerpo['access_token'],
    expiresInS: typeof cuerpo['expires_in'] === 'number' ? cuerpo['expires_in'] : null,
  }
}

/**
 * Devuelve un token utilizable, renovándolo si hace falta.
 *
 * La renovación se GUARDA además de usarse. Podría no guardarse —funcionaría
 * igual durante esta ejecución— pero entonces cada paso renovaría otra vez, y
 * Google tiene un techo de tokens vivos por cuenta y cliente: a base de renovar
 * sin guardar se invalidan los anteriores y se rompe lo que estuviera a mitad.
 */
export async function accesoGoogle(
  db: ScopedDb,
  projectId: ProjectId,
  env: Record<string, string | undefined> = process.env,
  signal?: AbortSignal,
): Promise<string> {
  const cred = await leerCredencial(db, projectId, PROVEEDOR_GOOGLE)
  if (!cred) {
    throw new ContentOsError(
      'No hay ninguna cuenta de Google conectada en este proyecto. Conéctala en «Conexiones».',
      { class: 'needs_auth', provider: PROVEEDOR_GOOGLE },
    )
  }

  if (!caducada(cred)) return cred.accessToken

  if (!cred.refreshToken) {
    throw new ContentOsError(
      'El acceso a Google caducó y no hay permiso de larga duración para renovarlo. Desconecta y vuelve a conectar la cuenta.',
      { class: 'needs_auth', provider: PROVEEDOR_GOOGLE },
    )
  }
  const clientId = env['GOOGLE_CLIENT_ID']
  const clientSecret = env['GOOGLE_CLIENT_SECRET']
  if (!clientId || !clientSecret) {
    throw new ContentOsError(
      'Faltan GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET. Sin ellas no se puede renovar el acceso a Google.',
      { class: 'needs_auth', provider: PROVEEDOR_GOOGLE },
    )
  }

  const nuevo = await renovarAcceso(cred.refreshToken, clientId, clientSecret, signal)
  await guardarAcceso(
    db,
    projectId,
    PROVEEDOR_GOOGLE,
    'default',
    // El permiso de larga duración se conserva: Google no lo devuelve en cada
    // renovación, y escribir aquí un `null` dejaría la cuenta sin poder
    // renovarse nunca más sin volver a pasar por el navegador.
    { accessToken: nuevo.accessToken, refreshToken: cred.refreshToken },
    nuevo.expiresInS,
  )
  return nuevo.accessToken
}
