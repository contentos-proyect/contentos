import { acquireLock, heartbeat, releaseLock } from './locks.js'
import { claim, reapExpiredJobs, type LeasedJob } from './queue.js'
import {
  expireApprovals,
  processCancellations,
  reapExpiredSteps,
  repairStalledRuns,
} from './reaper.js'
import { processJob, type EngineDeps } from './runner.js'
import { runDueSchedules } from './scheduler.js'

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
}

export interface TickReport {
  scheduling: boolean
  runsCreated: number
  workflowsMissing: string[]
  jobsReaped: number
  stepsReaped: number
  approvalsExpired: number
  cancellations: number
  runsRepaired: number
  processed: number
  succeeded: number
  failed: number
  retried: number
  awaitingApproval: number
  durationMs: number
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
    runsRepaired: 0,
    processed: 0,
    succeeded: 0,
    failed: 0,
    retried: 0,
    awaitingApproval: 0,
    durationMs: 0,
  }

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

      const scheduled = await runDueSchedules(deps)
      report.runsCreated = scheduled.runsCreated
      report.workflowsMissing = scheduled.skippedMissingWorkflow

      report.runsRepaired = await repairStalledRuns(deps.db)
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
    case 'skipped':
      break
  }
}
