'use server'

import { revalidatePath } from 'next/cache'
import { asProjectId } from '@contentos/core'
import { resumeApprovedStep, tick, upsertSchedule } from '@contentos/engine'
import { MAINTENANCE_WORKFLOW } from '@contentos/agents'
import { db, engineDeps } from '../lib/engine'

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export async function createProject(formData: FormData): Promise<void> {
  const name = String(formData.get('name') ?? '').trim()
  const slug =
    String(formData.get('slug') ?? '')
      .trim()
      .toLowerCase() ||
    name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')

  if (!name || !SLUG_RE.test(slug)) return

  const database = await db()
  const created = await database.withSystem((sql) =>
    sql.maybeOne<{ id: string }>(
      `insert into projects (slug, name) values ($1, $2)
       on conflict (slug) do nothing returning id`,
      [slug, name],
    ),
  )
  if (!created) return

  const projectId = asProjectId(created.id)

  // Configuración inicial y presupuesto. Un proyecto nuevo son filas, nunca
  // código: es el requisito de "crear un proyecto sin tocar el repositorio".
  await database.withProject(projectId, async (sql) => {
    await sql.query(
      `insert into project_config_revisions (project_id, revision, config, reason, changed_by)
       values ($1, 1, $2, 'creación', 'user:alberto')`,
      [
        projectId,
        JSON.stringify({
          identity: { name, tone: '', audience: '' },
          research: { enabled: false, baseIntervalSeconds: 900 },
          autonomy: { PUBLISH: 1 },
        }),
      ],
    )
    await sql.query(
      `insert into budgets (project_id, limit_cents, policy) values ($1, $2, $3)
       on conflict (project_id) do nothing`,
      [
        projectId,
        0,
        JSON.stringify({ thresholds: { '80': 'notify', '90': 'pause', '100': 'stop' } }),
      ],
    )
    await sql.query(
      `insert into events (project_id, kind, severity, actor, summary)
       values ($1, 'project.created', 'info', 'user:alberto', $2)`,
      [projectId, `Proyecto "${name}" creado`],
    )
  })

  // Mantenimiento cada 15 minutos: da señal de vida por proyecto desde el minuto cero.
  await upsertSchedule(database, {
    projectId,
    key: 'mantenimiento',
    workflowKey: MAINTENANCE_WORKFLOW.key,
    intervalSeconds: 900,
    jitterSeconds: 60,
    priority: 8,
  })

  revalidatePath('/')
}

/** Dispara un latido a mano. En producción lo hace pg_cron cada minuto. */
export async function runTickNow(): Promise<void> {
  const deps = await engineDeps()
  await tick(deps, { batch: 10, budgetMs: 20_000 })
  revalidatePath('/')
}

export async function decideApproval(formData: FormData): Promise<void> {
  const id = String(formData.get('approvalId') ?? '')
  const slug = String(formData.get('slug') ?? '')
  const projectId = asProjectId(String(formData.get('projectId') ?? ''))
  const approve = String(formData.get('decision') ?? '') === 'approve'
  if (!id) return

  const database = await db()
  await database.withProject(projectId, (sql) =>
    sql.query(
      `update approvals set status = $2, decided_at = now(), decided_by = 'user:alberto'
        where id = $1 and status = 'pending'`,
      [id, approve ? 'approved' : 'rejected'],
    ),
  )
  if (approve) await resumeApprovedStep(database, projectId, id)
  revalidatePath(`/projects/${slug}`)
}
