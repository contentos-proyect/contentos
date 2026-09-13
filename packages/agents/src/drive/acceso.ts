import { ContentOsError, type ProjectId } from '@contentos/core'
import type { ScopedDb } from '@contentos/engine'
import { caducada, guardarAcceso, leerCredencial } from '../credenciales'
import { DriveClient, renovarAcceso } from './cliente'

/**
 * Un cliente de Drive con el acceso vivo, desde cualquier paso.
 *
 * Está aparte del paso de sincronización porque hay DOS sitios que necesitan
 * bajar de Drive y no son el mismo momento:
 *
 *   · el barrido, que descubre lo nuevo y se lo trae;
 *   · `rutaLocal` en multimedia, cuando alguien pide los bytes de un activo
 *     grande que solo tiene `remote_uri` —y eso puede pasar semanas después,
 *     en otra máquina, sin que el barrido esté cerca—.
 *
 * Si cada uno resolviera el token por su cuenta, la renovación estaría escrita
 * dos veces y bastaría con arreglar una para que la otra siguiera caducando.
 */

export const PROVEEDOR = 'google'

/**
 * Devuelve un cliente listo, renovando el acceso si hace falta.
 *
 * La renovación se GUARDA además de usarse. Podría no guardarse —el cliente
 * funcionaría igual durante esta ejecución— pero entonces cada paso renovaría
 * otra vez, y Google tiene un techo de tokens vivos por cuenta y cliente: a
 * base de renovar sin guardar se invalidan los anteriores y se rompe lo que
 * estuviera a mitad.
 */
export async function accesoDrive(
  db: ScopedDb,
  projectId: ProjectId,
  env: Record<string, string | undefined> = process.env,
  signal?: AbortSignal,
): Promise<DriveClient> {
  const cred = await leerCredencial(db, projectId, PROVEEDOR)
  if (!cred) {
    throw new ContentOsError(
      'No hay ninguna cuenta de Google conectada en este proyecto. Conéctala en «Conexiones» aceptando el acceso a Drive.',
      { class: 'needs_auth', provider: 'google-drive' },
    )
  }

  if (!caducada(cred)) return new DriveClient(cred.accessToken)

  if (!cred.refreshToken) {
    throw new ContentOsError(
      'El acceso a Google caducó y no hay permiso de larga duración para renovarlo. Desconecta y vuelve a conectar la cuenta.',
      { class: 'needs_auth', provider: 'google-drive' },
    )
  }
  const clientId = env['GOOGLE_CLIENT_ID']
  const clientSecret = env['GOOGLE_CLIENT_SECRET']
  if (!clientId || !clientSecret) {
    throw new ContentOsError(
      'Faltan GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET. Sin ellas no se puede renovar el acceso a Drive.',
      { class: 'needs_auth', provider: 'google-drive' },
    )
  }

  const nuevo = await renovarAcceso(cred.refreshToken, clientId, clientSecret, signal)
  await guardarAcceso(
    db,
    projectId,
    PROVEEDOR,
    'default',
    // El permiso de larga duración se conserva: Google no lo devuelve en cada
    // renovación, y escribir aquí un `null` dejaría la cuenta sin poder
    // renovarse nunca más sin volver a pasar por el navegador.
    { accessToken: nuevo.accessToken, refreshToken: cred.refreshToken },
    nuevo.expiresInS,
  )
  return new DriveClient(nuevo.accessToken)
}
