import { PGlite } from '@electric-sql/pglite'
import { vector } from '@electric-sql/pglite-pgvector'
import type { ProjectId } from '@contentos/core'
import { applyScope, wrapSql, type Db, type Sql } from './client.js'

/**
 * PostgreSQL 18 compilado a WASM, dentro del propio proceso Node.
 *
 * Se usa en dos sitios y por el mismo motivo — no necesita servidor:
 *
 *   · pruebas: es el MISMO Postgres, así que RLS, FORCE, SET LOCAL y
 *     SKIP LOCKED se comportan igual que en producción. Un doble no serviría:
 *     el aislamiento se verifica en el motor, no en una imitación.
 *
 *   · desarrollo local: sin Docker, sin cuenta en la nube y sin coste. Se puede
 *     levantar ContentOS entero con `npm run dev` y nada más.
 */
export class PgliteDb implements Db {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly pg: PGlite) {}

  /** `dataDir` persiste en disco; sin él, la base vive en memoria. */
  static async create(dataDir?: string): Promise<PgliteDb> {
    const pg = dataDir
      ? new PGlite(dataDir, { extensions: { vector } })
      : new PGlite({ extensions: { vector } })
    await pg.waitReady
    return new PgliteDb(pg)
  }

  /**
   * PGlite tiene una sola conexión: las transacciones se serializan.
   *
   * Consecuencia importante: nunca se puede anidar `withProject` dentro de
   * `withSystem`. El motor está escrito para no hacerlo — sus fases son
   * transacciones sucesivas, no anidadas.
   */
  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.queue.then(fn, fn)
    this.queue = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }

  private async inTransaction<T>(fn: (sql: Sql) => Promise<T>, scoped?: ProjectId): Promise<T> {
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
