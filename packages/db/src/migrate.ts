import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import type { Db } from './client.js'

export interface Migration {
  version: string
  sql: string
  checksum: string
}

const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url))

/**
 * Las migraciones se leen del sistema de ficheros a propósito: solo se ejecutan
 * desde CLI o desde las pruebas, nunca dentro de una petición HTTP. Eso evita
 * tener que empaquetarlas para el runtime serverless.
 */
export async function loadMigrations(dir = MIGRATIONS_DIR): Promise<Migration[]> {
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()
  return Promise.all(
    files.map(async (file) => {
      const sql = await readFile(join(dir, file), 'utf8')
      return {
        version: file.replace(/\.sql$/, ''),
        sql,
        checksum: createHash('sha256').update(sql).digest('hex').slice(0, 16),
      }
    }),
  )
}

export interface MigrateResult {
  applied: string[]
  skipped: string[]
}

export async function migrate(db: Db, dir?: string): Promise<MigrateResult> {
  const migrations = await loadMigrations(dir)
  const applied: string[] = []
  const skipped: string[] = []

  for (const m of migrations) {
    const already = await db.withSystem(async (sql) => {
      // La primera migración crea schema_migrations, así que antes de eso la
      // consulta falla: se trata como "no aplicada" y se sigue.
      try {
        return await sql.maybeOne<{ checksum: string }>(
          'select checksum from schema_migrations where version = $1',
          [m.version],
        )
      } catch {
        return null
      }
    })

    if (already) {
      if (already.checksum !== m.checksum) {
        throw new Error(
          `La migración ${m.version} cambió después de aplicarse ` +
            `(${already.checksum} → ${m.checksum}). Las migraciones son inmutables: ` +
            `crea una nueva en vez de editar esta.`,
        )
      }
      skipped.push(m.version)
      continue
    }

    // Cada migración va en su propia transacción: si falla, no deja media aplicada.
    await db.withSystem(async (sql) => {
      await sql.exec(m.sql)
      await sql.query(
        'insert into schema_migrations (version, checksum) values ($1, $2) on conflict (version) do nothing',
        [m.version, m.checksum],
      )
    })
    applied.push(m.version)
  }

  return { applied, skipped }
}
