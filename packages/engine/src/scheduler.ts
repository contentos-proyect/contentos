import { asProjectId, isJsonObject, type JsonObject } from '@contentos/core'
import type { Db } from '@contentos/db'
import { createRun, type EngineDeps } from './runner'
import { loadWorkflow } from './workflows'

/**
 * Lo más a menudo que puede repetirse una programación: una vez por hora.
 *
 * Cada vuelta despierta una función de Vercel, y la CPU activa del plan Hobby
 * son 4 horas AL MES. En otro proyecto, un sondeo cada 60 segundos se las comió
 * en pocos días. Investigar cada 10 minutos o mantener cada 15 no aporta nada
 * que no aporte hacerlo cada hora, y cuesta de 4 a 6 veces más. El suelo vive
 * aquí y no en los formularios para que ninguna pantalla, script ni fila vieja
 * pueda saltárselo (ADR-0023).
 */
export const INTERVALO_MINIMO_S = 3600

export const conSuelo = (segundos: number): number =>
  Math.max(INTERVALO_MINIMO_S, Math.round(Number(segundos) || 0))

interface DueSchedule {
  id: string
  project_id: string
  key: string
  workflow_key: string
  payload: JsonObject
  priority: number
  interval_s: number
  jitter_s: number
}

export interface ScheduleTickResult {
  runsCreated: number
  skippedMissingWorkflow: string[]
}

/**
 * Crea ejecuciones para las programaciones vencidas.
 *
 * La consulta mira solo `next_run_at <= now()`, no todas las programaciones.
 * Con un índice parcial, el coste del latido no crece con el número de
 * proyectos dormidos.
 */
export async function runDueSchedules(
  deps: EngineDeps,
  now = new Date(),
  random: () => number = Math.random,
): Promise<ScheduleTickResult> {
  const { db } = deps
  const due = await db.withSystem((sql) =>
    sql.query<DueSchedule>(
      // Un proyecto en pausa (o archivado) no genera ejecuciones, y tampoco se
      // le toca `next_run_at`: al reanudarlo, cada programación vencida dispara
      // UNA vez y el proyecto vuelve a trabajar enseguida. Reprogramarlas
      // mientras está parado sería peor de las dos maneras: o se pierden las
      // vueltas, o al volver saltan todas juntas.
      `select s.id, s.project_id, s.key, s.workflow_key, s.payload, s.priority,
              s.interval_s, s.jitter_s
         from schedules s
         join projects p on p.id = s.project_id
        where s.enabled and s.next_run_at <= now() and p.status = 'active'
        order by s.next_run_at asc
        limit 100`,
    ),
  )

  let runsCreated = 0
  const skippedMissingWorkflow: string[] = []

  for (const s of due) {
    const projectId = asProjectId(s.project_id)
    // Las filas guardadas antes del suelo también lo respetan.
    const intervalo = conSuelo(s.interval_s)

    // Se reprograma ANTES de crear el run: si la creación falla, la
    // programación no se queda en bucle disparando cada segundo.
    const jitterMs = Math.round(random() * s.jitter_s * 1000)
    const next = new Date(now.getTime() + intervalo * 1000 + jitterMs)
    await db.withProject(projectId, (sql) =>
      sql.query(`update schedules set next_run_at = $2, last_run_at = now() where id = $1`, [
        s.id,
        next,
      ]),
    )

    const spec = await loadWorkflow(db, projectId, s.workflow_key)
    if (!spec) {
      skippedMissingWorkflow.push(`${s.key} → ${s.workflow_key}`)
      continue
    }

    const created = await createRun(db, {
      projectId,
      spec,
      trigger: { type: 'schedule', detail: { scheduleKey: s.key, origin: 'schedule' } },
      input: isJsonObject(s.payload) ? s.payload : {},
      priority: s.priority,
      // Una ejecución por programación y por ventana: si el tick se repite,
      // no se duplica el trabajo.
      idempotencyKey: `schedule:${s.key}:${Math.floor(now.getTime() / (intervalo * 1000))}`,
    })
    if (created) runsCreated++
  }

  return { runsCreated, skippedMissingWorkflow }
}

export interface UpsertScheduleOptions {
  projectId: ReturnType<typeof asProjectId>
  key: string
  workflowKey: string
  /** Por debajo de `INTERVALO_MINIMO_S` se guarda el mínimo. */
  intervalSeconds: number
  jitterSeconds?: number
  priority?: number
  payload?: JsonObject
  enabled?: boolean
  firstRunAt?: Date
}

export async function upsertSchedule(db: Db, opts: UpsertScheduleOptions): Promise<void> {
  await db.withProject(opts.projectId, (sql) =>
    sql.query(
      `insert into schedules (project_id, key, workflow_key, interval_s, jitter_s, priority, payload, enabled, next_run_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8, coalesce($9, now()))
       on conflict (project_id, key) do update
          set workflow_key = excluded.workflow_key,
              interval_s   = excluded.interval_s,
              jitter_s     = excluded.jitter_s,
              priority     = excluded.priority,
              payload      = excluded.payload,
              enabled      = excluded.enabled`,
      [
        opts.projectId,
        opts.key,
        opts.workflowKey,
        conSuelo(opts.intervalSeconds),
        opts.jitterSeconds ?? 0,
        opts.priority ?? 5,
        JSON.stringify(opts.payload ?? {}),
        opts.enabled ?? true,
        opts.firstRunAt ?? null,
      ],
    ),
  )
}
