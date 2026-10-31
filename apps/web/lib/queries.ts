import 'server-only'
import { asProjectId, type ProjectId } from '@contentos/core'
import { leerObjeto } from '@contentos/db'
import { enEspera, queueStats, systemHealth } from '@contentos/engine'
import { db } from './engine'
import { explicarSalud } from './salud'

export async function projectAudioOriginals(projectId: ProjectId) {
  return (await db()).withProject(projectId, (sql) =>
    sql.query<{ id: string; filename: string | null }>(
      `select id,filename from assets where kind='audio' and status='ready' and source_asset_id is null order by created_at desc limit 50`,
    ),
  )
}
export async function projectIntegrationHealth(projectId: ProjectId) {
  return (await db()).withProject(projectId, (sql) =>
    sql.query<{
      provider: string
      status: string
      updated_at: string
      consecutive_failures: number
    }>(
      `select provider,status,updated_at,consecutive_failures from integration_health order by provider`,
    ),
  )
}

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

/**
 * Cuántos trabajos esperan a que se reanude el proyecto.
 *
 * Es lo que hace que la pausa se pueda leer: «parado» a secas no dice si queda
 * algo pendiente o si estaba en reposo. Con el número, reanudar deja de ser un
 * acto de fe.
 */
export async function trabajosEnEspera(projectId: ProjectId): Promise<number> {
  return enEspera(await db(), projectId)
}

export interface SystemStatus {
  lastTickAt: Date | null
  secondsSinceTick: number | null
  /** Reloj, producción, conexiones y recuperación; el latido solo no basta. */
  healthy: boolean
  diagnostico: ReturnType<typeof explicarSalud>
  queue: { ready: number; running: number; dead: number }
  pendingApprovals: number
  usingLocalDb: boolean
}

export async function systemStatus(): Promise<SystemStatus> {
  const database = await db()
  const health = await systemHealth(database)
  const queue = await queueStats(database)
  const approvals = await database.withSystem((sql) =>
    sql.one<{ n: string }>(`select count(*)::text as n from approvals where status = 'pending'`),
  )
  return {
    lastTickAt: health.lastTick,
    secondsSinceTick: health.ageSeconds,
    healthy: health.healthy,
    diagnostico: explicarSalud(health),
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

/** Un envío concreto que esta aprobación va a soltar. */
export interface EnvioPendiente {
  platform: string
  cuenta: string | null
  titulo: string
  conVideo: boolean
  /** Imágenes de un carrusel o foto (Instagram, Facebook): también es archivo. */
  conImagenes: boolean
  /** Clave del vídeo en `objects` (sin el prefijo `objeto:`), para verlo antes de aprobar. */
  videoKey: string | null
  descripcion: string | null
  hashtags: string[]
  /** Cuándo sale, si tiene hora (`scheduled_for`). */
  programada: string | null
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
  envios: EnvioPendiente[]
  /** Zona horaria del proyecto, para decir a qué hora sale en SU reloj. */
  zona: string | null
  /** Si lo que se aprueba es la respuesta a un comentario: cuál y qué se contesta. */
  comentario: ComentarioPendiente | null
}

export interface ComentarioPendiente {
  id: string
  platform: string
  autor: string | null
  texto: string
  tipo: string | null
  /** Lo que va a salir: lo que se escribió encima o, si no, la sugerencia. */
  respuesta: string | null
}

export async function aprobacionesPendientes(
  opts: {
    /** Solo las que aún no se avisaron por Telegram. */
    sinAvisar?: boolean
    limite?: number
  } = {},
): Promise<AprobacionPendiente[]> {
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
      envios: EnvioPendiente[] | null
      zona: string | null
      comentario: ComentarioPendiente | null
    }>(
      // Los envíos que esta aprobación va a soltar, atados por el `run_id` que
      // comparten. «Aprobar» sin saber qué se aprueba es lo único que esta
      // pantalla existe para evitar, y hasta ahora la tarjeta solo decía el
      // nombre del paso: `publish.send`.
      `select a.id, a.project_id, p.name as proyecto, p.slug, a.action, a.capability,
              a.reason, a.requested_at, a.expires_at, a.payload,
              (select json_agg(json_build_object(
                        'platform', pu.platform,
                        'cuenta', c.handle,
                        'titulo', pu.title,
                        'conVideo', pu.media_path is not null,
                        'conImagenes', coalesce(cardinality(pu.asset_ids), 0) > 0,
                        'videoKey', case when pu.media_path like 'objeto:%'
                                         then substr(pu.media_path, 8) end,
                        'descripcion', pu.description,
                        'hashtags', coalesce(pu.hashtags, '{}'),
                        'programada', pu.scheduled_for)
                      order by pu.platform)
                 from publications pu
                 join channels c on c.id = pu.channel_id
                where pu.run_id = a.run_id and pu.state = 'planned') as envios,
              (select r.config->'identity'->>'zonaHoraria' from project_config_revisions r
                where r.project_id = a.project_id order by r.revision desc limit 1) as zona,
              (select json_build_object(
                        'id', cm.id, 'platform', cm.platform, 'autor', cm.author,
                        'texto', cm.body, 'tipo', cm.kind,
                        'respuesta', coalesce(cm.reply_text, cm.suggested_reply))
                 from comments cm where cm.run_id = a.run_id limit 1) as comentario
         from approvals a join projects p on p.id = a.project_id
        where a.status = 'pending'
          and ($1::boolean is not true or a.notified_at is null)
        order by a.requested_at asc
        limit $2`,
      [opts.sinAvisar ?? false, opts.limite ?? 100],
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
    envios: f.envios ?? [],
    zona: f.zona,
    comentario: f.comentario ?? null,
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

/**
 * Cómo terminó el último ciclo de contenido y, si no produjo nada, por qué.
 * Un ciclo puede acabar «bien» con cero ideas; sin el motivo en pantalla, el
 * botón parece no hacer nada.
 */
export async function ultimoCicloContenido(
  projectId: ProjectId,
): Promise<{ status: string; motivo: string | null; created_at: string } | null> {
  const database = await db()
  return database.withProject(projectId, async (sql) => {
    const filas = await sql.query<{ status: string; motivo: string | null; created_at: string }>(
      `select r.status, r.created_at,
              (select coalesce(
                        s.error->>'message',
                        s.output->>'motivo',
                        case when (s.output->>'descartadas')::int > 0
                             then (s.output->>'descartadas') || ' ideas descartadas: ninguna se apoyaba en un hallazgo real. Revisa que las fuentes traigan contenido útil.'
                        end)
                 from run_steps s
                where s.run_id = r.id
                  and (s.status = 'failed'
                       or s.output->>'motivo' is not null
                       or coalesce((s.output->>'descartadas')::int, 0) > 0)
                order by s.created_at, s.id limit 1) as motivo
         from runs r
        where r.workflow_key = 'content.cycle'
        order by r.created_at desc limit 1`,
    )
    return filas[0] ?? null
  })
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
    scheduled_for: string | null
    published_at: string | null
    created_at: string
  }[]
  canales: number
}

export async function publicacionesProyecto(projectId: ProjectId): Promise<PublicacionesProyecto> {
  const database = await db()
  return database.withProject(projectId, async (sql) => {
    const publicaciones = await sql.query<PublicacionesProyecto['publicaciones'][number]>(
      `select id, platform, title, case when external_id like 'dryrun-%' then 'simulated' else state end as state, visibility, external_url, last_error,
              scheduled_for, published_at, created_at
         from publications order by coalesce(scheduled_for, created_at) desc limit 60`,
    )
    const canales = await sql.one<{ n: string }>(
      `select count(*)::text as n from channels where status = 'connected'`,
    )
    return { publicaciones, canales: Number(canales.n) }
  })
}

export interface HuecoPlan {
  id: string
  slot_on: string
  hour: number | null
  platform: string
  format: string
  theme: string
  porque: string
  topics: string[]
  evidence: string[]
  idea_id: string | null
  script_id: string | null
  publication_id: string | null
  status: string
  moved_from: string | null
  note: string | null
}

export interface PlanProyecto {
  plan: {
    id: string
    starts_on: string
    ends_on: string
    objective: string
    rationale: string | null
    cadence: { piecesPerWeek?: number; platforms?: string[] }
    version: number
    supersedes: string | null
    adapted_because: { learnings?: { kind?: string; statement?: string }[] }
    created_at: string
  } | null
  huecos: HuecoPlan[]
  /** Versiones que ha tenido el plan vigente, contando la actual. */
  versiones: number
  /** Hallazgos disponibles. Sin ellos el plan se reparte sin nada detrás. */
  hallazgos: number
}

/**
 * El plan vigente y sus huecos.
 *
 * Las fechas salen como texto (`::text`) a propósito: son fechas de calendario,
 * no instantes. Si se dejaran viajar como `date`, el cliente las convertiría a
 * su zona y el hueco del martes aparecería el lunes por la noche para cualquiera
 * al oeste de Londres — el error clásico de tratar un día como una hora.
 */
export async function planProyecto(projectId: ProjectId): Promise<PlanProyecto> {
  const database = await db()
  return database.withProject(projectId, async (sql) => {
    const planes = await sql.query<NonNullable<PlanProyecto['plan']>>(
      `select id, starts_on::text as starts_on, ends_on::text as ends_on, objective,
              rationale, cadence, version, supersedes, adapted_because, created_at
         from content_plans
        where status = 'active'
        order by created_at desc limit 1`,
    )
    const plan = planes[0] ?? null

    const hallazgos = await sql.one<{ n: string }>(
      `select count(*)::text as n from knowledge_items`,
    )
    if (!plan) return { plan: null, huecos: [], versiones: 0, hallazgos: Number(hallazgos.n) }

    const huecos = await sql.query<HuecoPlan>(
      `select id, slot_on::text as slot_on, hour, platform, format, theme, porque,
              topics, evidence, idea_id, script_id, publication_id, status,
              moved_from::text as moved_from, note
         from content_plan_slots
        where plan_id = $1
        order by slot_on, hour nulls last, created_at`,
      [plan.id],
    )

    // La cadena de versiones se recorre hacia atrás por `supersedes`. Contar
    // planes del proyecto no serviría: un plan cancelado de otra campaña sumaría.
    const linea = await sql.one<{ n: string }>(
      `with recursive linea as (
         select id, supersedes from content_plans where id = $1
         union all
         select p.id, p.supersedes from content_plans p join linea l on p.id = l.supersedes
       )
       select count(*)::text as n from linea`,
      [plan.id],
    )

    return { plan, huecos, versiones: Number(linea.n), hallazgos: Number(hallazgos.n) }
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

export interface AvisoRow {
  clave: string
  gravedad: 'info' | 'warn' | 'error'
  titulo: string
  enviado: boolean
  error: string | null
  created_at: string
}

export interface EstiloAprendido {
  paleta: string[]
  elementos: string[]
  resumen: string
  muestras: number
  updated_at: string
}

/** Lo que el sistema ha aprendido de las imágenes propias, si ha mirado alguna. */
export async function estiloAprendido(projectId: ProjectId): Promise<EstiloAprendido | null> {
  const database = await db()
  const [fila] = await database.withProject(projectId, (sql) =>
    sql.query<{
      estilo: { paleta?: string[]; elementos?: string[]; resumen?: string }
      muestras: number
      updated_at: string
    }>(`select estilo, muestras, updated_at from brand_style limit 1`),
  )
  return fila
    ? {
        paleta: fila.estilo.paleta ?? [],
        elementos: fila.estilo.elementos ?? [],
        resumen: fila.estilo.resumen ?? '',
        muestras: fila.muestras,
        updated_at: fila.updated_at,
      }
    : null
}

/** Los últimos avisos del proyecto, se mandaran o no. */
/**
 * Google retiró el permiso y aún no se ha recuperado. La credencial sigue guardada,
 * así que mirar si existe diría «conectada» aunque nada funcione.
 */
export async function googleCaducado(projectId: ProjectId): Promise<boolean> {
  const database = await db()
  const fila = await database.withProject(projectId, (sql) =>
    sql.maybeOne(
      `select 1 from events e
        where e.kind = 'channel.discovery_failed' and e.at > now() - interval '24 hours'
          and e.data::text ~* 'renovar el acceso a Google|invalid_grant'
          and exists (select 1 from integration_health h
                       where h.provider = 'channels.discover' and h.status <> 'ok')
        limit 1`,
    ),
  )
  return fila !== null
}

export async function ultimosAvisos(projectId: ProjectId, limite = 5): Promise<AvisoRow[]> {
  const database = await db()
  return database.withProject(projectId, (sql) =>
    sql.query<AvisoRow>(
      `select clave, gravedad, titulo, enviado, error, created_at
         from alert_log order by created_at desc limit $1`,
      [limite],
    ),
  )
}

export interface ConexionesProyecto {
  credenciales: {
    provider: string
    expires_at: string | null
    desde: string
  }[]
  /** Lo último que dijo el descubrimiento de canales si falló DESPUÉS de conectar. */
  fallo: { at: string; texto: string } | null
}

/**
 * Qué cuentas están conectadas y si responden. Sin secretos: ni tokens ni
 * permisos cifrados salen de aquí, solo el proveedor y sus fechas.
 */
export async function conexionesProyecto(projectId: ProjectId): Promise<ConexionesProyecto> {
  const database = await db()
  return database.withProject(projectId, async (sql) => {
    const credenciales = await sql.query<ConexionesProyecto['credenciales'][number]>(
      `select provider, expires_at::text as expires_at,
              coalesce(rotated_at, consented_at, created_at)::text as desde
         from credentials order by provider`,
    )
    const fallo = await sql.maybeOne<{ at: string; texto: string }>(
      `select e.at::text as at, coalesce(e.data::text, e.summary) as texto
         from events e
        where e.kind = 'channel.discovery_failed'
          and e.at > coalesce((select max(at) from events where kind = 'oauth.connected'), '-infinity')
                   - interval '1 minute'
        order by e.at desc limit 1`,
    )
    return { credenciales, fallo }
  })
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
  /** Clave en el almacén de objetos. `null` = vive en el disco de la máquina. */
  storage_key: string | null
  /**
   * El archivo del que salió, cuando sigue viviendo fuera (ADR-0025).
   *
   * Es la tercera forma de localizar el contenido, y la única para lo que no
   * cabe en el almacén. Aquí importa porque un activo sin `storage_key` no se
   * puede abrir desde el navegador, y la pantalla tiene que decir **por qué**:
   * «en Drive» es una explicación; una fila sin enlace ni nota parece un error.
   */
  remote_uri: string | null
  prompt: string | null
  /**
   * Qué versión de otra imagen es esto; `null` si es original.
   *
   * Dos familias, y la primera palabra las distingue: `'<formato>:<ajuste>'`
   * es la misma imagen llevada a otro lienzo (`'9:16:difuminar'`), y
   * `'rotulo:<formato>'` es la imagen con un titular compuesto encima.
   */
  variant: string | null
  /** De qué imagen salió, cuando salió de una. */
  source_asset_id: string | null
  /**
   * Las variantes que ya existen de ESTA imagen, separadas por coma.
   *
   * Se trae aquí y no con una consulta por fila porque la pantalla necesita
   * saber, de un vistazo, qué formatos ya están hechos: sin eso el botón de
   * adaptar invita a pedir lo que ya se tiene.
   */
  variantes: string | null
  /** De dónde salió: 'external' es material de un banco libre (0030). */
  origin: string
  /** Autor, banco y licencia del material libre. */
  credit: { proveedor?: string; autor?: string | null; pagina?: string; licencia?: string } | null
}

export async function bibliotecaProyecto(projectId: ProjectId): Promise<ActivoRow[]> {
  const database = await db()
  return database.withProject(projectId, (sql) =>
    sql.query<ActivoRow>(
      `select a.id, a.kind, a.filename, a.bytes::text as bytes, a.duration_ms,
              a.width, a.height, a.status, a.created_at, a.storage_key, a.remote_uri,
              a.prompt, a.variant, a.source_asset_id, a.origin, a.credit,
              (select string_agg(d.variant, ',')
                 from assets d where d.source_asset_id = a.id) as variantes,
              exists(select 1 from transcripts t where t.asset_id = a.id) as transcrito,
              exists(select 1 from asset_analysis n where n.asset_id = a.id) as analizado
         from assets a order by a.created_at desc limit 80`,
    ),
  )
}

/** Lo que ocupa el material libre del proyecto, frente a su tope. */
export async function materialLibre(
  projectId: ProjectId,
): Promise<{ piezas: number; bytes: number; videos: number }> {
  const database = await db()
  const fila = await database.withProject(projectId, (sql) =>
    sql.one<{ piezas: string; bytes: string; videos: string }>(
      `select count(*)::text as piezas, coalesce(sum(bytes), 0)::text as bytes,
              count(*) filter (where kind = 'video')::text as videos
         from assets where origin = 'external' and external_ref is not null`,
    ),
  )
  return { piezas: Number(fila.piezas), bytes: Number(fila.bytes), videos: Number(fila.videos) }
}

export interface ImagenOriginal {
  id: string
  filename: string | null
  created_at: string
}

/**
 * La última imagen que no es versión de otra.
 *
 * La usa GINO cuando le dicen «adapta la imagen» sin decir cuál, que es como se
 * dice de verdad. Dos condiciones explican la consulta entera:
 *
 * - `variant is null` deja fuera las derivadas. Adaptar un recorte es recortar
 *   dos veces, y el original sigue ahí para hacerlo bien.
 * - `storage_key is not null` deja fuera lo que vive en el disco de una máquina
 *   que a lo mejor no es la que ejecuta el trabajo. Es la misma condición que
 *   pone el botón de la biblioteca: lo que se puede pedir a mano se puede pedir
 *   hablando, ni más ni menos.
 */
export async function ultimaImagenOriginal(projectId: ProjectId): Promise<ImagenOriginal | null> {
  const database = await db()
  return database.withProject(projectId, (sql) =>
    sql.maybeOne<ImagenOriginal>(
      `select id, filename, created_at
         from assets
        where kind = 'image' and variant is null and storage_key is not null
        order by created_at desc
        limit 1`,
    ),
  )
}

/** El guion que se montaría si alguien dijera «monta el vídeo» ahora mismo. */
export interface GuionMontable {
  id: string
  hook: string | null
  created_at: string
  /** `true` si ese guion ya tiene timeline: volver a pedirlo no monta otro. */
  yaMontado: boolean
}

/**
 * El último guion que se puede montar, y si ya está montado.
 *
 * La condición es **la misma** que usa `video.plan_script` cuando no le dan un
 * `scriptId`: borrador o aprobado, el más reciente. Copiarla duele, pero lo que
 * dolería de verdad es que GINO anunciara un guion y el paso montara otro; si un
 * día cambia allí, esta consulta tiene que cambiar aquí, y el comentario está
 * para que se encuentre.
 *
 * `yaMontado` no sirve para impedir nada —el paso ya es idempotente— sino para
 * poder decirlo: «ese guion ya tenía vídeo» explica en una línea por qué la
 * biblioteca no ha crecido.
 */
export async function ultimoGuionMontable(projectId: ProjectId): Promise<GuionMontable | null> {
  const database = await db()
  return database.withProject(projectId, (sql) =>
    sql.maybeOne<GuionMontable>(
      `select s.id, s.hook, s.created_at,
              exists (select 1 from video_edls e where e.script_id = s.id) as "yaMontado"
         from scripts s
        where s.status in ('draft', 'approved')
        order by s.created_at desc
        limit 1`,
    ),
  )
}

/**
 * Los bytes de un objeto, para servirlos.
 *
 * Devuelve el cuerpo entero, que es lo contrario de lo que hace el resto de
 * este fichero, y por eso está sola: la usa UNA ruta, la que sirve el archivo.
 * Ninguna pantalla debe llamar a esto.
 */
export async function objetoDelProyecto(
  projectId: ProjectId,
  key: string,
): Promise<{ body: Uint8Array; mimeType: string; bytes: number } | null> {
  const database = await db()
  return database.withProject(projectId, async (sql) => {
    const o = await leerObjeto(sql, key)
    return o ? { body: o.body, mimeType: o.mimeType, bytes: o.bytes } : null
  })
}

/** Un render de vídeo que ya se puede ver, con el gancho del guion si se sabe. */
export interface VideoRow {
  id: string
  aspect: string
  object_key: string
  bytes: string | null
  duration_ms: number | null
  hook: string | null
  created_at: string
}

/**
 * Los renders disponibles del proyecto, más recientes primero.
 *
 * «Disponible» es la misma condición que usa el publicador (`publish/handlers.ts`):
 * `status = 'done' and object_key is not null`. `output_path` no sirve para esta
 * pregunta —en GitHub Actions apunta a un disco que ya no existe—, así que ni se
 * mira.
 *
 * La usa la Biblioteca para poder reproducir el vídeo, y GINO para poder decir
 * «el último vídeo es este» sin releer el EDL entero.
 */
export async function videosDelProyecto(projectId: ProjectId, limite = 20): Promise<VideoRow[]> {
  const database = await db()
  return database.withProject(projectId, (sql) =>
    sql.query<VideoRow>(
      `select r.id, r.aspect, r.object_key, r.bytes::text as bytes, e.duration_ms,
              s.hook, r.created_at
         from video_renders r
         join video_edls e on e.id = r.edl_id
         left join scripts s on s.id = e.script_id
        where r.status = 'done' and r.object_key is not null
        order by r.created_at desc
        limit $1`,
      [limite],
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

export interface GuionDetalle {
  id: string
  hook: string
  cta: string | null
  lang: string
  status: string
  duration_s: number | null
  sections: { heading?: string; text: string }[]
  citations: { text: string; knowledgeItemId: string }[]
  created_at: string
  idea: { id: string; title: string; angle: string | null } | null
  respaldo: { id: string; title: string; url: string | null }[]
  copias: {
    id: string
    platform: string
    title: string | null
    description: string | null
    hashtags: string[]
  }[]
}

/**
 * Un guion con todo lo que hay detrás.
 *
 * El respaldo se resuelve con una consulta aparte contra `knowledge_items` en
 * vez de confiar en el texto que el modelo guardó en la cita: así, si un
 * hallazgo se borró o nunca existió, la pantalla lo enseña vacío en vez de
 * mostrar una referencia que no lleva a ninguna parte.
 */
export async function guionDetalle(
  projectId: ProjectId,
  scriptId: string,
): Promise<GuionDetalle | null> {
  const database = await db()
  return database.withProject(projectId, async (sql) => {
    const g = await sql.maybeOne<{
      id: string
      hook: string
      cta: string | null
      lang: string
      status: string
      duration_s: number | null
      sections: GuionDetalle['sections']
      citations: GuionDetalle['citations']
      created_at: string
      idea_id: string | null
    }>(
      `select id, hook, cta, lang, status, duration_s, sections, citations, created_at, idea_id
         from scripts where id = $1`,
      [scriptId],
    )
    if (!g) return null

    const idea = g.idea_id
      ? await sql.maybeOne<{ id: string; title: string; angle: string | null }>(
          `select id, title, angle from content_ideas where id = $1`,
          [g.idea_id],
        )
      : null

    const ids = (Array.isArray(g.citations) ? g.citations : [])
      .map((c) => c.knowledgeItemId)
      .filter(Boolean)
    const respaldo =
      ids.length > 0
        ? await sql.query<{ id: string; title: string; url: string | null }>(
            `select id, title, url from knowledge_items where id = any($1::uuid[])`,
            [ids],
          )
        : []

    const copias = await sql.query<GuionDetalle['copias'][number]>(
      `select id, platform, title, description, hashtags from social_copy
        where script_id = $1 order by platform`,
      [scriptId],
    )

    return {
      ...g,
      sections: Array.isArray(g.sections) ? g.sections : [],
      citations: Array.isArray(g.citations) ? g.citations : [],
      idea,
      respaldo,
      copias,
    }
  })
}

export interface IdeaDetalle {
  id: string
  title: string
  angle: string | null
  rationale: string | null
  format: string
  status: string
  score: number | null
  created_at: string
  respaldo: { id: string; title: string; url: string | null; summary: string | null }[]
  guiones: { id: string; hook: string; status: string }[]
}

export async function ideaDetalle(
  projectId: ProjectId,
  ideaId: string,
): Promise<IdeaDetalle | null> {
  const database = await db()
  return database.withProject(projectId, async (sql) => {
    const i = await sql.maybeOne<{
      id: string
      title: string
      angle: string | null
      rationale: string | null
      format: string
      status: string
      score: number | null
      created_at: string
      evidence: string[]
    }>(
      `select id, title, angle, rationale, format, status, score, created_at, evidence
         from content_ideas where id = $1`,
      [ideaId],
    )
    if (!i) return null

    const respaldo =
      i.evidence.length > 0
        ? await sql.query<IdeaDetalle['respaldo'][number]>(
            `select id, title, url, summary from knowledge_items where id = any($1::uuid[])`,
            [i.evidence],
          )
        : []

    const guiones = await sql.query<{ id: string; hook: string; status: string }>(
      `select id, hook, status from scripts where idea_id = $1 order by created_at desc`,
      [ideaId],
    )

    return { ...i, respaldo, guiones }
  })
}

export interface FilaAnalitica {
  publicationId: string
  platform: string
  title: string
  publishedAt: string | null
  views: number | null
  reach: number | null
  likes: number | null
  comments: number | null
  shares: number | null
  retention: number | null
  medidoAt: string | null
}

export interface Analitica {
  filas: FilaAnalitica[]
  publicadas: number
  medidas: number
  totales: { views: number; reach: number; interacciones: number }
}

/**
 * Lo publicado con su última medición.
 *
 * `left join` a propósito: una publicación sin métricas tiene que aparecer
 * igualmente, con los huecos vacíos. Esconderla daría la impresión de que se
 * publicó menos de lo que se publicó, que es justo el número que hay que ver
 * para saber si merece la pena conectar la analítica.
 */
export async function analiticaProyecto(projectId: ProjectId): Promise<Analitica> {
  const database = await db()
  return database.withProject(projectId, async (sql) => {
    const filas = await sql.query<{
      publication_id: string
      platform: string
      title: string
      published_at: string | null
      views: string | null
      reach: string | null
      likes: string | null
      comments: string | null
      shares: string | null
      retention: string | null
      medido_at: string | null
    }>(
      `select p.id as publication_id, p.platform, p.title, p.published_at,
              m.views::text, m.reach::text, m.likes::text, m.comments::text,
              m.shares::text, m.retention::text, m.at as medido_at
         from publications p
         left join lateral (
           select * from publication_metrics pm
            where pm.publication_id = p.id order by pm.at desc limit 1
         ) m on true
        where p.state = 'published'
        order by p.published_at desc nulls last
        limit 60`,
    )

    const n = (v: string | null) => (v === null ? null : Number(v))
    const salida = filas.map((f) => ({
      publicationId: f.publication_id,
      platform: f.platform,
      title: f.title,
      publishedAt: f.published_at,
      views: n(f.views),
      reach: n(f.reach),
      likes: n(f.likes),
      comments: n(f.comments),
      shares: n(f.shares),
      retention: n(f.retention),
      medidoAt: f.medido_at,
    }))

    return {
      filas: salida,
      publicadas: salida.length,
      medidas: salida.filter((f) => f.medidoAt !== null).length,
      totales: {
        views: salida.reduce((a, f) => a + (f.views ?? 0), 0),
        reach: salida.reduce((a, f) => a + (f.reach ?? 0), 0),
        interacciones: salida.reduce(
          (a, f) => a + (f.likes ?? 0) + (f.comments ?? 0) + (f.shares ?? 0),
          0,
        ),
      },
    }
  })
}

export interface Aprendizaje {
  id: string
  kind: string
  statement: string
  evidence: { grupos?: { etiqueta: string; n: number; media: number }[]; mejora?: number }
  sample_size: number
  confidence: string
  applied: boolean
  created_at: string
}

export async function aprendizajesProyecto(projectId: ProjectId): Promise<Aprendizaje[]> {
  const database = await db()
  return database.withProject(projectId, (sql) =>
    sql.query<Aprendizaje>(
      `select id, kind, statement, evidence, sample_size, confidence, applied, created_at
         from learnings order by confidence desc, created_at desc limit 40`,
    ),
  )
}

export interface GastoProyecto {
  /** `null` = todo el historial. */
  desde: Date | null
  totalCents: number
  llamadas: number
  /** Llamadas que no costaron nada. El número que hay que mirar primero. */
  gratis: number
  porCategoria: { category: string; cents: number; llamadas: number; gratis: number }[]
  /** Gasto del mes en curso y tope configurado, que es con lo que se compara. */
  mesCents: number
  limiteCents: number
}

/**
 * Qué se ha gastado, y cuánto de eso fue gratis.
 *
 * Separar las llamadas gratuitas de las de pago no es un adorno: el proyecto se
 * diseñó para funcionar en capas gratuitas (ADR-0014), así que «120 llamadas, 0
 * céntimos» es la respuesta buena y «3 llamadas, 40 céntimos» la que hay que
 * mirar. Un total a secas no distingue una de otra.
 *
 * La ventana es opcional porque la pregunta se hace de las dos formas: «cuánto
 * llevo gastado hoy» y «cuánto llevo gastado». `null` es todo el historial.
 */
export async function gastoProyecto(
  projectId: ProjectId,
  hours: number | null = 24,
): Promise<GastoProyecto> {
  const database = await db()
  const desde = hours === null ? null : new Date(Date.now() - hours * 3600_000)
  return database.withProject(projectId, async (sql) => {
    const filas = await sql.query<{
      category: string
      cents: string
      llamadas: string
      gratis: string
    }>(
      `select category,
              sum(cost_cents)::text as cents,
              count(*)::text as llamadas,
              count(*) filter (where free)::text as gratis
         from cost_ledger
        where $1::timestamptz is null or at > $1
        group by category
        order by sum(cost_cents) desc, count(*) desc`,
      [desde],
    )
    const mes = await sql.one<{ cents: string; limite: string }>(
      `select coalesce(sum(c.cost_cents), 0)::text as cents,
              coalesce((select b.limit_cents from budgets b), 0)::text as limite
         from cost_ledger c
        where c.at > date_trunc('month', now())`,
    )
    const porCategoria = filas.map((f) => ({
      category: f.category,
      cents: Number(f.cents),
      llamadas: Number(f.llamadas),
      gratis: Number(f.gratis),
    }))
    return {
      desde,
      totalCents: porCategoria.reduce((a, c) => a + c.cents, 0),
      llamadas: porCategoria.reduce((a, c) => a + c.llamadas, 0),
      gratis: porCategoria.reduce((a, c) => a + c.gratis, 0),
      porCategoria,
      mesCents: Number(mes.cents),
      limiteCents: Number(mes.limite),
    }
  })
}

/**
 * La conversación con GINO.
 *
 * Vive en `events`, no en una tabla propia, y eso no es pereza: cada turno **es**
 * un hecho del proyecto igual que una publicación o un fallo. Guardándolo ahí
 * aparece en la línea de tiempo junto a lo que provocó, hereda el aislamiento por
 * proyecto y el borrado en cascada, y no hubo que añadir una migración —`kind` es
 * texto libre—. La contrapartida, que GINO comparta tabla con el resto del
 * registro, es justo lo que se quería: lo que le pides queda auditado.
 */
export interface TurnoConversacion {
  id: string
  at: string
  severity: string
  pregunta: string
  data: Record<string, unknown>
}

export async function conversacionGino(
  projectId: ProjectId,
  limite = 16,
): Promise<TurnoConversacion[]> {
  const database = await db()
  const filas = await database.withProject(projectId, (sql) =>
    sql.query<{ id: string; at: string; severity: string; summary: string; data: unknown }>(
      `select id, at, severity, summary, data
         from events
        where kind = 'gino.turno'
        order by at desc limit $1`,
      [limite],
    ),
  )
  // Del más antiguo al más nuevo: se lee como una conversación, no como un log.
  return filas.reverse().map((f) => ({
    id: f.id,
    at: f.at,
    severity: f.severity,
    pregunta: f.summary,
    data: (f.data ?? {}) as Record<string, unknown>,
  }))
}

export interface TurnoGinoGlobal {
  id: string
  at: string
  projectId: string | null
  pregunta: string
  respuesta: Record<string, unknown>
  orden: Record<string, unknown> | null
  estado: string
  resultado: Record<string, unknown> | null
}

/**
 * Los últimos turnos de GINO de un usuario, sean del proyecto que sean.
 *
 * Vive en `gino_turnos`, no en `events`: esta conversación empieza ANTES de
 * elegir proyecto —«vamos a hacer uno nuevo» no tiene project_id todavía—, así
 * que no puede vivir en una tabla que exige uno (`events.project_id` es
 * `not null`). Se lee con `withSystem` porque la tabla es global y no lleva
 * `enable_project_isolation` (migración 0024): es la misma familia que
 * `users`/`sessions`.
 */
export async function turnosGinoGlobales(userId: string, limite = 20): Promise<TurnoGinoGlobal[]> {
  const database = await db()
  const filas = await database.withSystem((sql) =>
    sql.query<{
      id: string
      at: string
      project_id: string | null
      pregunta: string
      respuesta: unknown
      orden: unknown
      estado: string
      resultado: unknown
    }>(
      `select id, at, project_id, pregunta, respuesta, orden, estado, resultado
         from gino_turnos
        where user_id = $1
        order by at desc
        limit $2`,
      [userId, limite],
    ),
  )
  // Del más antiguo al más nuevo, como una conversación.
  return filas.reverse().map((f) => ({
    id: f.id,
    at: f.at,
    projectId: f.project_id,
    pregunta: f.pregunta,
    respuesta: (f.respuesta ?? {}) as Record<string, unknown>,
    orden: (f.orden ?? null) as Record<string, unknown> | null,
    estado: f.estado,
    resultado: (f.resultado ?? null) as Record<string, unknown> | null,
  }))
}

export interface CarpetaDrive {
  id: string
  folder_id: string
  folder_name: string
  folder_path: string | null
  enabled: boolean
  on_new: string
  last_sync_at: string | null
  last_error: { at?: string; motivo?: string } | null
  created_at: string
}

export async function carpetasDrive(projectId: ProjectId): Promise<CarpetaDrive[]> {
  const database = await db()
  return database.withProject(projectId, (sql) =>
    sql.query<CarpetaDrive>(
      `select id, folder_id, folder_name, folder_path, enabled, on_new,
              last_sync_at, last_error, created_at
         from drive_folders order by created_at`,
    ),
  )
}

export interface Aviso {
  clave: string
  gravedad: 'error' | 'warn'
  titulo: string
  detalle: string
  href: string
  cuando: string | null
}

/**
 * Lo que necesita a Alberto ahora mismo.
 *
 * Es una CONSULTA, no una bandeja guardada. Nadie marca nada como leído porque
 * no hace falta: un aviso desaparece cuando desaparece su causa. Una bandeja
 * habría que sincronizarla, y el fallo típico de esas es quedarse enseñando
 * algo que ya se resolvió — o peor, dejar de enseñar algo que sigue roto
 * porque alguien lo marcó leído.
 *
 * Solo entra lo ACCIONABLE. Que un latido fallara hace tres días y se
 * recuperara solo no es un aviso: es historia, y para eso está Actividad.
 */
export async function avisos(): Promise<Aviso[]> {
  const database = await db()
  const salida: Aviso[] = []

  const pendientes = await database.withSystem((sql) =>
    sql.query<{ proyecto: string; slug: string; n: string; mas_antigua: string }>(
      `select p.name as proyecto, p.slug, count(*)::text as n,
              min(a.requested_at) as mas_antigua
         from approvals a join projects p on p.id = a.project_id
        where a.status = 'pending'
        group by p.name, p.slug`,
    ),
  )
  for (const f of pendientes) {
    salida.push({
      clave: `aprobaciones:${f.slug}`,
      gravedad: 'warn',
      titulo: `${f.n} ${Number(f.n) === 1 ? 'cosa espera' : 'cosas esperan'} tu visto bueno`,
      detalle: `En ${f.proyecto}. Nada saldrá hasta que lo mires.`,
      href: '/aprobaciones',
      cuando: f.mas_antigua,
    })
  }

  const revisar = await database.withSystem((sql) =>
    sql.query<{ proyecto: string; slug: string; n: string }>(
      `select p.name as proyecto, p.slug, count(*)::text as n
         from publications pub join projects p on p.id = pub.project_id
        where pub.state = 'needs_review'
        group by p.name, p.slug`,
    ),
  )
  for (const f of revisar) {
    salida.push({
      clave: `revisar:${f.slug}`,
      gravedad: 'error',
      titulo: `${f.n} ${Number(f.n) === 1 ? 'envío quedó' : 'envíos quedaron'} en el aire`,
      detalle:
        `En ${f.proyecto}. No se pudo averiguar si llegaron, y el sistema no reintenta ` +
        `a ciegas para no publicar dos veces. Míralo en la plataforma.`,
      href: `/projects/${f.slug}/publicaciones`,
      cuando: null,
    })
  }

  // Piloto apagado en un proyecto que ya lleva un día vivo: mientras tanto
  // investiga pero no produce, y sin este aviso el panel se queda callado
  // aunque lleve semanas así. `left join` porque un proyecto sin programación
  // 'plan' está tan apagado como uno con la fila puesta en `enabled = false`.
  const pilotoApagado = await database.withSystem((sql) =>
    sql.query<{ proyecto: string; slug: string }>(
      `select p.name as proyecto, p.slug
         from projects p
         left join schedules s on s.project_id = p.id and s.key = 'plan'
        where p.status = 'active'
          and p.created_at < now() - interval '24 hours'
          and coalesce(s.enabled, false) = false`,
    ),
  )
  for (const f of pilotoApagado) {
    salida.push({
      clave: `piloto-apagado:${f.slug}`,
      gravedad: 'warn',
      titulo: 'El piloto automático está apagado',
      detalle: `En ${f.proyecto}. Investiga pero no produce nada nuevo.`,
      href: `/projects/${f.slug}`,
      cuando: null,
    })
  }

  // Piloto encendido pero sin nada nuevo en tres días: ni ideas, ni guiones,
  // ni envíos. Es la misma marca de agua que usan los avisos al móvil, para
  // que las dos pantallas cuenten la misma historia.
  const sinProducir = await database.withSystem((sql) =>
    sql.query<{ proyecto: string; slug: string; dias: string }>(
      `with ultimos as (
         select p.name as proyecto, p.slug,
                greatest(
                  coalesce((select max(created_at) from content_ideas where project_id = p.id), 'epoch'::timestamptz),
                  coalesce((select max(created_at) from scripts where project_id = p.id), 'epoch'::timestamptz),
                  coalesce((select max(created_at) from publications where project_id = p.id), 'epoch'::timestamptz),
                  -- Desde que se encendió el piloto, no desde 1970: un proyecto
                  -- nuevo sin nada todavía decía «20724 días sin contenido».
                  s.created_at
                ) as ultimo
           from projects p
           join schedules s on s.project_id = p.id and s.key = 'plan' and s.enabled
          where p.status = 'active'
       )
       select proyecto, slug, floor(extract(epoch from (now() - ultimo)) / 86400)::text as dias
         from ultimos
        where now() - ultimo > interval '3 days'`,
    ),
  )
  for (const f of sinProducir) {
    salida.push({
      clave: `sin-producir:${f.slug}`,
      gravedad: 'warn',
      titulo: `${f.dias} días sin contenido nuevo`,
      detalle: `En ${f.proyecto}. El piloto está encendido pero no ha producido nada en ese tiempo.`,
      href: `/projects/${f.slug}`,
      cuando: null,
    })
  }

  // Alertas abiertas del sistema: las mismas que ya salieron al móvil por
  // ntfy (`alert_log`), agrupadas por tipo de clave para no repetir la misma
  // avería en cada vuelta de `system.alerts`.
  const alertasAbiertas = await database.withSystem((sql) =>
    sql.query<{
      proyecto: string
      slug: string
      tipo: string
      titulo: string
      ultimo: string
    }>(
      `select p.name as proyecto, p.slug, split_part(a.clave, ':', 1) as tipo,
              (array_agg(a.titulo order by a.created_at desc))[1] as titulo,
              max(a.created_at) as ultimo
         from alert_log a join projects p on p.id = a.project_id
        where a.gravedad = 'error' and a.created_at > now() - interval '72 hours'
          -- Estas tres ya se calculan en vivo más arriba: repetirlas desde el
          -- registro de avisos las enseñaría dos veces, y la del registro no se
          -- apaga cuando el problema se arregla.
          and split_part(a.clave, ':', 1) not in ('piloto-apagado', 'sin-producir', 'aprobaciones')
          -- Un permiso retirado o caducado queda RESUELTO en cuanto se vuelve a
          -- conectar la cuenta. Sin esto, el 27/09/2026 Alberto reconectó Google
          -- y el panel —y la mascota, en alerta— siguieron diciendo «Google ha
          -- retirado el permiso» hasta que pasaran las 72 horas.
          and not (split_part(a.clave, ':', 1) in ('canales', 'meta-caducado', 'google-7-dias')
                   and exists (select 1 from events e
                                where e.project_id = a.project_id
                                  and e.kind = 'oauth.connected'
                                  and e.at > a.created_at))
          -- Y un flujo que falló (clave «ejecucion-fallida:<flujo>:<día>») deja
          -- de ser noticia en cuanto ese mismo flujo vuelve a terminar bien.
          and not (split_part(a.clave, ':', 1) = 'ejecucion-fallida'
                   and exists (select 1 from runs r
                                where r.project_id = a.project_id
                                  and r.workflow_key = split_part(a.clave, ':', 2)
                                  and r.status = 'succeeded'
                                  and r.finished_at > a.created_at))
        group by p.name, p.slug, split_part(a.clave, ':', 1)`,
    ),
  )
  for (const f of alertasAbiertas) {
    salida.push({
      clave: `alerta:${f.slug}:${f.tipo}`,
      gravedad: 'error',
      titulo: f.titulo,
      detalle: `En ${f.proyecto}.`,
      href: `/projects/${f.slug}`,
      cuando: f.ultimo,
    })
  }

  // Errores de las últimas 24 h, agrupados. Sin agrupar, un fallo repetido
  // llenaría la pantalla y taparía todo lo demás.
  const errores = await database.withSystem((sql) =>
    sql.query<{ proyecto: string; slug: string; kind: string; n: string; ultimo: string }>(
      `select p.name as proyecto, p.slug, e.kind, count(*)::text as n, max(e.at) as ultimo
         from events e join projects p on p.id = e.project_id
        where e.severity = 'error' and e.at > now() - interval '24 hours'
        group by p.name, p.slug, e.kind
        order by max(e.at) desc
        limit 8`,
    ),
  )
  for (const f of errores) {
    salida.push({
      clave: `error:${f.slug}:${f.kind}`,
      gravedad: 'error',
      titulo: Number(f.n) === 1 ? 'Un error en las últimas 24 h' : `${f.n} errores en 24 h`,
      detalle: `En ${f.proyecto} · ${f.kind}`,
      href: `/projects/${f.slug}`,
      cuando: f.ultimo,
    })
  }

  const atascados = await database.withSystem((sql) =>
    sql.one<{ n: string }>(`select count(*)::text as n from jobs where state = 'dead'`),
  )
  if (Number(atascados.n) > 0) {
    salida.push({
      clave: 'atascados',
      gravedad: 'error',
      titulo: `${atascados.n} trabajos se rindieron`,
      detalle: 'Agotaron sus reintentos. Están en la cola de fallidos.',
      href: '/actividad',
      cuando: null,
    })
  }

  return salida
}

export interface ResumenSemana {
  hallazgos: number
  ideas: number
  guiones: number
  piezas: number
  publicados: number
  aprobacionesPendientes: number
  errores: number
}

/**
 * «Esta semana», en un bloque y una sola consulta. No es un informe: es lo
 * mínimo para saber, de un vistazo, si el proyecto avanzó o se quedó quieto
 * sin tener que abrir Investigación, Contenido y Publicaciones por separado.
 */
export async function resumenSemana(projectId: ProjectId): Promise<ResumenSemana> {
  const database = await db()
  return database.withProject(projectId, async (sql) => {
    const f = await sql.one<Record<string, string>>(`
      select
        (select count(*) from knowledge_items where observed_at > now() - interval '7 days')::text as hallazgos,
        (select count(*) from content_ideas where created_at > now() - interval '7 days')::text as ideas,
        (select count(*) from scripts where created_at > now() - interval '7 days')::text as guiones,
        (select count(*) from assets where created_at > now() - interval '7 days')::text as piezas,
        (select count(*) from publications
          where state = 'published' and published_at > now() - interval '7 days')::text as publicados,
        (select count(*) from approvals where status = 'pending')::text as pendientes,
        (select count(*) from events where severity = 'error' and at > now() - interval '7 days')::text as errores
    `)
    return {
      hallazgos: Number(f['hallazgos']),
      ideas: Number(f['ideas']),
      guiones: Number(f['guiones']),
      piezas: Number(f['piezas']),
      publicados: Number(f['publicados']),
      aprobacionesPendientes: Number(f['pendientes']),
      errores: Number(f['errores']),
    }
  })
}

export interface EstadoGeneral {
  animo: 'bien' | 'trabajando' | 'dormido' | 'alerta' | 'celebrando'
  motivo: string
  proyecto?: string
}

/**
 * El estado de ánimo de GINO, resumido de TODOS los proyectos.
 *
 * Sin interfaz todavía a propósito: es la función que un día alimentará a la
 * mascota, y separarla ahora de cualquier pantalla es lo que permite
 * construir esa pantalla después sin tocar la lógica. El orden de las
 * comprobaciones es el de prioridad: una avería manda sobre "hay trabajo en
 * marcha", que manda sobre "hubo una publicación", etc.
 */
export async function estadoGeneral(): Promise<EstadoGeneral> {
  const database = await db()

  const listaAvisos = await avisos()
  const grave = listaAvisos.find(
    (a) =>
      a.clave.startsWith('piloto-apagado:') ||
      a.clave.startsWith('sin-producir:') ||
      a.clave.startsWith('alerta:') ||
      a.clave === 'atascados',
  )
  if (grave) {
    const proyecto = grave.detalle.match(/^En ([^.]+)\./)?.[1]
    return { animo: 'alerta', motivo: grave.titulo, ...(proyecto ? { proyecto } : {}) }
  }

  const activos = await database.withSystem((sql) =>
    sql.one<{ n: string; total: string }>(
      `select count(*) filter (where status = 'active')::text as n, count(*)::text as total from projects`,
    ),
  )
  if (Number(activos.total) === 0)
    return { animo: 'dormido', motivo: 'Crea tu primer proyecto para empezar.' }
  if (Number(activos.n) === 0) return { animo: 'dormido', motivo: 'No hay ningún proyecto activo.' }

  const health = await systemHealth(database)
  if (!health.healthy) {
    const diagnostico = explicarSalud(health)
    return { animo: 'alerta', motivo: diagnostico.lineas[0] ?? diagnostico.titular }
  }

  const trabajo = await database.withSystem((sql) =>
    sql.one<{ n: string }>(
      `select count(*)::text as n from jobs where state in ('running', 'ready')`,
    ),
  )
  if (Number(trabajo.n) > 0) {
    return { animo: 'trabajando', motivo: `${trabajo.n} trabajos en marcha` }
  }

  const publicado = await database.withSystem((sql) =>
    sql.maybeOne<{ proyecto: string; titulo: string }>(
      `select p.name as proyecto, pub.title as titulo
         from publications pub join projects p on p.id = pub.project_id
        where pub.state = 'published' and pub.published_at > now() - interval '24 hours'
        order by pub.published_at desc
        limit 1`,
    ),
  )
  if (publicado) {
    return {
      animo: 'celebrando',
      motivo: `Publicó «${publicado.titulo}»`,
      proyecto: publicado.proyecto,
    }
  }

  return { animo: 'bien', motivo: 'Todo en orden.' }
}
