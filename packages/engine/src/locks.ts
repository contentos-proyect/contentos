import type { Db } from '@contentos/db'
import type { JsonObject } from '@contentos/core'

/**
 * Toma el cerrojo si está libre o si el anterior titular lo dejó caducar.
 *
 * El `expires_at` es lo que evita que un tick muerto bloquee el sistema para
 * siempre: si el proceso desaparece sin liberar, el siguiente lo recoge en
 * cuanto vence.
 */
export async function acquireLock(
  db: Db,
  key: string,
  holder: string,
  ttlSeconds: number,
): Promise<boolean> {
  const row = await db.withSystem((sql) =>
    sql.maybeOne<{ key: string }>(
      `insert into system_locks (key, holder, expires_at)
       values ($1, $2, now() + make_interval(secs => $3::int))
       on conflict (key) do update
             set holder = excluded.holder,
                 acquired_at = now(),
                 expires_at = excluded.expires_at
           where system_locks.expires_at < now()
       returning key`,
      [key, holder, ttlSeconds],
    ),
  )
  return row !== null
}

export async function releaseLock(db: Db, key: string, holder: string): Promise<void> {
  await db.withSystem((sql) =>
    sql.query(`delete from system_locks where key = $1 and holder = $2`, [key, holder]),
  )
}

export async function heartbeat(db: Db, key: string, detail: JsonObject): Promise<void> {
  await db.withSystem((sql) =>
    sql.query(
      `insert into system_heartbeat (key, at, detail) values ($1, now(), $2)
       on conflict (key) do update set at = now(), detail = excluded.detail`,
      [key, JSON.stringify(detail)],
    ),
  )
}

export async function lastHeartbeat(db: Db, key: string): Promise<Date | null> {
  const row = await db.withSystem((sql) =>
    sql.maybeOne<{ at: Date }>(`select at from system_heartbeat where key = $1`, [key]),
  )
  return row ? new Date(row.at) : null
}
