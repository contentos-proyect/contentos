import { PGlite } from '@electric-sql/pglite'
import { vector } from '@electric-sql/pglite-pgvector'
import { asProjectId, type ProjectId } from '@contentos/core'
import { applyScope, wrapSql, type Db, type Sql } from './client.js'
import { migrate } from './migrate.js'

/**
 * Base de datos en memoria para pruebas: PostgreSQL de verdad compilado a WASM.
 *
 * Sin Docker, sin servidor, sin coste. Y lo importante: es el MISMO Postgres,
 * así que RLS, políticas, SET LOCAL y SKIP LOCKED se comportan igual que en
 * producción. Un doble de prueba no serviría — el aislamiento se verifica en
 * el motor, no en una imitación.
 */
export class PgliteDb implements Db {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly pg: PGlite) {}

  static async create(): Promise<PgliteDb> {
    const pg = new PGlite({ extensions: { vector } })
    await pg.waitReady
    return new PgliteDb(pg)
  }

  /** PGlite tiene una sola conexión: las transacciones deben serializarse. */
  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.queue.then(fn, fn)
    this.queue = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }

  private async inTransaction<T>(
    fn: (sql: Sql) => Promise<T>,
    scoped?: ProjectId,
  ): Promise<T> {
    const client = {
      query: (text: string, params?: readonly unknown[]) =>
        this.pg.query(text, params ? [...params] : undefined) as Promise<{ rows: unknown[] }>,
      exec: async (text: string) => {
        await this.pg.exec(text)
      },
    }
    await client.query('begin')
    try {
      if (scoped) await applyScope(client, scoped)
      const result = await fn(wrapSql(client))
      await client.query('commit')
      return result
    } catch (err) {
      await client.query('rollback').catch(() => undefined)
      throw err
    }
  }

  withProject<T>(projectId: ProjectId, fn: (sql: Sql) => Promise<T>): Promise<T> {
    return this.serialize(() => this.inTransaction(fn, projectId))
  }

  withSystem<T>(fn: (sql: Sql) => Promise<T>): Promise<T> {
    return this.serialize(() => this.inTransaction(fn))
  }

  async close(): Promise<void> {
    await this.pg.close()
  }
}

export interface TestHarness {
  db: Db
  /** Crea un proyecto y devuelve su id ya tipado. */
  createProject(slug: string, name?: string): Promise<ProjectId>
  close(): Promise<void>
}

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
        sql.one<{ id: string }>(
          'insert into projects (slug, name) values ($1, $2) returning id',
          [slug, name],
        ),
      )
      return asProjectId(row.id)
    },
    close: () => db.close(),
  }
}
