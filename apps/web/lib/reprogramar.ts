import type { Db } from '@contentos/db'
import type { ProjectId } from '@contentos/core'

/** Mueve la pieza y despierta su trabajo diferido, sin conceder permisos nuevos. */
export async function reprogramarPublicacion(
  db: Db,
  project: ProjectId,
  id: string,
  fecha: Date | null,
) {
  return db.withProject(project, async (sql) => {
    const p = await sql.maybeOne<{ run_id: string | null }>(
      `update publications set scheduled_for=$2 where id=$1
       and state in ('planned','approved','awaiting_approval') returning run_id`,
      [id, fecha],
    )
    if (!p) return false
    if (p.run_id)
      await sql.query(
        `update jobs set run_after=least(run_after,coalesce($2::timestamptz,now()))
       where state='ready' and payload->>'runId'=$1 and payload->>'stepKey' in
       (select step_key from run_steps where run_id=$1::uuid and uses='publish.send' and status='ready')`,
        [p.run_id, fecha],
      )
    await sql.query(
      `insert into events(project_id,kind,actor,summary,data)
      values($1,'publish.rescheduled','user:alberto','Fecha de publicación actualizada',$2)`,
      [project, JSON.stringify({ publicationId: id, scheduledFor: fecha?.toISOString() ?? null })],
    )
    return true
  })
}
