import type { Db } from './client.js'
import { PgDb } from './pg.js'

/**
 * Elige el motor según el entorno.
 *
 * Sin `DATABASE_URL` cae en PGlite sobre disco: ContentOS arranca entero en un
 * portátil sin Docker, sin cuenta en la nube y sin gastar un céntimo. Con
 * `DATABASE_URL` usa Postgres real (Supabase o local).
 *
 * El esquema es idéntico en ambos casos — misma migración, mismas políticas —
 * así que lo que funciona en local funciona desplegado.
 */
export interface DbConfig {
  databaseUrl?: string | undefined
  /** Directorio de datos para el modo local. */
  dataDir?: string
  poolMax?: number
}

let cached: Promise<Db> | null = null

export async function createDb(config: DbConfig = {}): Promise<Db> {
  const url = config.databaseUrl ?? process.env['DATABASE_URL']
  if (url) return PgDb.fromUrl(url, config.poolMax ?? 5)

  // Import dinámico: PGlite no debe acabar en el bundle de producción cuando
  // hay una base de datos real configurada.
  const dataDir = config.dataDir ?? process.env['PGLITE_DIR'] ?? './.data/contentos'
  // PGlite no crea el directorio padre por su cuenta.
  const { mkdir } = await import('node:fs/promises')
  await mkdir(dataDir, { recursive: true })
  const { PgliteDb } = await import('./pglite.js')
  return PgliteDb.create(dataDir)
}

/**
 * Instancia compartida del proceso.
 *
 * En desarrollo, Next.js recarga módulos en caliente y crearía una PGlite nueva
 * por recarga — que fallaría al tomar el fichero de datos ya abierto. Guardarla
 * en `globalThis` la hace sobrevivir a la recarga.
 */
export function getDb(config: DbConfig = {}): Promise<Db> {
  const g = globalThis as { __contentosDb?: Promise<Db> }
  if (!g.__contentosDb) g.__contentosDb = createDb(config)
  cached = g.__contentosDb
  return cached
}

export async function closeDb(): Promise<void> {
  const g = globalThis as { __contentosDb?: Promise<Db> }
  if (g.__contentosDb) {
    const db = await g.__contentosDb
    await db.close()
    delete g.__contentosDb
    cached = null
  }
}
