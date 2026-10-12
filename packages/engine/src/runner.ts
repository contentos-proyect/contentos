import { isDeepStrictEqual } from 'node:util'
import { randomUUID } from 'node:crypto'
import {
  ContentOsError,
  DEFAULT_POLICY,
  authorize,
  asRunId,
  computeReady,
  computeUnreachable,
  deriveRunStatus,
  isJsonObject,
  parseWorkflowSpec,
  toStepError,
  type AutonomyLevel,
  type AutonomyPolicy,
  type JsonObject,
  type JsonValue,
  type Logger,
  type Origin,
  type ProjectId,
  type RunId,
  type RunTrigger,
  type StepStatus,
  type WorkflowSpec,
} from '@contentos/core'
import { createProjectScope } from '@contentos/core/internal'
import type { Db, Sql } from '@contentos/db'
import { recordIntegration } from './health'
import { acquireLock, releaseLock } from './locks'
import type { HandlerRegistry } from './registry'
import {
  capabilitiesForStep,
  emitEvent,
  nullLogger,
  recordCost,
  scopedDb,
  type CostEntry,
  type StepContext,
} from './context'
import { ack, deferJob, enqueue, fail, type LeasedJob } from './queue'

export interface EngineDeps {
  db: Db
  registry: HandlerRegistry
  logger?: Logger
  worker?: string
  policy?: AutonomyPolicy
}

export interface CreateRunOptions {
  projectId: ProjectId
  spec: WorkflowSpec
  trigger: RunTrigger
  input?: JsonObject
  priority?: number
  idempotencyKey?: string
}

export interface StepJobPayload extends JsonObject {
  kind: 'step'
  runId: string
  stepKey: string
}

function isStepJob(payload: JsonObject): payload is StepJobPayload {
  return payload['kind'] === 'step' && typeof payload['runId'] === 'string'
}

/** El origen de una ejecución determina cuánta autonomía se le concede (ADR-0009). */
function originOf(trigger: RunTrigger): Origin {
  const declared = isJsonObject(trigger['detail']) ? trigger['detail']['origin'] : undefined
  if (declared === 'untrusted' || declared === 'user' || declared === 'schedule') return declared
  return trigger.type === 'manual' ? 'user' : trigger.type === 'schedule' ? 'schedule' : 'system'
}

export async function createRun(db: Db, opts: CreateRunOptions): Promise<RunId | null> {
  const runId = await db.withProject(opts.projectId, (sql) => insertRun(sql, opts))
  if (runId) await advanceRun(db, opts.projectId, runId)
  return runId
}

async function insertRun(sql: Sql, opts: CreateRunOptions): Promise<RunId | null> {
  const spec = opts.spec
  const run = await sql.maybeOne<{ id: string }>(
    `insert into runs (project_id, workflow_key, workflow_version, spec, trigger, priority, idempotency_key, status)
       values ($1,$2,$3,$4,$5,$6,$7,'pending')
       on conflict do nothing
       returning id`,
    [
      opts.projectId,
      spec.key,
      spec.version,
      JSON.stringify(spec),
      JSON.stringify({ ...opts.trigger, input: opts.input ?? {} }),
      opts.priority ?? 5,
      opts.idempotencyKey ?? null,
    ],
  )
  if (!run) return null // colisión de idempotencia: ya existe ese run

  for (const step of spec.steps) {
    await sql.query(
      `insert into run_steps (run_id, project_id, step_key, uses, lane, priority, max_attempts)
         values ($1,$2,$3,$4,$5,$6,$7)`,
      [run.id, opts.projectId, step.key, step.uses, step.lane, step.priority, step.retries + 1],
    )
  }
  return asRunId(run.id)
}

/** Lote atómico, limitado y repetible. No ejecuta los pasos ni publica. */
export async function createRunBatch(db: Db, items: CreateRunOptions[]): Promise<RunId[]> {
  const first = items[0]
  if (
    !first ||
    items.length > 5 ||
    items.some(
      (o) => o.projectId !== first.projectId || o.spec.key !== first.spec.key || !o.idempotencyKey,
    ) ||
    new Set(items.map((o) => o.idempotencyKey)).size !== items.length
  ) {
    throw new Error('El lote debe tener entre uno y cinco encargos del mismo proyecto y flujo')
  }
  const lockKey = `batch:${first.projectId}:${first.spec.key}`
  const holder = randomUUID()
  if (!(await acquireLock(db, lockKey, holder, 60)))
    throw new Error('Otro lote se está guardando. Vuelve a enviar el mismo encargo')
  let ids: RunId[]
  try {
    ids = await db.withProject(first.projectId, async (sql) => {
      const project = await sql.maybeOne<{ status: string }>(
        'select status from projects where id=$1',
        [first.projectId],
      )
      if (project?.status !== 'active') throw new Error('Reanuda el proyecto antes de crear vídeos')
      const existing = await sql.query<{
        id: string
        idempotency_key: string
        trigger: JsonObject
        workflow_key: string
      }>(
        'select id, idempotency_key, trigger, workflow_key from runs where idempotency_key = any($1::text[])',
        [items.map((o) => o.idempotencyKey)],
      )
      for (const row of existing) {
        const item = items.find((o) => o.idempotencyKey === row.idempotency_key)!
        if (
          row.workflow_key !== item.spec.key ||
          !isDeepStrictEqual(row.trigger['input'], item.input ?? {})
        )
          throw new Error('Este encargo ya fue enviado con otras opciones. Inicia uno nuevo')
      }
      const active = await sql.one<{ n: string }>(
        `select count(*)::text as n from runs where workflow_key=$1
        and status not in ('succeeded','failed','cancelled')`,
        [first.spec.key],
      )
      if (Number(active.n) + items.length - existing.length > 20) {
        throw new Error('Hay veinte encargos pendientes. Espera a que terminen antes de añadir más')
      }
      const result: RunId[] = []
      for (const item of items) {
        const prev = existing.find((r) => r.idempotency_key === item.idempotencyKey)
        const id = prev ? asRunId(prev.id) : await insertRun(sql, item)
        if (!id) throw new Error('No se pudo guardar el lote completo')
        result.push(id)
      }
      return result
    })
  } finally {
    await releaseLock(db, lockKey, holder)
  }
  for (const id of ids) await advanceRun(db, first.projectId, id)
  return ids
}

interface RunRow {
  id: string
  spec: unknown
  trigger: JsonObject
  status: string
  priority: number
  cancel_requested: boolean
}

/**
 * Hace avanzar el grafo: marca listos los pasos cuyas dependencias se cumplieron
 * y los encola; marca saltados los que ya no pueden ejecutarse; actualiza el
 * estado del run.
 *
 * Es idempotente a propósito: llamarla dos veces no encola dos veces, porque
 * solo actúa sobre pasos en estado `pending`.
 */
export async function advanceRun(db: Db, projectId: ProjectId, runId: RunId): Promise<void> {
  await db.withProject(projectId, async (sql) => {
    const run = await sql.maybeOne<RunRow>(
      `select id, spec, trigger, status, priority, cancel_requested from runs where id = $1`,
      [runId],
    )
    if (!run) return
    if (['succeeded', 'failed', 'cancelled'].includes(run.status)) return

    const spec = parseWorkflowSpec(run.spec)
    const stepRows = await sql.query<{ step_key: string; status: StepStatus }>(
      `select step_key, status from run_steps where run_id = $1`,
      [runId],
    )
    const statuses = Object.fromEntries(stepRows.map((r) => [r.step_key, r.status]))

    if (run.cancel_requested) {
      // No se mata un paso en vuelo: se le deja terminar y no se lanza el
      // siguiente. Matar un render a la mitad deja archivos huérfanos.
      await sql.query(
        `update run_steps set status = 'cancelled', finished_at = now()
          where run_id = $1 and status in ('pending','ready')`,
        [runId],
      )
      await sql.query(
        `update jobs set state = 'done', finished_at = now()
          where project_id = $1 and state = 'ready' and payload->>'runId' = $2`,
        [projectId, runId],
      )
      await sql.query(`update runs set status = 'cancelled', finished_at = now() where id = $1`, [
        runId,
      ])
      return
    }

    for (const key of computeUnreachable(spec, statuses)) {
      await sql.query(
        `update run_steps set status = 'skipped', finished_at = now()
          where run_id = $1 and step_key = $2 and status = 'pending'`,
        [runId, key],
      )
      statuses[key] = 'skipped'
    }

    for (const key of computeReady(spec, statuses)) {
      const step = spec.steps.find((s) => s.key === key)
      if (!step) continue
      const updated = await sql.query(
        `update run_steps set status = 'ready'
          where run_id = $1 and step_key = $2 and status = 'pending'
        returning id`,
        [runId, key],
      )
      if (updated.length === 0) continue // otra transacción se adelantó

      await enqueue(sql, {
        projectId,
        queue: step.lane,
        priority: step.priority,
        maxAttempts: step.retries + 1,
        payload: { kind: 'step', runId, stepKey: key } satisfies StepJobPayload,
        // Una clave por intento del paso: reencolar el mismo paso tras un
        // reintento no choca, pero un avance duplicado sí.
        idempotencyKey: `step:${runId}:${key}`,
      })
      statuses[key] = 'ready'
    }

    const next = deriveRunStatus(spec, statuses)
    await sql.query(
      `update runs
          set status = $2,
              started_at = coalesce(started_at, case when $2 <> 'pending' then now() end),
              finished_at = case when $2 in ('succeeded','failed','cancelled') then now() else null end
        where id = $1`,
      [runId, next],
    )
  })
}

interface StepRow {
  id: string
  status: StepStatus
  attempt: number
  max_attempts: number
}

export type ExecuteOutcome =
  | { kind: 'succeeded'; output: JsonValue }
  | { kind: 'failed'; error: ContentOsError }
  | { kind: 'retry'; error: ContentOsError }
  | { kind: 'awaiting_approval'; reason: string }
  | { kind: 'skipped'; reason: string }
  /** Ver `StepContext.deferUntil`: ni éxito ni fallo, una cita para más tarde. */
  | { kind: 'deferred'; until: Date }

/**
 * Ejecuta un paso. Tres fases con una razón de ser:
 *
 *   A. transacción corta  → reservar el paso y leer lo que necesita
 *   B. SIN transacción    → el trabajo real, que puede durar minutos
 *   C. transacción corta  → persistir el resultado y avanzar el grafo
 *
 * Mantener una transacción abierta durante B bloquearía filas y agotaría el
 * pool en cuanto un render se alargue.
 */
/**
 * La política con los niveles que el proyecto eligió en Ajustes.
 *
 * Ajustes guardaba `autonomy` en la configuración y nadie la leía: el motor
 * decidía siempre con los niveles por defecto, así que subir PUBLISH a 2 en la
 * pantalla no cambiaba nada. Un control que no controla es peor que no tenerlo,
 * porque quien lo toca cree que ha decidido algo.
 *
 * Solo entran READ, WRITE y PUBLISH, que son los que la pantalla deja tocar, y
 * solo valores enteros de 0 a 3. Lo demás sigue igual de cerrado aunque alguien
 * escriba otra cosa en la base: `authorize` mantiene el techo de cada capacidad,
 * las tres irreversibles siempre paran, y un origen no confiable vuelve a nivel
 * 0 diga lo que diga esto.
 */
async function politicaDelProyecto(
  db: Db,
  projectId: ProjectId,
  base: AutonomyPolicy,
): Promise<AutonomyPolicy> {
  const fila = await db.withProject(projectId, (sql) =>
    sql.maybeOne<{ autonomy: unknown }>(
      `select config->'autonomy' as autonomy from project_config limit 1`,
    ),
  )
  const elegido = fila?.autonomy
  if (!elegido || typeof elegido !== 'object') return base
  const levels = { ...base.levels }
  for (const cap of ['READ', 'WRITE', 'PUBLISH'] as const) {
    const v = (elegido as Record<string, unknown>)[cap]
    if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 3) {
      levels[cap] = { level: v as AutonomyLevel, streak: base.levels[cap]?.streak ?? 0 }
    }
  }
  return { ...base, levels }
}

export async function executeStep(deps: EngineDeps, job: LeasedJob): Promise<ExecuteOutcome> {
  const { db, registry } = deps
  const logger = deps.logger ?? nullLogger
  if (!isStepJob(job.payload)) {
    return {
      kind: 'failed',
      error: new ContentOsError('Payload de trabajo no reconocido', { class: 'terminal' }),
    }
  }
  const runId = asRunId(job.payload.runId)
  const stepKey = job.payload.stepKey

  // ---- Fase A ----
  const prepared = await db.withProject(job.projectId, async (sql) => {
    const run = await sql.maybeOne<RunRow>(
      `select id, spec, trigger, status, priority, cancel_requested from runs where id = $1`,
      [runId],
    )
    if (!run) return null
    if (run.cancel_requested || run.status === 'cancelled') return { cancelled: true as const }

    const step = await sql.maybeOne<StepRow>(
      `select id, status, attempt, max_attempts from run_steps where run_id = $1 and step_key = $2`,
      [runId, stepKey],
    )
    if (!step || step.status !== 'ready') return { stale: true as const }

    // ¿Ya hay una autorización concedida para este paso? Si la hay, el guardián
    // de política no vuelve a preguntar: sin esto, un paso aprobado vuelve a
    // pedir permiso al reanudarse y entra en bucle.
    const aprobado = await sql.maybeOne<{ id: string }>(
      `select id from approvals where step_id = $1 and status = 'approved' limit 1`,
      [step.id],
    )

    const spec = parseWorkflowSpec(run.spec)
    const specStep = spec.steps.find((s) => s.key === stepKey)
    if (!specStep) return { stale: true as const }

    const deps_ = specStep.needs
    const outputs: Record<string, JsonValue> = {}
    if (deps_.length > 0) {
      const rows = await sql.query<{ step_key: string; output: JsonValue }>(
        `select step_key, output from run_steps where run_id = $1 and step_key = any($2::text[])`,
        [runId, deps_],
      )
      for (const r of rows) outputs[r.step_key] = r.output
    }

    await sql.query(
      `update run_steps
          set status = 'running', attempt = $3, started_at = coalesce(started_at, now()),
              lease_until = now() + make_interval(secs => $4::int), locked_by = $5
        where id = $1 and run_id = $2`,
      [step.id, runId, job.attempts, specStep.timeoutS, deps.worker ?? 'worker'],
    )

    return {
      stepId: step.id,
      spec,
      specStep,
      outputs,
      trigger: run.trigger as unknown as RunTrigger,
      priority: run.priority,
      preAprobado: aprobado !== null,
    }
  })

  if (!prepared) return { kind: 'skipped', reason: 'el run ya no existe' }
  if ('cancelled' in prepared) {
    // Materializa la cancelación: sin esto el run se queda en 'running' para
    // siempre porque nadie recorre el grafo tras marcar cancel_requested.
    await advanceRun(db, job.projectId, runId)
    return { kind: 'skipped', reason: 'run cancelado' }
  }
  if ('stale' in prepared) return { kind: 'skipped', reason: 'el paso ya no estaba listo' }

  const { stepId, specStep, outputs, trigger, preAprobado } = prepared

  // Resolver el handler PUEDE fallar: un spec que referencia un `uses` que
  // este worker no registra. Tiene que fallar como el paso, no como el tick.
  //
  // Sin este try, la excepción sube hasta matar el latido entero y el trabajo
  // se queda con su lease puesto: un solo paso irresoluble bloquea el proyecto
  // hasta que vence el lease, y vuelve a tumbarlo en el siguiente intento.
  // Es el clásico mensaje envenenado.
  let definition: ReturnType<HandlerRegistry['get']>
  try {
    definition = registry.get(specStep.uses)
  } catch (err) {
    const error = toStepError(err)
    await db.withProject(job.projectId, async (sql) => {
      await sql.query(
        `update run_steps set status = 'failed', error = $2, lease_until = null, finished_at = now()
          where id = $1`,
        [stepId, JSON.stringify(error.toShape())],
      )
    })
    await advanceRun(db, job.projectId, runId)
    return { kind: 'failed', error }
  }

  const capability = specStep.capability ?? definition.capability

  const scope = createProjectScope({
    projectId: job.projectId,
    capabilities: capabilitiesForStep(capability),
    runId,
    stepId: stepId as never,
    actor: `step:${specStep.uses}`,
  })

  // ---- Política: lo irreversible para aquí ----
  if (capability && !preAprobado) {
    const decision = authorize(
      {
        action: specStep.uses,
        capability,
        scope,
        originChain: [originOf(trigger)],
        payload: (specStep.with ?? {}) as JsonObject,
      },
      await politicaDelProyecto(db, job.projectId, deps.policy ?? DEFAULT_POLICY),
    )
    if (decision.kind !== 'allow') {
      await db.withProject(job.projectId, async (sql) => {
        await sql.query(
          `update run_steps set status = 'awaiting_approval', lease_until = null where id = $1`,
          [stepId],
        )
        if (decision.kind === 'require_approval') {
          await sql.query(
            `insert into approvals (project_id, action, capability, payload, reason, run_id, step_id, expires_at)
             values ($1,$2,$3,$4,$5,$6,$7, now() + make_interval(secs => $8::int))`,
            [
              job.projectId,
              specStep.uses,
              capability,
              JSON.stringify(specStep.with ?? {}),
              decision.reason,
              runId,
              stepId,
              Math.round(decision.expiresInMs / 1000),
            ],
          )
        }
        await emitEvent(sql, scope, {
          kind: decision.kind === 'deny' ? 'policy.denied' : 'approval.requested',
          severity: decision.kind === 'deny' ? 'error' : 'info',
          summary: `${specStep.uses}: ${decision.reason}`,
          subjectType: 'run_step',
          subjectId: stepId,
        })
      })
      await advanceRun(db, job.projectId, runId)
      return { kind: 'awaiting_approval', reason: decision.reason }
    }
  }

  // ---- Fase B: el trabajo real, fuera de transacción ----
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), specStep.timeoutS * 1000)
  const started = Date.now()
  const sdb = scopedDb(db, job.projectId)

  // Se queda con la fecha más próxima si el handler llama a `deferUntil` más
  // de una vez: aplazar "hasta lo primero que toque" es lo único que tiene
  // sentido cuando hay varias citas pendientes.
  let diferidoHasta: Date | null = null

  const ctx: StepContext = {
    scope,
    db: sdb,
    input: isJsonObject(trigger['input'] as JsonValue) ? (trigger['input'] as JsonObject) : {},
    outputs,
    params: (specStep.with ?? {}) as JsonObject,
    emit: (event) => sdb.run((sql) => emitEvent(sql, scope, event)),
    spend: (entry: CostEntry) => sdb.run((sql) => recordCost(sql, scope, entry, specStep.uses)),
    logger: logger.child({ runId, stepKey }),
    signal: controller.signal,
    deferUntil: (cuando) => {
      if (!diferidoHasta || cuando < diferidoHasta) diferidoHasta = cuando
    },
  }

  let output: JsonValue
  try {
    output = await definition.handler(ctx)
    await sdb.run((sql) => recordIntegration(sql, specStep.uses, job.projectId, output))
  } catch (err) {
    clearTimeout(timer)
    const error = controller.signal.aborted
      ? new ContentOsError(`El paso "${stepKey}" superó su timeout de ${specStep.timeoutS}s`, {
          class: 'retryable',
        })
      : toStepError(err)

    const agotado = job.attempts >= job.maxAttempts
    await sdb.run((sql) =>
      recordIntegration(sql, specStep.uses, job.projectId, null, error.message),
    )
    const reintentable = error.isRetryable && !agotado

    await db.withProject(job.projectId, async (sql) => {
      await sql.query(
        `update run_steps
            set status = $2, error = $3, lease_until = null,
                finished_at = case when $2 = 'failed' then now() else null end,
                duration_ms = $4
          where id = $1`,
        [
          stepId,
          reintentable ? 'ready' : 'failed',
          JSON.stringify(error.toShape()),
          Date.now() - started,
        ],
      )
      await emitEvent(sql, scope, {
        kind: reintentable ? 'step.retry' : 'step.failed',
        severity: reintentable ? 'warn' : 'error',
        summary: `${stepKey}: ${error.message}`,
        data: error.toShape(),
        subjectType: 'run_step',
        subjectId: stepId,
      })
    })
    if (!reintentable) await advanceRun(db, job.projectId, runId)
    return reintentable ? { kind: 'retry', error } : { kind: 'failed', error }
  }
  clearTimeout(timer)

  // El paso pidió una cita, no terminó. Vuelve a 'ready' —no a 'succeeded'— y
  // ni su salida ni el grafo del run se tocan: a ojos del run este paso sigue
  // sin acabar, que es justo lo que es. Ver `StepContext.deferUntil`.
  if (diferidoHasta) {
    await db.withProject(job.projectId, async (sql) => {
      await sql.query(`update run_steps set status = 'ready', lease_until = null where id = $1`, [
        stepId,
      ])
    })
    return { kind: 'deferred', until: diferidoHasta }
  }

  // ---- Fase C ----
  await db.withProject(job.projectId, async (sql) => {
    await sql.query(
      `update run_steps
          set status = 'succeeded', output = $2, finished_at = now(),
              duration_ms = $3, lease_until = null, error = null
        where id = $1`,
      [stepId, JSON.stringify(output ?? null), Date.now() - started],
    )
  })
  await advanceRun(db, job.projectId, runId)
  return { kind: 'succeeded', output }
}

/** Procesa un trabajo de principio a fin, incluido su acuse o su reintento. */
export async function processJob(deps: EngineDeps, job: LeasedJob): Promise<ExecuteOutcome> {
  const outcome = await executeStep(deps, job)
  if (outcome.kind === 'retry') {
    await fail(deps.db, job, outcome.error)
  } else if (outcome.kind === 'failed') {
    await fail(deps.db, job, outcome.error)
  } else if (outcome.kind === 'deferred') {
    await deferJob(deps.db, job, outcome.until)
  } else {
    await ack(deps.db, job)
  }
  return outcome
}

/**
 * Reanuda un paso que estaba esperando aprobación.
 *
 * La reanudación no reejecuta nada previo: los pasos ya completados conservan
 * su salida y se saltan. Esa es la memoización que hace gratis la reanudación.
 */
export async function resumeApprovedStep(
  db: Db,
  projectId: ProjectId,
  approvalId: string,
): Promise<boolean> {
  const resumed = await db.withProject(projectId, async (sql: Sql) => {
    const approval = await sql.maybeOne<{ run_id: string; step_id: string; status: string }>(
      `select run_id, step_id, status from approvals where id = $1`,
      [approvalId],
    )
    if (!approval || approval.status !== 'approved') return null

    const step = await sql.maybeOne<{ step_key: string; lane: string; priority: number }>(
      `update run_steps set status = 'ready'
        where id = $1 and status = 'awaiting_approval'
      returning step_key, lane, priority`,
      [approval.step_id],
    )
    if (!step) return null

    await enqueue(sql, {
      projectId,
      queue: step.lane,
      priority: step.priority,
      payload: { kind: 'step', runId: approval.run_id, stepKey: step.step_key },
      idempotencyKey: `step:${approval.run_id}:${step.step_key}:approved`,
    })
    return approval.run_id
  })

  if (resumed) await advanceRun(db, projectId, asRunId(resumed))
  return resumed !== null
}

/**
 * Cierra un paso cuya aprobación se rechazó.
 *
 * Decir que sí y decir que no no eran simétricos. El sí reanudaba el paso; el
 * no solo escribía la fila de `approvals` y ahí se acababa: el paso seguía en
 * `awaiting_approval` y el run seguía "esperándote", para siempre, porque nadie
 * vuelve a preguntar por una aprobación ya decidida. En la bandeja
 * desaparecía —solo lista las pendientes—, así que desde fuera parecía
 * resuelto. No lo estaba.
 *
 * Se cancela, no se falla. No se rompió nada: se decidió que no. Y se cancela
 * el paso y no solo la aprobación porque es el paso el que tiene el trabajo
 * reservado; dejarlo vivo es dejar abierta la puerta por la que ese trabajo
 * puede volver a intentarse.
 *
 * Devuelve la ejecución afectada para que quien llame pueda recoger lo suyo:
 * el motor sabe cancelar un run, pero no sabe que ese run tenía envíos escritos
 * esperando. Eso es asunto del dominio y se limpia fuera (`cancelarEnviosDeEjecucion`).
 */
export async function cancelRejectedStep(
  db: Db,
  projectId: ProjectId,
  approvalId: string,
): Promise<RunId | null> {
  const cancelado = await db.withProject(projectId, async (sql: Sql) => {
    const approval = await sql.maybeOne<{
      run_id: string | null
      step_id: string | null
      status: string
    }>(`select run_id, step_id, status from approvals where id = $1`, [approvalId])
    if (!approval || approval.status !== 'rejected') return null

    if (approval.step_id) {
      await sql.query(
        `update run_steps set status = 'cancelled', finished_at = now()
          where id = $1 and status = 'awaiting_approval'`,
        [approval.step_id],
      )
    }
    return approval.run_id
  })

  if (!cancelado) return null
  const runId = asRunId(cancelado)
  await advanceRun(db, projectId, runId)
  return runId
}
