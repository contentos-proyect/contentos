import type { ProjectId } from '@contentos/core'
import { IsolationError } from '@contentos/core'

export type Row = Record<string, unknown>

export interface Sql {
  query<T = Row>(text: string, params?: readonly unknown[]): Promise<T[]>
  one<T = Row>(text: string, params?: readonly unknown[]): Promise<T>
  maybeOne<T = Row>(text: string, params?: readonly unknown[]): Promise<T | null>
  exec(text: string): Promise<void>
}

/**
 * Toda consulta de dominio pasa por `withProject`. No hay forma de obtener un
 * `Sql` sin haber establecido antes el scope, y por eso no hace falta recordar
 * poner `where project_id = ...` en cada consulta: lo impone la base de datos.
 */
export interface Db {
  withProject<T>(projectId: ProjectId, fn: (sql: Sql) => Promise<T>): Promise<T>
  /** Sin scope y sin rol restringido. Solo para el motor y las migraciones. */
  withSystem<T>(fn: (sql: Sql) => Promise<T>): Promise<T>
  close(): Promise<void>
}

/**
 * `query` va por protocolo extendido (parametrizado, una sola sentencia).
 * `exec` va por protocolo simple y admite varias sentencias — es lo que
 * necesitan las migraciones. PGlite las separa explícitamente; node-postgres
 * usa el protocolo simple cuando no se pasan parámetros.
 */
interface RawClient {
  query(text: string, params?: readonly unknown[]): Promise<{ rows: unknown[] }>
  exec?(text: string): Promise<void>
}

export function wrapSql(client: RawClient): Sql {
  const query = async <T>(text: string, params: readonly unknown[] = []): Promise<T[]> => {
    const res = await client.query(text, params)
    return res.rows as T[]
  }
  return {
    query,
    async one<T>(text: string, params?: readonly unknown[]): Promise<T> {
      const rows = await query<T>(text, params)
      if (rows.length !== 1) {
        throw new Error(`Se esperaba exactamente 1 fila, llegaron ${rows.length}`)
      }
      return rows[0] as T
    },
    async maybeOne<T>(text: string, params?: readonly unknown[]): Promise<T | null> {
      const rows = await query<T>(text, params)
      if (rows.length > 1) throw new Error(`Se esperaba 0 o 1 fila, llegaron ${rows.length}`)
      return (rows[0] as T) ?? null
    },
    async exec(text: string): Promise<void> {
      if (client.exec) await client.exec(text)
      else await client.query(text)
    },
  }
}

/**
 * Prólogo de toda transacción con scope.
 *
 * `SET LOCAL ROLE` en vez de conectar como app_worker: funciona igual y no
 * obliga a gestionar un segundo usuario de conexión en Supabase.
 *
 * `set_config(..., true)` en vez de `SET LOCAL app.project_id = '...'` porque
 * SET no admite parámetros y concatenar el id sería una inyección esperando a
 * ocurrir. El tercer argumento `true` es lo que lo hace local a la transacción.
 */
export async function applyScope(client: RawClient, projectId: ProjectId): Promise<void> {
  await client.query('set local role app_worker')
  await client.query('select set_config($1, $2, true)', ['app.project_id', projectId])
}

export function assertScoped(projectId: string | null | undefined): asserts projectId is string {
  if (!projectId) {
    throw new IsolationError('Operación de dominio sin scope de proyecto establecido')
  }
}
