import type { Db } from './client'
import { PgDb } from './pg'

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
  const dataDir = config.dataDir ?? process.env['PGLITE_DIR'] ?? (await defaultDataDir())
  // PGlite no crea el directorio padre por su cuenta.
  const { mkdir } = await import('node:fs/promises')
  await mkdir(dataDir, { recursive: true })
  const { PgliteDb } = await import('./pglite')
  return PgliteDb.create(dataDir)
}

/**
 * Directorio de datos anclado a la raíz del monorepo, NO al directorio de
 * trabajo.
 *
 * Una ruta relativa daba bases distintas según quién arrancara: la CLI de
 * migraciones corre desde la raíz y el servidor web desde `apps/web`, así que
 * cada uno abría su propia base y la aplicación veía un esquema vacío.
 *
 * La raíz se busca subiendo hasta el `package.json` que declara `workspaces`.
 * No se usa `import.meta.url` a propósito: una vez empaquetado apunta al chunk
 * dentro de `.next`, no al fichero fuente, y el cálculo saldría mal justo en
 * el entorno donde importa.
 */
async function defaultDataDir(): Promise<string> {
  const { dirname, resolve, parse } = await import('node:path')
  const { readFile } = await import('node:fs/promises')

  let dir = process.cwd()
  const { root: fsRoot } = parse(dir)
  while (true) {
    try {
      const pkg = JSON.parse(await readFile(resolve(dir, 'package.json'), 'utf8')) as {
        workspaces?: unknown
        name?: string
      }
      if (pkg.workspaces || pkg.name === 'contentos') break
    } catch {
      // sin package.json aquí: seguimos subiendo
    }
    if (dir === fsRoot) {
      dir = process.cwd() // no se encontró raíz: se usa el cwd tal cual
      break
    }
    dir = dirname(dir)
  }
  return resolve(dir, '.data', 'contentos')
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
