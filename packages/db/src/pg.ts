import type { ProjectId } from '@contentos/core'
import pg from 'pg'
import { applyScope, wrapSql, type Db, type Sql } from './client.js'

/**
 * Cliente para Postgres real (local o Supabase).
 *
 * El pooler DEBE ir en modo transacción. Dos motivos independientes que apuntan
 * a lo mismo: el modo sesión ya tiró producción una vez por techo de clientes,
 * y `SET LOCAL` solo aísla si la conexión se recicla por transacción.
 */
export class PgDb implements Db {
  constructor(private readonly pool: pg.Pool) {}

  static fromUrl(connectionString: string, max = 5): PgDb {
    return new PgDb(
      new pg.Pool({
        connectionString,
        max,
        // Un agente autónomo no puede quedarse colgado esperando conexión.
        connectionTimeoutMillis: 10_000,
        idleTimeoutMillis: 30_000,
      }),
    )
  }

  private async inTransaction<T>(
    fn: (sql: Sql) => Promise<T>,
    prologue?: (c: pg.PoolClient) => Promise<void>,
  ): Promise<T> {
    const client = await this.pool.connect()
    try {
      await client.query('begin')
      if (prologue) await prologue(client)
      const result = await fn(wrapSql(client))
      await client.query('commit')
      return result
    } catch (err) {
      await client.query('rollback').catch(() => undefined)
      throw err
    } finally {
      client.release()
    }
  }

  withProject<T>(projectId: ProjectId, fn: (sql: Sql) => Promise<T>): Promise<T> {
    return this.inTransaction(fn, (c) => applyScope(c, projectId))
  }

  withSystem<T>(fn: (sql: Sql) => Promise<T>): Promise<T> {
    return this.inTransaction(fn)
  }

  async close(): Promise<void> {
    await this.pool.end()
  }
}
