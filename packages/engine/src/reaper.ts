import { asProjectId, asRunId } from '@contentos/core'
import type { Db } from '@contentos/db'
import { advanceRun } from './runner.js'

/**
 * Recupera pasos cuyo lease venció: el worker murió a mitad de ejecución.
 *
 * Es lo que hace que un despliegue en caliente, un timeout de función o un
 * corte de red no pierdan trabajo. Se devuelven a `ready` para que el mecanismo
 * normal de reintento los recoja.
 */
export async function reapExpiredSteps(db: Db): Promise<number> {
  const rows = await db.withSystem((sql) =>
    sql.query<{ id: string }>(
      `update run_steps
          set status = 'ready', lease_until = null, locked_by = null
        where status = 'running' and lease_until < now()
       returning id`,
    ),
  )
  return rows.length
}

/**
 * Caduca aprobaciones pendientes. Una autorización de hace tres semanas ya no
 * representa la intención de hoy, así que no puede ejecutarse sin volver a
 * preguntar.
 */
export async function expireApprovals(db: Db): Promise<number> {
  const expired = await db.withSystem((sql) =>
    sql.query<{ id: string; project_id: string; run_id: string | null; step_id: string | null }>(
      `update approvals
          set status = 'expired', decided_at = now(), decided_by = 'system:expiry'
        where status = 'pending' and expires_at is not null and expires_at < now()
       returning id, project_id, run_id, step_id`,
    ),
  )

  for (const a of expired) {
    const projectId = asProjectId(a.project_id)
    if (a.step_id) {
      await db.withProject(projectId, (sql) =>
        sql.query(
          `update run_steps set status = 'cancelled', finished_at = now()
            where id = $1 and status = 'awaiting_approval'`,
          [a.step_id],
        ),
      )
    }
    if (a.run_id) await advanceRun(db, projectId, asRunId(a.run_id))
  }
  return expired.length
}

/**
 * Materializa las cancelaciones pedidas.
 *
 * Sin esta fase, cancelar un run cuyos pasos están todos encolados pero
 * ninguno en ejecución no haría nada visible hasta que alguien reclamara el
 * trabajo — y si el presupuesto estaba agotado, eso podría no ocurrir nunca.
 */
export async function processCancellations(db: Db, limit = 50): Promise<number> {
  const pendientes = await db.withSystem((sql) =>
    sql.query<{ id: string; project_id: string }>(
      `select id, project_id from runs
        where cancel_requested and status not in ('cancelled', 'succeeded', 'failed')
        limit $1`,
      [limit],
    ),
  )
  for (const r of pendientes) {
    await advanceRun(db, asProjectId(r.project_id), asRunId(r.id))
  }
  return pendientes.length
}

/**
 * Red de seguridad: ejecuciones abiertas que no tienen ningún paso en marcha ni
 * listo. No debería ocurrir — `advanceRun` se llama tras cada paso — pero si el
 * proceso muere justo entre persistir un paso y avanzar el grafo, el run se
 * quedaría colgado para siempre. Esto lo desatasca solo.
 */
export async function repairStalledRuns(db: Db, limit = 50): Promise<number> {
  const stalled = await db.withSystem((sql) =>
    sql.query<{ id: string; project_id: string }>(
      `select r.id, r.project_id
         from runs r
        where r.status in ('pending', 'running')
          and not exists (
            select 1 from run_steps s
             where s.run_id = r.id and s.status in ('ready', 'running', 'awaiting_approval')
          )
        limit $1`,
      [limit],
    ),
  )
  for (const r of stalled) {
    await advanceRun(db, asProjectId(r.project_id), asRunId(r.id))
  }
  return stalled.length
}
