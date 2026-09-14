import type { ProjectId } from '@contentos/core'
import type { ScopedDb } from '@contentos/engine'
import { accesoGoogle, PROVEEDOR_GOOGLE } from '../google/acceso'
import { DriveClient } from './cliente'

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
 * Lo que resuelve el token ya no vive aquí: lo comparte con YouTube, que es la
 * misma conexión de Google ([google/acceso.ts](../google/acceso.ts)).
 */

export const PROVEEDOR = PROVEEDOR_GOOGLE

export async function accesoDrive(
  db: ScopedDb,
  projectId: ProjectId,
  env: Record<string, string | undefined> = process.env,
  signal?: AbortSignal,
): Promise<DriveClient> {
  return new DriveClient(await accesoGoogle(db, projectId, env, signal))
}
