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
  pendingApprovals: number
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
      pending_approvals: string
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
             coalesce((select b.limit_cents from budgets b where b.project_id = p.id), 0)::text as limit_cents,
             (select count(*) from approvals a
               where a.project_id = p.id and a.status = 'pending')::text as pending_approvals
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
    pendingApprovals: Number(r.pending_approvals),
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

// ---------------------------------------------------------------------------
// Consultas del producto
// ---------------------------------------------------------------------------

export interface EventoGlobal {
  id: string
  projectId: string
  proyecto: string
  slug: string
  at: string
  kind: string
  severity: string
  actor: string | null
  summary: string
}

/**
 * La actividad de TODOS los proyectos, mezclada y en orden.
 *
 * Es la única consulta del producto que cruza proyectos a propósito, y por eso
 * va por `withSystem`: es la vista del dueño, no la de una marca. Lo que nunca
 * se cruza son los DATOS de trabajo —hallazgos, guiones, credenciales—; ver que
 * algo ocurrió en otro proyecto no filtra nada de su contenido.
 */
export async function actividadGlobal(limite = 40): Promise<EventoGlobal[]> {
  const database = await db()
  const filas = await database.withSystem((sql) =>
    sql.query<{
      id: string
      project_id: string
      proyecto: string
      slug: string
      at: string
      kind: string
      severity: string
      actor: string | null
      summary: string
    }>(
      `select e.id, e.project_id, p.name as proyecto, p.slug, e.at, e.kind,
              e.severity, e.actor, e.summary
         from events e join projects p on p.id = e.project_id
        order by e.at desc
        limit $1`,
      [limite],
    ),
  )
  return filas.map((f) => ({
    id: f.id,
    projectId: f.project_id,
    proyecto: f.proyecto,
    slug: f.slug,
    at: f.at,
    kind: f.kind,
    severity: f.severity,
    actor: f.actor,
    summary: f.summary,
  }))
}

export interface AprobacionPendiente {
  id: string
  projectId: string
  proyecto: string
  slug: string
  action: string
  capability: string
  reason: string | null
  requestedAt: string
  expiresAt: string | null
  payload: Record<string, unknown>
}

export async function aprobacionesPendientes(): Promise<AprobacionPendiente[]> {
  const database = await db()
  const filas = await database.withSystem((sql) =>
    sql.query<{
      id: string
      project_id: string
      proyecto: string
      slug: string
      action: string
      capability: string
      reason: string | null
      requested_at: string
      expires_at: string | null
      payload: Record<string, unknown>
    }>(
      `select a.id, a.project_id, p.name as proyecto, p.slug, a.action, a.capability,
              a.reason, a.requested_at, a.expires_at, a.payload
         from approvals a join projects p on p.id = a.project_id
        where a.status = 'pending'
        order by a.requested_at asc`,
    ),
  )
  return filas.map((f) => ({
    id: f.id,
    projectId: f.project_id,
    proyecto: f.proyecto,
    slug: f.slug,
    action: f.action,
    capability: f.capability,
    reason: f.reason,
    requestedAt: f.requested_at,
    expiresAt: f.expires_at,
    payload: f.payload ?? {},
  }))
}

export interface PulsoProyecto {
  hallazgos24h: number
  fuentes: number
  fuentesActivas: number
  ideas: number
  guiones: number
  publicaciones: number
  activos: number
  contradicciones: number
}

/** El pulso de un proyecto: lo que existe ahora mismo dentro de él. */
export async function pulsoProyecto(projectId: ProjectId): Promise<PulsoProyecto> {
  const database = await db()
  return database.withProject(projectId, async (sql) => {
    const f = await sql.one<Record<string, string>>(`
      select
        (select count(*) from knowledge_items where observed_at > now() - interval '24 hours')::text as h24,
        (select count(*) from sources)::text as fuentes,
        (select count(*) from sources where enabled)::text as activas,
        (select count(*) from content_ideas)::text as ideas,
        (select count(*) from scripts)::text as guiones,
        (select count(*) from publications)::text as pubs,
        (select count(*) from assets)::text as activos,
        (select count(*) from contradictions where status = 'open')::text as contra
    `)
    return {
      hallazgos24h: Number(f['h24']),
      fuentes: Number(f['fuentes']),
      fuentesActivas: Number(f['activas']),
      ideas: Number(f['ideas']),
      guiones: Number(f['guiones']),
      publicaciones: Number(f['pubs']),
      activos: Number(f['activos']),
      contradicciones: Number(f['contra']),
    }
  })
}

export interface ContenidoProyecto {
  ideas: {
    id: string
    title: string
    angle: string | null
    status: string
    evidence: number
    created_at: string
  }[]
  guiones: {
    id: string
    hook: string
    status: string
    citations: number
    secciones: number
    created_at: string
  }[]
  copias: {
    id: string
    platform: string
    title: string | null
    hashtags: string[]
    created_at: string
  }[]
}

export async function contenidoProyecto(projectId: ProjectId): Promise<ContenidoProyecto> {
  const database = await db()
  return database.withProject(projectId, async (sql) => {
    const ideas = await sql.query<{
      id: string
      title: string
      angle: string | null
      status: string
      evidence: string[]
      created_at: string
    }>(
      `select id, title, angle, status, evidence, created_at
         from content_ideas order by created_at desc limit 40`,
    )
    const guiones = await sql.query<{
      id: string
      hook: string
      status: string
      citations: unknown
      sections: unknown
      created_at: string
    }>(
      `select id, hook, status, citations, sections, created_at
         from scripts order by created_at desc limit 40`,
    )
    const copias = await sql.query<{
      id: string
      platform: string
      title: string | null
      hashtags: string[]
      created_at: string
    }>(
      `select id, platform, title, hashtags, created_at
         from social_copy order by created_at desc limit 40`,
    )
    return {
      ideas: ideas.map((i) => ({
        id: i.id,
        title: i.title,
        angle: i.angle,
        status: i.status,
        evidence: Array.isArray(i.evidence) ? i.evidence.length : 0,
        created_at: i.created_at,
      })),
      guiones: guiones.map((g) => ({
        id: g.id,
        hook: g.hook,
        status: g.status,
        citations: Array.isArray(g.citations) ? g.citations.length : 0,
        secciones: Array.isArray(g.sections) ? g.sections.length : 0,
        created_at: g.created_at,
      })),
      copias,
    }
  })
}

export interface PublicacionesProyecto {
  publicaciones: {
    id: string
    platform: string
    title: string
    state: string
    visibility: string
    external_url: string | null
    last_error: { motivo?: string } | null
    published_at: string | null
    created_at: string
  }[]
  canales: number
}

export async function publicacionesProyecto(projectId: ProjectId): Promise<PublicacionesProyecto> {
  const database = await db()
  return database.withProject(projectId, async (sql) => {
    const publicaciones = await sql.query<PublicacionesProyecto['publicaciones'][number]>(
      `select id, platform, title, state, visibility, external_url, last_error,
              published_at, created_at
         from publications order by created_at desc limit 60`,
    )
    const canales = await sql.one<{ n: string }>(
      `select count(*)::text as n from channels where status = 'connected'`,
    )
    return { publicaciones, canales: Number(canales.n) }
  })
}

export interface CanalRow {
  id: string
  platform: string
  external_account_id: string
  handle: string | null
  display_name: string | null
  status: string
  verified_at: string | null
  created_at: string
}

export async function canalesProyecto(projectId: ProjectId): Promise<CanalRow[]> {
  const database = await db()
  return database.withProject(projectId, (sql) =>
    sql.query<CanalRow>(
      `select id, platform, external_account_id, handle, display_name, status,
              verified_at, created_at
         from channels order by created_at`,
    ),
  )
}

export interface ActivoRow {
  id: string
  kind: string
  filename: string | null
  bytes: string | null
  duration_ms: number | null
  width: number | null
  height: number | null
  status: string
  created_at: string
  transcrito: boolean
  analizado: boolean
}

export async function bibliotecaProyecto(projectId: ProjectId): Promise<ActivoRow[]> {
  const database = await db()
  return database.withProject(projectId, (sql) =>
    sql.query<ActivoRow>(
      `select a.id, a.kind, a.filename, a.bytes::text as bytes, a.duration_ms,
              a.width, a.height, a.status, a.created_at,
              exists(select 1 from transcripts t where t.asset_id = a.id) as transcrito,
              exists(select 1 from asset_analysis n where n.asset_id = a.id) as analizado
         from assets a order by a.created_at desc limit 60`,
    ),
  )
}

export interface RevisionConfig {
  revision: number
  reason: string | null
  changed_by: string
  created_at: string
}

/** El historial de la ficha. Append-only, así que esto nunca miente. */
export async function historialConfig(projectId: ProjectId): Promise<RevisionConfig[]> {
  const database = await db()
  return database.withProject(projectId, (sql) =>
    sql.query<RevisionConfig>(
      `select revision, reason, changed_by, created_at
         from project_config_revisions order by revision desc limit 30`,
    ),
  )
}
