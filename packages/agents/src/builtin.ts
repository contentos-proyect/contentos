import { parseWorkflowSpec, type WorkflowSpec } from '@contentos/core'
import { HandlerRegistry, type StepHandler } from '@contentos/engine'
import {
  createResearchEnrich,
  createResearchFetch,
  researchDistill,
  type ResearchDeps,
} from './research/handlers'
import { researchClaims } from './research/claims-handler'
import { createVideoPlanDigest, createVideoRender, type VideoDeps } from './video/handlers'

/**
 * Handlers integrados.
 *
 * El conjunto de acciones que el sistema puede ejecutar es enumerable y
 * auditable a propósito: un spec de workflow no puede invocar código
 * arbitrario por traer una cadena distinta.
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
 * hacer sin que nadie se lo pida: sin esto la base crece para siempre y el
 * conocimiento envejece sin que nadie se entere.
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
    const caducado = await sql.query<{ id: string }>(
      `delete from knowledge_items
        where expires_at is not null and expires_at < now() - interval '7 days'
       returning id`,
    )
    return { jobs: jobs.length, eventos: eventos.length, conocimiento: caducado.length }
  })
  const total = borrados.jobs + borrados.eventos + borrados.conocimiento
  if (total > 0) {
    await ctx.emit({
      kind: 'system.pruned',
      severity: 'info',
      summary: `Limpieza: ${total} filas antiguas retiradas`,
      data: borrados,
    })
  }
  return borrados
}

export function createRegistry(research?: ResearchDeps, video?: VideoDeps): HandlerRegistry {
  const registry = new HandlerRegistry()
    .register('system.heartbeat', {
      handler: systemHeartbeat,
      description: 'Registra que el sistema sigue trabajando',
    })
    .register('system.prune', {
      handler: systemPrune,
      description: 'Poda trabajos, eventos y conocimiento caducado',
    })

  if (research) {
    registry
      .register('research.fetch', {
        handler: createResearchFetch(research),
        description: 'Consulta las fuentes que tocan y guarda lo nuevo',
      })
      .register('research.distill', {
        handler: researchDistill,
        description: 'Convierte documentos crudos en conocimiento, sin LLM',
      })
      .register('research.claims', {
        handler: researchClaims,
        description: 'Extrae cifras y detecta contradicciones, sin gastar tokens',
      })
      .register('research.enrich', {
        handler: createResearchEnrich(research),
        description: 'Clasifica los hallazgos con un modelo, si hay alguno',
      })
  }

  if (video) {
    registry
      .register('video.plan_digest', {
        handler: createVideoPlanDigest(),
        description: 'Convierte los hallazgos recientes en un timeline',
      })
      .register('video.render', {
        handler: createVideoRender(video),
        description: 'Renderiza un timeline a todos sus formatos',
      })
  }

  return registry
}

/** Workflow global de mantenimiento. */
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

/**
 * Ciclo de investigación autónoma.
 *
 * Los pasos están separados a propósito por lo que cuestan: `fetch` hace red,
 * `distill` y `claims` no gastan un token, y `enrich` es el ÚNICO que puede
 * costar dinero. Si el último falla o no hay proveedor, los anteriores ya
 * dejaron valor utilizable en la base.
 */
export const RESEARCH_WORKFLOW: WorkflowSpec = parseWorkflowSpec({
  key: 'research.cycle',
  // v2: se añadió el paso de afirmaciones y contradicciones. Se sube la
  // versión en vez de sobrescribir la 1: las ejecuciones en vuelo llevan su
  // propia copia del grafo y no deben cambiar a mitad de camino.
  version: 2,
  description: 'Consulta fuentes, destila conocimiento, contrasta cifras y clasifica',
  concurrency: { key: 'project', limit: 1 },
  steps: [
    {
      key: 'fetch',
      uses: 'research.fetch',
      priority: 5,
      timeoutS: 240,
      retries: 2,
      with: { maxSources: 12 },
    },
    { key: 'distill', uses: 'research.distill', needs: ['fetch'], priority: 5, timeoutS: 120 },
    {
      key: 'claims',
      uses: 'research.claims',
      needs: ['distill'],
      priority: 5,
      timeoutS: 120,
      with: { batchSize: 40 },
    },
    {
      key: 'enrich',
      uses: 'research.enrich',
      needs: ['claims'],
      priority: 6,
      timeoutS: 180,
      retries: 1,
      with: { batchSize: 8 },
      costEstimateCents: 2,
    },
  ],
})

/**
 * Resumen en vídeo de lo investigado.
 *
 * Cierra el bucle de la fase 2: lo que el agente encontró mientras nadie
 * miraba se convierte en una pieza publicable. El paso de planificación no
 * gasta ni un token — es una plantilla aplicada a datos que ya están.
 *
 * El render va en el carril `local` a propósito: codificar vídeo dura minutos
 * y no cabe en el presupuesto de una función serverless. Lo drena el worker de
 * la máquina, que es donde hay CPU de verdad.
 */
export const VIDEO_DIGEST_WORKFLOW: WorkflowSpec = parseWorkflowSpec({
  key: 'video.digest',
  version: 1,
  description: 'Convierte los hallazgos recientes en un vídeo multiformato',
  concurrency: { key: 'project', limit: 1 },
  steps: [
    {
      key: 'plan',
      uses: 'video.plan_digest',
      priority: 5,
      timeoutS: 60,
      with: { hours: 24, maxItems: 5, formats: ['9:16'] },
    },
    {
      key: 'render',
      uses: 'video.render',
      needs: ['plan'],
      lane: 'local',
      priority: 6,
      timeoutS: 900,
      retries: 1,
    },
  ],
})

export const BUILTIN_WORKFLOWS = [MAINTENANCE_WORKFLOW, RESEARCH_WORKFLOW, VIDEO_DIGEST_WORKFLOW]
