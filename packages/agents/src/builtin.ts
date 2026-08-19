import { parseWorkflowSpec, type WorkflowSpec } from '@contentos/core'
import { HandlerRegistry, type StepHandler } from '@contentos/engine'

/**
 * Handlers integrados de la fase 1.
 *
 * Son deliberadamente pocos: sirven para verificar que el motor late y para
 * darle al sistema algo que hacer antes de que existan los agentes. Los de
 * verdad llegan en la fase 2.
 */

/** Comprueba que el sistema respira y deja constancia en el timeline. */
export const systemHeartbeat: StepHandler = async (ctx) => {
  const row = await ctx.db.run((sql) =>
    sql.one<{ runs: string; events: string; jobs: string }>(
      `select (select count(*) from runs)::text   as runs,
              (select count(*) from events)::text as events,
              (select count(*) from jobs where state = 'ready')::text as jobs`,
    ),
  )
  await ctx.emit({
    kind: 'system.heartbeat',
    severity: 'info',
    summary: `Latido: ${row.runs} ejecuciones, ${row.events} eventos, ${row.jobs} trabajos en cola`,
    data: { runs: Number(row.runs), events: Number(row.events), queued: Number(row.jobs) },
  })
  return { runs: Number(row.runs), events: Number(row.events), queued: Number(row.jobs) }
}

/**
 * Poda datos caducados. Es de las pocas cosas que un sistema autónomo debe
 * hacer sin que nadie se lo pida: sin esto, la base crece para siempre y la
 * base de conocimiento envejece sin que nadie se entere.
 */
export const systemPrune: StepHandler = async (ctx) => {
  const borrados = await ctx.db.run(async (sql) => {
    const jobs = await sql.query<{ id: string }>(
      `delete from jobs
        where state in ('done', 'dead') and finished_at < now() - interval '14 days'
       returning id`,
    )
    const eventos = await sql.query<{ id: string }>(
      `delete from events
        where severity = 'debug' and at < now() - interval '30 days'
       returning id`,
    )
    return { jobs: jobs.length, eventos: eventos.length }
  })
  if (borrados.jobs > 0 || borrados.eventos > 0) {
    await ctx.emit({
      kind: 'system.pruned',
      severity: 'info',
      summary: `Limpieza: ${borrados.jobs} trabajos y ${borrados.eventos} eventos antiguos`,
      data: borrados,
    })
  }
  return borrados
}

export function createRegistry(): HandlerRegistry {
  return new HandlerRegistry()
    .register('system.heartbeat', {
      handler: systemHeartbeat,
      description: 'Registra que el sistema sigue trabajando',
    })
    .register('system.prune', {
      handler: systemPrune,
      description: 'Poda trabajos y eventos antiguos',
    })
}

/** Workflow global de mantenimiento. Se registra al arrancar. */
export const MAINTENANCE_WORKFLOW: WorkflowSpec = parseWorkflowSpec({
  key: 'system.maintenance',
  version: 1,
  description: 'Latido y limpieza periódica del sistema',
  concurrency: { key: 'project', limit: 1 },
  steps: [
    { key: 'heartbeat', uses: 'system.heartbeat', priority: 0, timeoutS: 30 },
    { key: 'prune', uses: 'system.prune', needs: ['heartbeat'], priority: 8, timeoutS: 120 },
  ],
})
