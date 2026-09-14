import { asProjectId, asRunId } from '@contentos/core'
import type { Db } from '@contentos/db'
import { advanceRun, cancelRejectedStep, resumeApprovedStep } from './runner'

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

/**
 * Reanuda los pasos cuya aprobación ya se decidió pero que nadie retomó.
 *
 * Aprobar y reanudar son dos escrituras distintas: la interfaz marca la
 * aprobación y después llama a `resumeApprovedStep`. Si se cae entre las dos
 * —o si alguien aprueba desde fuera de la interfaz— el paso se queda esperando
 * un permiso que YA tiene, y ahí se queda para siempre.
 *
 * Es el mismo motivo por el que existe el resto de este fichero: en un sistema
 * que trabaja sin nadie mirando, todo lo que puede quedarse a medias necesita
 * a alguien que pase después a recogerlo. Un permiso concedido que no llega a
 * ejecutarse es de los fallos más difíciles de notar, porque desde fuera
 * parece que el sistema está esperándote a ti.
 */
export async function resumeDecidedApprovals(db: Db, limite = 50): Promise<number> {
  const pendientes = await db.withSystem((sql) =>
    sql.query<{ id: string; project_id: string }>(
      `select a.id, a.project_id
         from approvals a
         join run_steps s on s.id = a.step_id
        where a.status = 'approved' and s.status = 'awaiting_approval'
        order by a.decided_at
        limit $1`,
      [limite],
    ),
  )

  let reanudados = 0
  for (const fila of pendientes) {
    if (await resumeApprovedStep(db, asProjectId(fila.project_id), fila.id)) reanudados++
  }
  return reanudados
}

/**
 * Cierra los pasos cuya aprobación se rechazó y que nadie cerró.
 *
 * El gemelo del de arriba, por el mismo motivo y con el mismo agujero: rechazar
 * y cerrar el paso son dos escrituras. La diferencia es que este caso pasaba
 * SIEMPRE, no solo al caerse en medio — el rechazo no cerraba nada, ni siquiera
 * en el camino feliz.
 *
 * Sigue haciendo falta aunque la interfaz ya lo haga en el mismo gesto: se
 * puede rechazar desde fuera de la interfaz, y una caída entre las dos
 * escrituras dejaría el paso esperando un permiso que ya se denegó.
 */
export async function cancelRejectedApprovals(db: Db, limite = 50): Promise<number> {
  const pendientes = await db.withSystem((sql) =>
    sql.query<{ id: string; project_id: string }>(
      `select a.id, a.project_id
         from approvals a
         join run_steps s on s.id = a.step_id
        where a.status = 'rejected' and s.status = 'awaiting_approval'
        order by a.decided_at
        limit $1`,
      [limite],
    ),
  )

  let cerrados = 0
  for (const fila of pendientes) {
    if (await cancelRejectedStep(db, asProjectId(fila.project_id), fila.id)) cerrados++
  }
  return cerrados
}
