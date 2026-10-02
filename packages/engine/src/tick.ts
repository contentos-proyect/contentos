import { dispatchHeavy, HEAVY_LANE, type DispatchReport, type HeavyDispatcher } from './heavy'
import { acquireLock, heartbeat, releaseLock } from './locks'
import { claim, reapExpiredJobs, type LeasedJob } from './queue'
import {
  cancelRejectedApprovals,
  expireApprovals,
  processCancellations,
  reapExpiredSteps,
  repairStalledRuns,
  resumeDecidedApprovals,
} from './reaper'
import { processJob, type EngineDeps } from './runner'
import { runDueSchedules } from './scheduler'
import { recoverDeadJobs } from './recovery'

export interface TickOptions {
  worker?: string
  /** Carriles a drenar en este tick. El pesado se drena en otro proceso. */
  lanes?: string[]
  batch?: number
  leaseSeconds?: number
  concurrencyPerProject?: number
  lockTtlSeconds?: number
  /** Presupuesto de tiempo del tick. Debe caber holgado en el límite de la función. */
  budgetMs?: number
  /**
   * Quién despierta al drenador del carril pesado.
   *
   * El latido barato no PUEDE hacer el trabajo largo, pero sí es el único que
   * mira la cola cada minuto. Así que es quien avisa.
   */
  heavy?: {
    dispatcher: HeavyDispatcher
    lane?: string
    minIntervalS?: number
  }
}

export interface TickReport {
  scheduling: boolean
  runsCreated: number
  workflowsMissing: string[]
  jobsReaped: number
  stepsReaped: number
  approvalsExpired: number
  cancellations: number
  approvalsResumed: number
  approvalsRejected: number
  runsRepaired: number
  jobsRecovered: number
  processed: number
  succeeded: number
  failed: number
  retried: number
  awaitingApproval: number
  /** Pasos que pidieron una cita en vez de terminar. Ver `StepContext.deferUntil`. */
  deferred: number
  durationMs: number
  heavyDispatch?: DispatchReport
}

const TICK_LOCK = 'tick'

/**
 * El latido.
 *
 * Corto y acotado a propósito: NUNCA hace el trabajo, solo lo reparte y drena
 * un lote. Si el tick tardara tanto como el trabajo que despacha, un render
 * largo bloquearía la programación de todo lo demás.
 */
export async function tick(deps: EngineDeps, opts: TickOptions = {}): Promise<TickReport> {
  const started = Date.now()
  const worker = opts.worker ?? deps.worker ?? 'worker'
  const lanes = opts.lanes ?? ['inline']
  const budgetMs = opts.budgetMs ?? 45_000

  const report: TickReport = {
    scheduling: false,
    runsCreated: 0,
    workflowsMissing: [],
    jobsReaped: 0,
    stepsReaped: 0,
    approvalsExpired: 0,
    cancellations: 0,
    approvalsResumed: 0,
    approvalsRejected: 0,
    runsRepaired: 0,
    jobsRecovered: 0,
    processed: 0,
    succeeded: 0,
    failed: 0,
    retried: 0,
    awaitingApproval: 0,
    deferred: 0,
    durationMs: 0,
  }

  const carrilPesado = opts.heavy?.lane ?? HEAVY_LANE
  const avisaAlPesado = !!opts.heavy && !lanes.includes(carrilPesado)
  const avisarPesado = (): Promise<DispatchReport> =>
    dispatchHeavy(deps.db, opts.heavy!.dispatcher, {
      lane: carrilPesado,
      ...(opts.heavy!.minIntervalS !== undefined ? { minIntervalS: opts.heavy!.minIntervalS } : {}),
    })

  // Fase de programación: exclusiva. Dos ticks solapados crearían ejecuciones
  // duplicadas y reprogramarían dos veces.
  const owned = await acquireLock(deps.db, TICK_LOCK, worker, opts.lockTtlSeconds ?? 55)
  if (owned) {
    report.scheduling = true
    try {
      report.jobsReaped = await reapExpiredJobs(deps.db)
      report.stepsReaped = await reapExpiredSteps(deps.db)
      report.approvalsExpired = await expireApprovals(deps.db)
      report.cancellations = await processCancellations(deps.db)
      report.approvalsResumed = await resumeDecidedApprovals(deps.db)
      report.approvalsRejected = await cancelRejectedApprovals(deps.db)

      const scheduled = await runDueSchedules(deps)
      report.runsCreated = scheduled.runsCreated
      report.workflowsMissing = scheduled.skippedMissingWorkflow

      report.runsRepaired = await repairStalledRuns(deps.db)
      report.jobsRecovered = await recoverDeadJobs(deps.db)

      // Se avisa desde DENTRO del cerrojo, y solo si este tick no está
      // drenando ya el carril pesado. Sin el cerrojo, varios latidos
      // simultáneos encenderían varias máquinas para la misma cola; sin la
      // segunda condición, el propio corredor se despertaría a sí mismo.
      if (avisaAlPesado) report.heavyDispatch = await avisarPesado()
    } finally {
      await releaseLock(deps.db, TICK_LOCK, worker)
    }
  }

  // Drenaje: sin cerrojo. `FOR UPDATE SKIP LOCKED` hace que varios drenadores
  // simultáneos sean seguros, así que un tick que no consiguió el cerrojo
  // todavía puede aportar trabajo útil en vez de irse de vacío.
  for (const lane of lanes) {
    while (Date.now() - started < budgetMs) {
      const jobs = await claim(deps.db, {
        queue: lane,
        batch: opts.batch ?? 5,
        leaseSeconds: opts.leaseSeconds ?? 120,
        worker,
        concurrencyPerProject: opts.concurrencyPerProject ?? 2,
      })
      if (jobs.length === 0) break
      await Promise.all(jobs.map((job) => runOne(deps, job, report)))
    }
  }

  // Segunda mirada al carril pesado, DESPUÉS de drenar. El aviso de arriba se
  // decide antes de procesar nada, así que un paso normal que termina aquí y
  // deja listo uno pesado —un guion que ya es timeline deja su render en
  // cola— no despertaba a nadie: esperaba al siguiente latido, y el reloj
  // solo llama por trabajo pesado una vez por hora (0014). Visto en
  // producción el 29/09/2026. Mismo cerrojo que arriba, por la misma razón;
  // si otro latido lo tiene ahora, se deja: su propia segunda mirada o el
  // latido siguiente verán el mismo trabajo en cola.
  if (avisaAlPesado && report.processed > 0 && !report.heavyDispatch?.dispatched) {
    if (await acquireLock(deps.db, TICK_LOCK, worker, opts.lockTtlSeconds ?? 55)) {
      try {
        report.heavyDispatch = await avisarPesado()
      } finally {
        await releaseLock(deps.db, TICK_LOCK, worker)
      }
    }
  }

  report.durationMs = Date.now() - started
  await heartbeat(deps.db, TICK_LOCK, {
    worker,
    processed: report.processed,
    runsCreated: report.runsCreated,
    durationMs: report.durationMs,
  })
  return report
}

async function runOne(deps: EngineDeps, job: LeasedJob, report: TickReport): Promise<void> {
  report.processed++
  const outcome = await processJob(deps, job)
  switch (outcome.kind) {
    case 'succeeded':
      report.succeeded++
      break
    case 'failed':
      report.failed++
      break
    case 'retry':
      report.retried++
      break
    case 'awaiting_approval':
      report.awaitingApproval++
      break
    case 'deferred':
      report.deferred++
      break
    case 'skipped':
      break
  }
}
