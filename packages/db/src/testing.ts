import { asProjectId, type ProjectId } from '@contentos/core'
import type { Db } from './client.js'
import { migrate } from './migrate.js'
import { PgliteDb } from './pglite.js'

export { PgliteDb }

export interface TestHarness {
  db: Db
  /** Crea un proyecto y devuelve su id ya tipado. */
  createProject(slug: string, name?: string): Promise<ProjectId>
  close(): Promise<void>
}

/** Base de datos limpia y migrada, en memoria. Sin Docker y sin coste. */
export async function createTestDb(): Promise<TestHarness> {
  const db = await PgliteDb.create()
  const result = await migrate(db)
  if (result.applied.length === 0) {
    throw new Error('No se aplicó ninguna migración: revisa la ruta de migrations/')
  }

  return {
    db,
    async createProject(slug, name = slug) {
      const row = await db.withSystem((sql) =>
        sql.one<{ id: string }>('insert into projects (slug, name) values ($1, $2) returning id', [
          slug,
          name,
        ]),
      )
      return asProjectId(row.id)
    },
    close: () => db.close(),
  }
}
