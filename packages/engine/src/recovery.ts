import type { Db } from '@contentos/db'
import { asProjectId, asRunId, type ProjectId } from '@contentos/core'
import { advanceRun } from './runner'

// Solo operaciones que guardan por identidad y pueden repetirse sin envío externo.
export const RECUPERABLES = ['content.social', 'research.enrich', 'video.render']

/** Reanudación manual del encargo, nunca de una publicación. Conserva los pasos correctos. */
export async function retryStudioRun(
  db: Db,
  projectId: ProjectId,
  runId: string,
): Promise<boolean> {
  const ok = await db.withProject(projectId, async (sql) => {
    const run = await sql.maybeOne(
      `select r.id from runs r join projects p on p.id=r.project_id
       where r.id=$1 and r.workflow_key='video.studio' and r.status='failed'
       and not r.cancel_requested and p.status='active' for update of r`,
      [runId],
    )
    if (!run) return false
    const steps = await sql.query<{ uses: string; status: string }>(
      'select uses,status from run_steps where run_id=$1',
      [runId],
    )
    const seguros = [
      'studio.script',
      'library.stock',
      'content.social',
      'video.plan_script',
      'video.render',
      'studio.verify',
    ]
    if (steps.some((s) => !seguros.includes(s.uses) || s.status === 'running')) return false
    const jobs = await sql.query<{ id: string; step_key: string; recovery_count: number }>(
      `select j.id,s.step_key,j.recovery_count from jobs j join run_steps s
       on s.run_id::text=j.payload->>'runId' and s.step_key=j.payload->>'stepKey'
       where s.run_id=$1 and s.status='failed' and j.state='dead'`,
      [runId],
    )
    if (!jobs.length || jobs.some((j) => j.recovery_count >= 3)) return false
    for (const j of jobs) {
      await sql.query(
        `update jobs set state='ready',attempts=0,run_after=now(),finished_at=null,last_error=null,recovered_at=now(),recovery_count=recovery_count+1 where id=$1`,
        [j.id],
      )
      await sql.query(
        `update run_steps set status='ready',attempt=0,error=null,finished_at=null,lease_until=null,locked_by=null where run_id=$1 and step_key=$2`,
        [runId, j.step_key],
      )
      await sql.query(
        'update dead_letters set resolved_at=now() where job_id=$1 and resolved_at is null',
        [j.id],
      )
    }
    await sql.query(
      `update run_steps set status='pending',finished_at=null where run_id=$1 and status='skipped'`,
      [runId],
    )
    await sql.query(`update runs set status='running',error=null,finished_at=null where id=$1`, [
      runId,
    ])
    await sql.query(
      `insert into events(project_id,kind,severity,actor,summary,data) values($1,'studio.retry','info','user:studio','Reintento manual de los pasos fallidos del vídeo',$2)`,
      [projectId, JSON.stringify({ runId })],
    )
    return true
  })
  if (ok) await advanceRun(db, projectId, asRunId(runId))
  return ok
}

export async function recoverDeadJobs(db: Db, limit = 3): Promise<number> {
  const candidatos = await db.withSystem((sql) =>
    sql.query<{ id: string; project_id: string; run_id: string }>(
      `select j.id, j.project_id, r.id as run_id from jobs j
     join run_steps s on s.run_id::text = j.payload->>'runId' and s.step_key = j.payload->>'stepKey'
     join runs r on r.id = s.run_id join projects p on p.id = r.project_id
     where j.state = 'dead' and s.status = 'failed' and r.status = 'failed'
       and p.status = 'active' and not r.cancel_requested
       and s.uses = any($1::text[]) and j.recovery_count < 2
       and j.last_error->>'class' in ('retryable','rate_limited')
       and j.created_at > now() - interval '48 hours'
       and coalesce(j.recovered_at,j.finished_at) < now() - interval '1 hour'
       and r.workflow_key not in ('publish.cycle','comments.reply')
       and not exists(select 1 from run_steps x where x.run_id=r.id and x.uses in ('publish.send','comments.reply'))
       and not exists(select 1 from run_steps x where x.run_id = r.id and x.status = 'running')
       and not exists(select 1 from runs newer where newer.project_id = r.project_id
         and newer.workflow_key = r.workflow_key and newer.created_at > r.created_at)
     order by j.created_at desc limit $2`,
      [RECUPERABLES, limit],
    ),
  )
  let n = 0
  for (const c of candidatos) {
    const recuperado = await db.withProject(asProjectId(c.project_id), async (sql) => {
      const run = await sql.maybeOne(
        `select id from runs where id=$1 and status='failed' and not cancel_requested for update`,
        [c.run_id],
      )
      if (!run) return false
      const job = await sql.maybeOne(
        `update jobs set state = 'ready', attempts = 0,
        run_after = now(), finished_at = null, recovered_at = now(), recovery_count = recovery_count + 1
        where id = $1 and state = 'dead' and recovery_count < 2 returning id`,
        [c.id],
      )
      if (!job) return false
      await sql.query(
        `update run_steps set status = 'ready', attempt = 0, error = null, finished_at = null
        where run_id = $1 and step_key = (select payload->>'stepKey' from jobs where id = $2)`,
        [c.run_id, c.id],
      )
      await sql.query(
        `update run_steps set status = 'pending', finished_at = null where run_id = $1 and status = 'skipped'`,
        [c.run_id],
      )
      await sql.query(
        `update runs set status = 'running', error = null, finished_at = null where id = $1 and status = 'failed'`,
        [c.run_id],
      )
      await sql.query(
        `update dead_letters set resolved_at = now() where job_id = $1 and resolved_at is null`,
        [c.id],
      )
      await sql.query(
        `insert into events(project_id,kind,severity,actor,summary,data)
        values($1,'system.recovered','warn','system:recovery','Reintento limitado de un paso seguro',$2)`,
        [c.project_id, JSON.stringify({ jobId: c.id, runId: c.run_id })],
      )
      return true
    })
    if (recuperado) {
      await advanceRun(db, asProjectId(c.project_id), asRunId(c.run_id))
      n++
    }
  }
  return n
}
