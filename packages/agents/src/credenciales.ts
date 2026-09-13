import { cifrar, descifrar, leerKek, SinClaveMaestra, type ProjectId } from '@contentos/core'
import type { ScopedDb } from '@contentos/engine'

/**
 * Leer —y renovar— la credencial de una cuenta conectada, desde un paso.
 *
 * Existía ya un lector de credenciales en la aplicación web, y esto no lo
 * duplica por gusto. Aquel vive detrás de `import 'server-only'` y abre su
 * propia conexión; un paso del motor no puede usar ninguna de las dos cosas:
 * corre en el worker del carril pesado, que muchas veces no es un servidor web,
 * y tiene que trabajar sobre la transacción acotada que le da el motor.
 *
 * Lo que sí es exactamente el mismo código es lo que importa que lo sea: el
 * cifrado. `cifrar`/`descifrar` viven en `@contentos/core` y atan cada secreto a
 * su (proyecto, proveedor, etiqueta) por AAD, así que las dos rutas escriben y
 * leen filas compatibles y ninguna puede usar el token de otro proyecto aunque
 * alguien copie la fila (ADR-0008).
 *
 * El formato del secreto en claro —`{accessToken, refreshToken}`— es contrato
 * entre los dos módulos. Si cambia en uno, la conexión deja de leerse en el
 * otro, y por eso está escrito aquí y allí con las mismas palabras.
 */

export interface Credencial {
  accessToken: string
  refreshToken: string | null
  /** Cuándo caduca el acceso, si la plataforma lo dijo. */
  expiresAt: Date | null
  scopes: string[]
}

interface Secreto {
  accessToken: string
  refreshToken: string | null
}

/**
 * Margen antes de dar por caducado un token.
 *
 * Un token que caduca dentro de treinta segundos está caducado para cualquier
 * cosa que dure más de treinta segundos, y subir un vídeo dura minutos. Renovar
 * de más cuesta una petición; renovar de menos cuesta el trabajo entero a
 * mitad de camino.
 */
const MARGEN_MS = 120_000

export async function leerCredencial(
  db: ScopedDb,
  projectId: ProjectId,
  provider: string,
  label = 'default',
): Promise<Credencial | null> {
  const kek = leerKek()
  if (!kek) throw new SinClaveMaestra()

  const fila = await db.run((sql) =>
    sql.maybeOne<{
      ciphertext: Buffer
      nonce: Buffer
      scopes: string[] | null
      expires_at: string | null
    }>(
      `select ciphertext, nonce, scopes, expires_at from credentials
        where provider = $1 and label = $2`,
      [provider, label],
    ),
  )
  if (!fila) return null

  const claro = descifrar(
    { ciphertext: Buffer.from(fila.ciphertext), nonce: Buffer.from(fila.nonce), keyVersion: 1 },
    { projectId, provider, label },
    kek,
  )
  const { accessToken, refreshToken } = JSON.parse(claro) as Secreto
  return {
    accessToken,
    refreshToken,
    expiresAt: fila.expires_at ? new Date(fila.expires_at) : null,
    scopes: fila.scopes ?? [],
  }
}

/**
 * Guarda el acceso renovado sin tocar nada más.
 *
 * `coalesce` sobre los permisos y no `excluded`: una renovación no vuelve a
 * declarar los scopes, y sobrescribirlos con una lista vacía convertiría una
 * cuenta con permiso para publicar en una cuenta sin permisos aparentes.
 */
export async function guardarAcceso(
  db: ScopedDb,
  projectId: ProjectId,
  provider: string,
  label: string,
  secreto: Secreto,
  expiresInS: number | null,
): Promise<void> {
  const kek = leerKek()
  if (!kek) throw new SinClaveMaestra()

  const { ciphertext, nonce, keyVersion } = cifrar(
    JSON.stringify(secreto),
    { projectId, provider, label },
    kek,
  )
  const expira = expiresInS ? new Date(Date.now() + expiresInS * 1000) : null

  await db.run((sql) =>
    sql.query(
      `update credentials
          set ciphertext = $3, nonce = $4, key_version = $5, expires_at = $6, rotated_at = now()
        where provider = $1 and label = $2`,
      [provider, label, ciphertext, nonce, keyVersion, expira],
    ),
  )
}

/** ¿Hay que renovar antes de usarla? */
export function caducada(c: Credencial, ahora = Date.now()): boolean {
  return c.expiresAt !== null && c.expiresAt.getTime() - MARGEN_MS <= ahora
}
