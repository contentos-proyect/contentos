'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { asProjectId, zonaHorariaValida } from '@contentos/core'
import { resumeApprovedStep, tick, upsertSchedule } from '@contentos/engine'
import { MAINTENANCE_WORKFLOW, RESEARCH_WORKFLOW, addSource } from '@contentos/agents'
import { exigirSesion } from '../lib/auth'
import { db, engineDeps, latido } from '../lib/engine'
import { ritmoDeInvestigacion } from '../lib/ritmos'
import {
  CONFIG_POR_DEFECTO,
  HORIZONTES_PILOTO_VALIDOS,
  aLista,
  guardarConfig,
  type ProjectConfig,
} from '../lib/config'
import { encenderPiloto } from '../lib/piloto'

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export async function createProject(formData: FormData): Promise<void> {
  await exigirSesion()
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

  // Mantenimiento cada 6 horas: señal de vida por proyecto sin gastar la CPU de Vercel.
  await upsertSchedule(database, {
    projectId,
    key: 'mantenimiento',
    workflowKey: MAINTENANCE_WORKFLOW.key,
    intervalSeconds: 6 * 3600,
    jitterSeconds: 60,
    priority: 8,
  })

  revalidatePath('/')
}

/** Dispara un latido a mano. En producción lo hace el reloj de la base, solo si hay trabajo. */
export async function runTickNow(): Promise<void> {
  await exigirSesion()
  const deps = await engineDeps()
  await tick(deps, latido({ batch: 10, budgetMs: 20_000 }))
  revalidatePath('/')
}

export async function decideApproval(formData: FormData): Promise<void> {
  await exigirSesion()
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

// ---------------------------------------------------------------------------
// Investigación autónoma
// ---------------------------------------------------------------------------

export async function addSourceAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const projectId = asProjectId(String(formData.get('projectId') ?? ''))
  const slug = String(formData.get('slug') ?? '')
  const uri = String(formData.get('uri') ?? '').trim()
  const label = String(formData.get('label') ?? '').trim()
  const trustTier = Number(formData.get('trustTier') ?? 3)
  const intervalMin = Number(formData.get('intervalMin') ?? 15)
  if (!uri) return

  const database = await db()
  const created = await addSource(database, projectId, {
    uri,
    ...(label ? { label } : {}),
    kind: 'rss',
    trustTier: Math.min(5, Math.max(1, trustTier)),
    intervalS: Math.max(60, intervalMin * 60),
  })

  if (created) {
    await database.withProject(projectId, (sql) =>
      sql.query(
        `insert into events (project_id, kind, severity, actor, summary)
         values ($1, 'source.added', 'info', 'user:alberto', $2)`,
        [projectId, `Fuente añadida: ${label || uri}`],
      ),
    )
  }
  revalidatePath(`/projects/${slug}`)
}

export async function toggleSourceAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const projectId = asProjectId(String(formData.get('projectId') ?? ''))
  const slug = String(formData.get('slug') ?? '')
  const id = String(formData.get('sourceId') ?? '')
  if (!id) return

  const database = await db()
  await database.withProject(projectId, (sql) =>
    sql.query(
      `update sources
          set enabled = not enabled,
              backoff_level = 0, consecutive_empty = 0, next_run_at = now()
        where id = $1`,
      [id],
    ),
  )
  revalidatePath(`/projects/${slug}`)
}

/**
 * Borra una fuente. Lo ya investigado se queda: los hallazgos pierden la
 * referencia (ON DELETE SET NULL) pero no desaparecen, y si eran basura se
 * borran aparte, uno a uno.
 */
export async function deleteSourceAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const projectId = asProjectId(String(formData.get('projectId') ?? ''))
  const slug = String(formData.get('slug') ?? '')
  const id = String(formData.get('sourceId') ?? '')
  if (!id) return

  const database = await db()
  await database.withProject(projectId, async (sql) => {
    const borrada = await sql.maybeOne<{ label: string | null; uri: string }>(
      `delete from sources where id = $1 returning label, uri`,
      [id],
    )
    if (borrada) {
      await sql.query(
        `insert into events (project_id, kind, severity, actor, summary)
         values ($1, 'source.deleted', 'info', 'user:alberto', $2)`,
        [projectId, `Fuente eliminada: ${borrada.label ?? borrada.uri}`],
      )
    }
  })
  revalidatePath(`/projects/${slug}`, 'layout')
}

/** Borra un hallazgo (y, en cascada, las afirmaciones extraídas de él). */
export async function deleteKnowledgeAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const projectId = asProjectId(String(formData.get('projectId') ?? ''))
  const slug = String(formData.get('slug') ?? '')
  const id = String(formData.get('knowledgeId') ?? '')
  if (!id) return

  const database = await db()
  await database.withProject(projectId, (sql) =>
    sql.query(`delete from knowledge_items where id = $1`, [id]),
  )
  revalidatePath(`/projects/${slug}`, 'layout')
}

/**
 * Enciende o apaga la investigación autónoma del proyecto.
 *
 * Encenderla es crear una programación: a partir de ahí el sistema investiga
 * solo, con el ordenador cerrado. Apagarla no borra nada de lo ya investigado.
 */
export async function toggleResearchAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const projectId = asProjectId(String(formData.get('projectId') ?? ''))
  const slug = String(formData.get('slug') ?? '')
  const enable = String(formData.get('enable') ?? '') === 'true'
  const intervalMin = Math.max(60, Number(formData.get('intervalMin') ?? 180))

  const database = await db()
  await upsertSchedule(database, {
    projectId,
    key: 'investigacion',
    workflowKey: RESEARCH_WORKFLOW.key,
    // Con el suelo de `lib/ritmos`: el reloj despierta al servidor 48 veces al día.
    intervalSeconds: ritmoDeInvestigacion(intervalMin * 60),
    jitterSeconds: 30,
    priority: 5,
    enabled: enable,
  })

  await database.withProject(projectId, (sql) =>
    sql.query(
      `insert into events (project_id, kind, severity, actor, summary)
       values ($1, $2, 'info', 'user:alberto', $3)`,
      [
        projectId,
        enable ? 'research.enabled' : 'research.disabled',
        enable
          ? `Investigación autónoma activada, cada ${intervalMin} min`
          : 'Investigación autónoma desactivada',
      ],
    ),
  )
  revalidatePath(`/projects/${slug}`)
}

/** Lanza un ciclo de investigación ahora, sin esperar a la programación. */
export async function researchNowAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const projectId = asProjectId(String(formData.get('projectId') ?? ''))
  const slug = String(formData.get('slug') ?? '')

  const database = await db()
  await database.withProject(projectId, (sql) =>
    sql.query(`update sources set next_run_at = now() where enabled`),
  )
  const { createRun } = await import('@contentos/engine')
  await createRun(database, {
    projectId,
    spec: RESEARCH_WORKFLOW,
    trigger: { type: 'manual', detail: { origin: 'user' } },
    idempotencyKey: `research-manual:${Date.now()}`,
  })
  const deps = await engineDeps()
  await tick(deps, latido({ batch: 10, budgetMs: 30_000 }))
  revalidatePath(`/projects/${slug}`)
}

/**
 * Presets de autonomía.
 *
 * Tres nombres que un humano entiende, traducidos a los niveles por acción que
 * entiende el motor. La traducción vive aquí y no en la interfaz porque es una
 * decisión de política, no de presentación: si mañana cambia lo que significa
 * "asistida", cambia en un sitio.
 *
 * Ojo con "yo controlo todo": investigar se queda en nivel 2 igualmente. Leer
 * fuentes públicas y guardarlas no tiene vuelta atrás que dar, y bajarlo
 * dejaría el sistema sin hacer absolutamente nada — que no es lo que pide
 * quien elige esa opción.
 */
const PRESETS: Record<string, Record<string, number>> = {
  manual: { READ: 2, WRITE: 1, PUBLISH: 0 },
  asistida: { READ: 3, WRITE: 3, PUBLISH: 1 },
  automatica: { READ: 3, WRITE: 3, PUBLISH: 2 },
}

function slugificar(nombre: string): string {
  return nombre
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)
}

/** Crea el proyecto con toda su ficha de una sola vez. */
export async function crearProyectoCompleto(formData: FormData): Promise<void> {
  await exigirSesion()
  const name = String(formData.get('name') ?? '').trim()
  if (!name) return

  const base = slugificar(name)
  if (!SLUG_RE.test(base)) return

  const database = await db()

  // Si el nombre choca, se numera en vez de fallar en silencio. Que "Vacas" ya
  // exista no es motivo para que la pantalla se quede muda.
  let slug = base
  let creado: { id: string } | null = null
  for (let i = 0; i < 20 && !creado; i++) {
    creado = await database.withSystem((sql) =>
      sql.maybeOne<{ id: string }>(
        `insert into projects (slug, name) values ($1, $2)
         on conflict (slug) do nothing returning id`,
        [slug, name],
      ),
    )
    if (!creado) slug = `${base}-${i + 2}`
  }
  if (!creado) return
  const projectId = asProjectId(creado.id)

  const txt = (k: string) => String(formData.get(k) ?? '').trim()
  const intervalo = Number(formData.get('researchInterval') ?? 0)
  const preset = String(formData.get('preset') ?? 'asistida')
  // El checkbox no manda nada cuando está desmarcado: es la única forma segura
  // de distinguirlo de "no vino en el formulario" sin depender de un valor
  // concreto que el HTML podría no mandar igual en todos los navegadores.
  const pilotoAutomatico = formData.get('pilotoAutomatico') !== null
  const horizonteBruto = Number(formData.get('horizonteDias') ?? 7)
  const horizonteDias = (HORIZONTES_PILOTO_VALIDOS as readonly number[]).includes(horizonteBruto)
    ? (horizonteBruto as 1 | 7 | 30)
    : 7

  const config: ProjectConfig = {
    identity: {
      name,
      type: txt('type') || 'otro',
      description: txt('description'),
      goals: txt('goals'),
      audience: txt('audience'),
      market: txt('market'),
      lang: txt('lang') || 'español',
      zonaHoraria: zonaHorariaValida(txt('zonaHoraria'))
        ? txt('zonaHoraria')
        : CONFIG_POR_DEFECTO.identity.zonaHoraria,
    },
    brand: {
      logoUrl: txt('logoUrl'),
      colors: aLista(formData.get('colors')),
      visualStyle: txt('visualStyle'),
      tone: txt('tone'),
    },
    content: {
      topics: aLista(formData.get('topics')),
      bannedTopics: aLista(formData.get('bannedTopics')),
      references: aLista(formData.get('references')),
    },
    voice: {
      forbidden: aLista(formData.get('forbidden')),
      maxHookChars: CONFIG_POR_DEFECTO.voice.maxHookChars,
      lang: txt('lang') || 'español',
    },
    research: { enabled: intervalo > 0, baseIntervalSeconds: intervalo || 3 * 3600 },
    autonomy: PRESETS[preset] ?? PRESETS['asistida']!,
    piloto: { horizonteDias },
  }

  await guardarConfig(projectId, config, 'creación del proyecto')

  await database.withProject(projectId, async (sql) => {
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

  // Mantenimiento desde el minuto cero: da señal de vida por proyecto aunque
  // no haya nada más configurado. `encenderPiloto` lo vuelve a programar más
  // abajo si el piloto queda encendido, y hacerlo dos veces no es un problema:
  // `upsertSchedule` es un upsert.
  await upsertSchedule(database, {
    projectId,
    key: 'mantenimiento',
    workflowKey: MAINTENANCE_WORKFLOW.key,
    intervalSeconds: 6 * 3600,
    jitterSeconds: 60,
    priority: 8,
  })

  if (pilotoAutomatico) {
    // La misma función que el botón «encárgate» y que GINO: plan, avisos,
    // competencia y aprendizaje arrancan ya, con el horizonte elegido en el
    // asistente. La investigación queda gobernada por si hay fuentes —un
    // proyecto recién creado normalmente no tiene ninguna todavía— así que el
    // intervalo del asistente no se usa aquí: no tendría nada que investigar.
    await encenderPiloto(projectId, 'user:alberto', horizonteDias)
  } else if (intervalo > 0) {
    await upsertSchedule(database, {
      projectId,
      key: 'investigacion',
      workflowKey: RESEARCH_WORKFLOW.key,
      intervalSeconds: ritmoDeInvestigacion(intervalo),
      jitterSeconds: 60,
      priority: 5,
    })
  }

  revalidatePath('/')
  redirect(`/projects/${slug}`)
}
