import 'server-only'
import { asProjectId, type ProjectId } from '@contentos/core'
import { lastHeartbeat, queueStats } from '@contentos/engine'
import { db } from './engine'

export interface ProjectSummary {
  id: ProjectId
  slug: string
  name: string
  status: string
  createdAt: string
  runsOpen: number
  eventsToday: number
  errorsToday: number
  spentCents: number
  limitCents: number
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const database = await db()
  const rows = await database.withSystem((sql) =>
    sql.query<{
      id: string
      slug: string
      name: string
      status: string
      created_at: string
      runs_open: string
      events_today: string
      errors_today: string
      spent_cents: string
      limit_cents: string
    }>(`
      select p.id, p.slug, p.name, p.status, p.created_at,
             (select count(*) from runs r
               where r.project_id = p.id
                 and r.status in ('pending','running','awaiting_approval'))::text as runs_open,
             (select count(*) from events e
               where e.project_id = p.id and e.at > now() - interval '24 hours')::text as events_today,
             (select count(*) from events e
               where e.project_id = p.id and e.severity = 'error'
                 and e.at > now() - interval '24 hours')::text as errors_today,
             coalesce((select sum(c.cost_cents) from cost_ledger c
               where c.project_id = p.id
                 and c.at > date_trunc('month', now())), 0)::text as spent_cents,
             coalesce((select b.limit_cents from budgets b where b.project_id = p.id), 0)::text as limit_cents
        from projects p
       where p.status <> 'archived'
       order by p.created_at asc
    `),
  )
  return rows.map((r) => ({
    id: asProjectId(r.id),
    slug: r.slug,
    name: r.name,
    status: r.status,
    createdAt: r.created_at,
    runsOpen: Number(r.runs_open),
    eventsToday: Number(r.events_today),
    errorsToday: Number(r.errors_today),
    spentCents: Number(r.spent_cents),
    limitCents: Number(r.limit_cents),
  }))
}

export async function findProjectBySlug(slug: string): Promise<ProjectSummary | null> {
  const all = await listProjects()
  return all.find((p) => p.slug === slug) ?? null
}

export interface SystemStatus {
  lastTickAt: Date | null
  secondsSinceTick: number | null
  /** El latido es la señal más importante: si muere, el sistema deja de trabajar en silencio. */
  healthy: boolean
  queue: { ready: number; running: number; dead: number }
  pendingApprovals: number
  usingLocalDb: boolean
}

export async function systemStatus(): Promise<SystemStatus> {
  const database = await db()
  const at = await lastHeartbeat(database, 'tick')
  const queue = await queueStats(database)
  const approvals = await database.withSystem((sql) =>
    sql.one<{ n: string }>(`select count(*)::text as n from approvals where status = 'pending'`),
  )
  const seconds = at ? Math.round((Date.now() - at.getTime()) / 1000) : null
  return {
    lastTickAt: at,
    secondsSinceTick: seconds,
    healthy: seconds !== null && seconds < 600,
    queue,
    pendingApprovals: Number(approvals.n),
    usingLocalDb: !process.env['DATABASE_URL'],
  }
}

export interface TimelineEvent {
  id: string
  at: string
  kind: string
  severity: string
  actor: string
  summary: string
}

export async function projectTimeline(projectId: ProjectId, limit = 50): Promise<TimelineEvent[]> {
  const database = await db()
  return database.withProject(projectId, (sql) =>
    sql.query<TimelineEvent>(
      `select id, at, kind, severity, actor, summary
         from events order by at desc limit $1`,
      [limit],
    ),
  )
}

export interface RunSummary {
  id: string
  workflow_key: string
  status: string
  created_at: string
  finished_at: string | null
  steps_total: string
  steps_done: string
}

export async function projectRuns(projectId: ProjectId, limit = 20): Promise<RunSummary[]> {
  const database = await db()
  return database.withProject(projectId, (sql) =>
    sql.query<RunSummary>(
      `select r.id, r.workflow_key, r.status, r.created_at, r.finished_at,
              (select count(*) from run_steps s where s.run_id = r.id)::text as steps_total,
              (select count(*) from run_steps s where s.run_id = r.id and s.status = 'succeeded')::text as steps_done
         from runs r order by r.created_at desc limit $1`,
      [limit],
    ),
  )
}

export interface ScheduleRow {
  key: string
  workflow_key: string
  interval_s: number
  enabled: boolean
  next_run_at: string
  last_run_at: string | null
}

export async function projectSchedules(projectId: ProjectId): Promise<ScheduleRow[]> {
  const database = await db()
  return database.withProject(projectId, (sql) =>
    sql.query<ScheduleRow>(
      `select key, workflow_key, interval_s, enabled, next_run_at, last_run_at
         from schedules order by key`,
    ),
  )
}

/**
 * "Durante tu ausencia": se calcula agregando `events`, no recorriendo diez
 * tablas. Barato y siempre correcto.
 */
export interface AbsenceDigest {
  since: Date
  total: number
  byKind: { kind: string; n: number }[]
  errors: number
}

export async function absenceDigest(projectId: ProjectId, hours = 24): Promise<AbsenceDigest> {
  const database = await db()
  const since = new Date(Date.now() - hours * 3600_000)
  const rows = await database.withProject(projectId, (sql) =>
    sql.query<{ kind: string; n: string }>(
      `select kind, count(*)::text as n from events
        where at > $1 group by kind order by count(*) desc limit 12`,
      [since],
    ),
  )
  const errs = await database.withProject(projectId, (sql) =>
    sql.one<{ n: string }>(
      `select count(*)::text as n from events where at > $1 and severity = 'error'`,
      [since],
    ),
  )
  const byKind = rows.map((r) => ({ kind: r.kind, n: Number(r.n) }))
  return {
    since,
    total: byKind.reduce((a, b) => a + b.n, 0),
    byKind,
    errors: Number(errs.n),
  }
}
