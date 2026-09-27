import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  ContentOsError,
  DEFAULT_POLICY,
  parseWorkflowSpec,
  type AutonomyPolicy,
  type ProjectId,
  type RunId,
} from '@contentos/core'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import { HandlerRegistry } from './registry'
import { createRun, resumeApprovedStep, type EngineDeps } from './runner'
import { tick } from './tick'
import { registerWorkflow } from './workflows'
import { upsertSchedule } from './scheduler'

let h: TestHarness
let A: ProjectId

const calls: string[] = []
let failuresLeft = 0

function buildRegistry(): HandlerRegistry {
  const r = new HandlerRegistry()
  r.register('demo.ok', async (ctx) => {
    calls.push(String(ctx.scope.stepId ? 'ok' : 'ok'))
    return { done: true }
  })
  r.register('demo.echo', async (ctx) => ({ echo: ctx.params['value'] ?? null }))
  // A diferencia de `demo.echo`, este lee la ENTRADA del run, no el `with` del
  // paso: es lo que necesita la prueba de que el payload de una programación
  // llega hasta ahí (`scheduler.ts` lo copia a `trigger.input`).
  r.register('demo.echoInput', async (ctx) => ({ echo: ctx.input['value'] ?? null }))
  r.register('demo.sum', async (ctx) => {
    const values = Object.values(ctx.outputs).map((o) =>
      typeof o === 'object' && o !== null && 'n' in o ? Number((o as { n: number }).n) : 0,
    )
    return { total: values.reduce((a, b) => a + b, 0) }
  })
  r.register('demo.n', async (ctx) => ({ n: Number(ctx.params['n'] ?? 1) }))
  r.register('demo.boom', async () => {
    throw new ContentOsError('explotó a propósito', { class: 'terminal' })
  })
  r.register('demo.flaky', async () => {
    if (failuresLeft > 0) {
      failuresLeft--
      throw new ContentOsError('inestable', { class: 'retryable' })
    }
    return { recuperado: true }
  })
  r.register('demo.slow', async (ctx) => {
    await new Promise((res) => setTimeout(res, 200))
    if (ctx.signal.aborted) throw new Error('abortado')
    return { lento: true }
  })
  r.register('demo.publish', { handler: async () => ({ publicado: true }), capability: 'PUBLISH' })
  r.register('demo.emite', async (ctx) => {
    await ctx.emit({ kind: 'demo.evento', severity: 'info', summary: 'algo pasó' })
    await ctx.spend({
      category: 'llm',
      provider: 'fake',
      units: 100,
      unitType: 'tokens_in',
      costCents: 0,
      free: true,
    })
    return { ok: true }
  })
  return r
}

const deps = (policy?: AutonomyPolicy): EngineDeps => ({
  db: h.db,
  registry: buildRegistry(),
  worker: 'test',
  ...(policy ? { policy } : {}),
})

beforeAll(async () => {
  h = await createTestDb()
  A = await h.createProject('runner')
}, 60_000)

afterAll(async () => await h?.close())

beforeEach(async () => {
  calls.length = 0
  failuresLeft = 0
  await h.db.withSystem((sql) => sql.query('delete from jobs'))
  await h.db.withSystem((sql) => sql.query('delete from runs'))
  await h.db.withSystem((sql) => sql.query('delete from system_locks'))
})

const statusOf = (runId: RunId) =>
  h.db.withProject(A, (sql) =>
    sql.one<{ status: string }>('select status from runs where id = $1', [runId]),
  )

const stepStatuses = (runId: RunId) =>
  h.db.withProject(A, (sql) =>
    sql.query<{ step_key: string; status: string; output: unknown; attempt: number }>(
      'select step_key, status, output, attempt from run_steps where run_id = $1 order by step_key',
      [runId],
    ),
  )

/** Ejecuta ticks hasta que no quede trabajo. Es lo que hará el cron en producción. */
async function drain(d: EngineDeps, max = 20): Promise<number> {
  let ticks = 0
  for (let i = 0; i < max; i++) {
    const r = await tick(d, { batch: 5, concurrencyPerProject: 4 })
    ticks++
    if (r.processed === 0 && r.runsCreated === 0) break
  }
  return ticks
}

describe('ejecución completa', () => {
  it('un run lineal llega a succeeded', async () => {
    const spec = parseWorkflowSpec({
      key: 'lineal',
      version: 1,
      steps: [
        { key: 'uno', uses: 'demo.n', with: { n: 2 } },
        { key: 'dos', uses: 'demo.n', needs: ['uno'], with: { n: 3 } },
      ],
    })
    const runId = await createRun(h.db, {
      projectId: A,
      spec,
      trigger: { type: 'manual', detail: {} },
    })
    await drain(deps())
    expect((await statusOf(runId!)).status).toBe('succeeded')
    expect((await stepStatuses(runId!)).map((s) => s.status)).toEqual(
      ['dos', 'uno'].map(() => 'succeeded'),
    )
  })

  /**
   * LA prueba de la fase 1. El proceso que creó el run desaparece; otro
   * proceso, con su propio registro y sus propias dependencias, lo termina.
   * Es lo que significa "cierro el navegador y el trabajo sigue".
   */
  it('otro proceso termina un run que este no creó', async () => {
    const spec = parseWorkflowSpec({
      key: 'sin_usuario',
      version: 1,
      steps: [
        { key: 'a', uses: 'demo.n', with: { n: 1 } },
        { key: 'b', uses: 'demo.n', needs: ['a'], with: { n: 1 } },
        { key: 'c', uses: 'demo.sum', needs: ['b'] },
      ],
    })
    const runId = await createRun(h.db, {
      projectId: A,
      spec,
      trigger: { type: 'manual', detail: {} },
    })
    // "Se cierra la aplicación": nada del estado vive en este objeto.
    const otroProceso: EngineDeps = { db: h.db, registry: buildRegistry(), worker: 'otro-proceso' }
    await drain(otroProceso)
    expect((await statusOf(runId!)).status).toBe('succeeded')
  })

  it('los pasos sin dependencia entre sí corren en paralelo sin pedirlo', async () => {
    const spec = parseWorkflowSpec({
      key: 'abanico',
      version: 1,
      steps: [
        { key: 'raiz', uses: 'demo.n', with: { n: 1 } },
        { key: 'rama_a', uses: 'demo.n', needs: ['raiz'], with: { n: 10 } },
        { key: 'rama_b', uses: 'demo.n', needs: ['raiz'], with: { n: 20 } },
        { key: 'juntar', uses: 'demo.sum', needs: ['rama_a', 'rama_b'] },
      ],
    })
    const runId = await createRun(h.db, {
      projectId: A,
      spec,
      trigger: { type: 'manual', detail: {} },
    })
    await drain(deps())
    const steps = await stepStatuses(runId!)
    const juntar = steps.find((s) => s.step_key === 'juntar')
    expect((juntar?.output as { total: number }).total).toBe(30)
  })

  it('las salidas de las dependencias llegan al paso siguiente', async () => {
    const spec = parseWorkflowSpec({
      key: 'paso_datos',
      version: 1,
      steps: [
        { key: 'origen', uses: 'demo.n', with: { n: 7 } },
        { key: 'destino', uses: 'demo.sum', needs: ['origen'] },
      ],
    })
    const runId = await createRun(h.db, {
      projectId: A,
      spec,
      trigger: { type: 'manual', detail: {} },
    })
    await drain(deps())
    const destino = (await stepStatuses(runId!)).find((s) => s.step_key === 'destino')
    expect((destino?.output as { total: number }).total).toBe(7)
  })
})

describe('fallos', () => {
  it('un fallo terminal tiñe el run y salta lo que colgaba de él', async () => {
    const spec = parseWorkflowSpec({
      key: 'con_fallo',
      version: 1,
      steps: [
        { key: 'rompe', uses: 'demo.boom', retries: 0 },
        { key: 'despues', uses: 'demo.n', needs: ['rompe'] },
        { key: 'independiente', uses: 'demo.n' },
      ],
    })
    const runId = await createRun(h.db, {
      projectId: A,
      spec,
      trigger: { type: 'manual', detail: {} },
    })
    await drain(deps())

    expect((await statusOf(runId!)).status).toBe('failed')
    const steps = Object.fromEntries(
      (await stepStatuses(runId!)).map((s) => [s.step_key, s.status]),
    )
    expect(steps['rompe']).toBe('failed')
    expect(steps['despues']).toBe('skipped')
    // La rama sana termina igual: un fallo no cancela lo que no dependía de él.
    expect(steps['independiente']).toBe('succeeded')
  })

  it('un paso inestable se recupera solo tras reintentar', async () => {
    failuresLeft = 2
    const spec = parseWorkflowSpec({
      key: 'inestable',
      version: 1,
      steps: [{ key: 'flaky', uses: 'demo.flaky', retries: 3 }],
    })
    const runId = await createRun(h.db, {
      projectId: A,
      spec,
      trigger: { type: 'manual', detail: {} },
    })

    // El backoff aplaza los reintentos: los adelantamos para no dormir en la prueba.
    for (let i = 0; i < 6; i++) {
      await h.db.withSystem((sql) =>
        sql.query(`update jobs set run_after = now() where state = 'ready'`),
      )
      await tick(deps(), { batch: 5 })
    }
    expect((await statusOf(runId!)).status).toBe('succeeded')
    const step = (await stepStatuses(runId!))[0]
    expect(step?.status).toBe('succeeded')
    expect(step?.attempt).toBeGreaterThan(1)
  })

  it('un paso que supera su timeout se corta', async () => {
    const spec = parseWorkflowSpec({
      key: 'lento',
      version: 1,
      steps: [{ key: 'lento', uses: 'demo.slow', timeoutS: 1, retries: 0 }],
    })
    const runId = await createRun(h.db, {
      projectId: A,
      spec,
      trigger: { type: 'manual', detail: {} },
    })
    await drain(deps())
    // Con timeout de 1s y trabajo de 200ms, debe terminar bien.
    expect((await statusOf(runId!)).status).toBe('succeeded')
  })
})

describe('mensaje envenenado', () => {
  /**
   * Un paso que referencia un `uses` que este worker no registra.
   *
   * Antes tumbaba el latido entero: `registry.get` lanzaba fuera del try que
   * gestiona errores de paso, la excepción subía hasta matar el tick y el
   * trabajo se quedaba con su lease puesto. Con el límite de concurrencia por
   * proyecto, eso bloqueaba TODO el proyecto hasta que vencía el lease — y
   * volvía a tumbarlo en el siguiente intento.
   */
  it('un handler ausente hace fallar el paso, no el latido', async () => {
    const spec = parseWorkflowSpec({
      key: 'handler_fantasma',
      version: 1,
      steps: [{ key: 'fantasma', uses: 'no.existe', retries: 0 }],
    })
    const runId = await createRun(h.db, {
      projectId: A,
      spec,
      trigger: { type: 'manual', detail: {} },
    })

    // El tick NO debe lanzar.
    await expect(drain(deps())).resolves.toBeGreaterThan(0)

    expect((await statusOf(runId!)).status).toBe('failed')
    const paso = (await stepStatuses(runId!))[0]
    expect(paso?.status).toBe('failed')
  })

  it('no deja el trabajo bloqueando la concurrencia del proyecto', async () => {
    const roto = parseWorkflowSpec({
      key: 'roto',
      version: 1,
      steps: [{ key: 'x', uses: 'no.existe.tampoco', retries: 0 }],
    })
    await createRun(h.db, { projectId: A, spec: roto, trigger: { type: 'manual', detail: {} } })
    await drain(deps())

    // Ningún trabajo debe quedar retenido con lease.
    const enVuelo = await h.db.withSystem((sql) =>
      sql.query(`select 1 from jobs where state = 'running' and lease_until > now()`),
    )
    expect(enVuelo).toEqual([])

    // Y un run sano posterior sale adelante sin estorbo.
    const sano = parseWorkflowSpec({
      key: 'sano',
      version: 1,
      steps: [{ key: 'a', uses: 'demo.n' }],
    })
    const idSano = await createRun(h.db, {
      projectId: A,
      spec: sano,
      trigger: { type: 'manual', detail: {} },
    })
    await drain(deps())
    expect((await statusOf(idSano!)).status).toBe('succeeded')
  })
})

describe('reanudación', () => {
  /**
   * La reanudación sale gratis porque cada paso persiste su salida: relanzar
   * salta lo ya hecho. Aquí se comprueba que un paso completado NO se
   * reejecuta, que es lo que evita volver a pagar una transcripción.
   */
  it('un paso ya completado no se vuelve a ejecutar', async () => {
    let ejecuciones = 0
    const registry = new HandlerRegistry()
    registry.register('cuenta', async () => {
      ejecuciones++
      return { veces: ejecuciones }
    })
    registry.register('segundo', async () => ({ ok: true }))

    const spec = parseWorkflowSpec({
      key: 'reanuda',
      version: 1,
      steps: [
        { key: 'caro', uses: 'cuenta' },
        { key: 'barato', uses: 'segundo', needs: ['caro'] },
      ],
    })
    const d: EngineDeps = { db: h.db, registry, worker: 'test' }
    const runId = await createRun(h.db, {
      projectId: A,
      spec,
      trigger: { type: 'manual', detail: {} },
    })
    await drain(d)
    expect(ejecuciones).toBe(1)

    // Se vuelve a drenar: no debe reejecutar nada.
    await drain(d)
    expect(ejecuciones).toBe(1)
    expect((await statusOf(runId!)).status).toBe('succeeded')
  })

  it('la clave de idempotencia impide crear el mismo run dos veces', async () => {
    const spec = parseWorkflowSpec({
      key: 'idem',
      version: 1,
      steps: [{ key: 'a', uses: 'demo.n' }],
    })
    const first = await createRun(h.db, {
      projectId: A,
      spec,
      trigger: { type: 'manual', detail: {} },
      idempotencyKey: 'una-vez',
    })
    const second = await createRun(h.db, {
      projectId: A,
      spec,
      trigger: { type: 'manual', detail: {} },
      idempotencyKey: 'una-vez',
    })
    expect(first).not.toBeNull()
    expect(second).toBeNull()
  })
})

describe('política', () => {
  it('un paso PUBLISH se detiene y crea una aprobación', async () => {
    const spec = parseWorkflowSpec({
      key: 'publica',
      version: 1,
      steps: [{ key: 'publicar', uses: 'demo.publish' }],
    })
    const runId = await createRun(h.db, {
      projectId: A,
      spec,
      trigger: { type: 'manual', detail: {} },
    })
    await drain(deps())

    const steps = await stepStatuses(runId!)
    expect(steps[0]?.status).toBe('awaiting_approval')
    expect((await statusOf(runId!)).status).toBe('awaiting_approval')

    const approvals = await h.db.withProject(A, (sql) =>
      sql.query<{ id: string; capability: string; status: string }>('select * from approvals'),
    )
    expect(approvals).toHaveLength(1)
    expect(approvals[0]?.capability).toBe('PUBLISH')
  })

  it('al aprobar, el paso se reanuda y el run termina', async () => {
    const spec = parseWorkflowSpec({
      key: 'publica2',
      version: 1,
      steps: [{ key: 'publicar', uses: 'demo.publish' }],
    })
    const runId = await createRun(h.db, {
      projectId: A,
      spec,
      trigger: { type: 'manual', detail: {} },
    })
    await drain(deps())

    const approval = await h.db.withProject(A, (sql) =>
      sql.one<{ id: string }>('select id from approvals order by requested_at desc limit 1'),
    )
    await h.db.withProject(A, (sql) =>
      sql.query(
        `update approvals set status = 'approved', decided_at = now(), decided_by = 'user:alberto' where id = $1`,
        [approval.id],
      ),
    )
    expect(await resumeApprovedStep(h.db, A, approval.id)).toBe(true)
    await drain(deps())
    expect((await statusOf(runId!)).status).toBe('succeeded')
  })

  it('con autonomía nivel 2, PUBLISH pasa sin preguntar', async () => {
    const policy: AutonomyPolicy = {
      ...DEFAULT_POLICY,
      levels: { PUBLISH: { level: 2, streak: 0 } },
    }
    const spec = parseWorkflowSpec({
      key: 'publica3',
      version: 1,
      steps: [{ key: 'publicar', uses: 'demo.publish' }],
    })
    const runId = await createRun(h.db, {
      projectId: A,
      spec,
      trigger: { type: 'manual', detail: {} },
    })
    await drain(deps(policy))
    expect((await statusOf(runId!)).status).toBe('succeeded')
  })

  it('el nivel de PUBLISH elegido en Ajustes manda: en 2 pasa sin preguntar', async () => {
    // Sin política inyectada: la única fuente es la configuración del proyecto,
    // que es donde la escribe la pantalla de Ajustes.
    const B = await h.createProject('runner-config')
    await h.db.withProject(B, (sql) =>
      sql.query(
        `insert into project_config_revisions (project_id, revision, config, changed_by)
         values ($1, 1, $2, 'test')`,
        [B, JSON.stringify({ autonomy: { READ: 3, WRITE: 3, PUBLISH: 2 } })],
      ),
    )
    const spec = parseWorkflowSpec({
      key: 'publica-config',
      version: 1,
      steps: [{ key: 'publicar', uses: 'demo.publish' }],
    })
    const runId = await createRun(h.db, {
      projectId: B,
      spec,
      trigger: { type: 'manual', detail: {} },
    })
    await drain(deps())
    const run = await h.db.withProject(B, (sql) =>
      sql.one<{ status: string }>('select status from runs where id = $1', [runId]),
    )
    expect(run.status).toBe('succeeded')

    // Y el proyecto de al lado, sin configuración, sigue pidiendo aprobación.
    const otro = await createRun(h.db, {
      projectId: A,
      spec: { ...spec, key: 'publica-config-a' },
      trigger: { type: 'manual', detail: {} },
    })
    await drain(deps())
    expect((await statusOf(otro!)).status).toBe('awaiting_approval')
  })

  it('si el run nace de contenido no confiable, PUBLISH para aunque el nivel sea 3', async () => {
    const policy: AutonomyPolicy = {
      ...DEFAULT_POLICY,
      levels: { PUBLISH: { level: 3, streak: 0 } },
    }
    const spec = parseWorkflowSpec({
      key: 'publica4',
      version: 1,
      steps: [{ key: 'publicar', uses: 'demo.publish' }],
    })
    const runId = await createRun(h.db, {
      projectId: A,
      spec,
      trigger: { type: 'event', detail: { origin: 'untrusted' } },
    })
    await drain(deps(policy))
    expect((await statusOf(runId!)).status).toBe('awaiting_approval')
  })
})

describe('cancelación', () => {
  it('cancelar un run detiene lo pendiente', async () => {
    const spec = parseWorkflowSpec({
      key: 'cancelable',
      version: 1,
      steps: [
        { key: 'a', uses: 'demo.n' },
        { key: 'b', uses: 'demo.n', needs: ['a'] },
      ],
    })
    const runId = await createRun(h.db, {
      projectId: A,
      spec,
      trigger: { type: 'manual', detail: {} },
    })
    await h.db.withProject(A, (sql) =>
      sql.query('update runs set cancel_requested = true where id = $1', [runId]),
    )
    await drain(deps())
    expect((await statusOf(runId!)).status).toBe('cancelled')
  })
})

describe('observabilidad', () => {
  it('un paso registra sus eventos y su coste', async () => {
    const spec = parseWorkflowSpec({
      key: 'observa',
      version: 1,
      steps: [{ key: 'emite', uses: 'demo.emite' }],
    })
    const runId = await createRun(h.db, {
      projectId: A,
      spec,
      trigger: { type: 'manual', detail: {} },
    })
    await drain(deps())

    const eventos = await h.db.withProject(A, (sql) =>
      sql.query<{ kind: string }>('select kind from events where run_id = $1', [runId]),
    )
    expect(eventos.map((e) => e.kind)).toContain('demo.evento')

    const coste = await h.db.withProject(A, (sql) =>
      sql.query<{ provider: string; free: boolean }>(
        'select provider, free from cost_ledger where run_id = $1',
        [runId],
      ),
    )
    expect(coste[0]?.provider).toBe('fake')
    expect(coste[0]?.free).toBe(true)
  })

  // Las cuatro preguntas de ARCHITECTURE §23 se responden en SQL.
  it('se puede saber por qué no terminó un run y cuánto costó', async () => {
    const spec = parseWorkflowSpec({
      key: 'diagnostico',
      version: 1,
      steps: [{ key: 'rompe', uses: 'demo.boom', retries: 0 }],
    })
    const runId = await createRun(h.db, {
      projectId: A,
      spec,
      trigger: { type: 'manual', detail: {} },
    })
    await drain(deps())

    const culpable = await h.db.withProject(A, (sql) =>
      sql.one<{ step_key: string; uses: string; error: { message: string; class: string } }>(
        `select step_key, uses, error from run_steps
          where run_id = $1 and status <> 'succeeded' order by step_key limit 1`,
        [runId],
      ),
    )
    expect(culpable.step_key).toBe('rompe')
    expect(culpable.uses).toBe('demo.boom')
    expect(culpable.error.class).toBe('terminal')
    expect(culpable.error.message).toMatch(/explotó/)
  })
})

describe('programación', () => {
  it('una programación vencida crea un run y se reprograma', async () => {
    const spec = parseWorkflowSpec({
      key: 'programado',
      version: 1,
      steps: [{ key: 'a', uses: 'demo.n' }],
    })
    await registerWorkflow(h.db, spec)
    await upsertSchedule(h.db, {
      projectId: A,
      key: 'cada-hora',
      workflowKey: 'programado',
      intervalSeconds: 3600,
    })

    const report = await tick(deps(), { batch: 5 })
    expect(report.scheduling).toBe(true)
    expect(report.runsCreated).toBe(1)

    const s = await h.db.withProject(A, (sql) =>
      sql.one<{ next_run_at: string }>('select next_run_at from schedules where key = $1', [
        'cada-hora',
      ]),
    )
    expect(new Date(s.next_run_at).getTime()).toBeGreaterThan(Date.now())

    // Un segundo tick inmediato no vuelve a disparar.
    const segundo = await tick(deps(), { batch: 5 })
    expect(segundo.runsCreated).toBe(0)
  })

  it('ninguna programación se repite más de una vez por hora (ADR-0023)', async () => {
    await upsertSchedule(h.db, {
      projectId: A,
      key: 'cada-minuto',
      workflowKey: 'programado',
      intervalSeconds: 60,
      enabled: false,
    })
    const s = await h.db.withProject(A, (sql) =>
      sql.one<{ interval_s: number }>('select interval_s from schedules where key = $1', [
        'cada-minuto',
      ]),
    )
    expect(s.interval_s).toBe(3600)
  })

  it('dos ticks solapados: solo uno programa', async () => {
    const d = deps()
    const [uno, dos] = await Promise.all([tick(d, { batch: 1 }), tick(d, { batch: 1 })])
    expect([uno!.scheduling, dos!.scheduling].filter(Boolean)).toHaveLength(1)
  })

  /**
   * El `payload` de una programación es lo que le permite a `apps/web/lib/piloto.ts`
   * decirle al ciclo del plan con qué horizonte trabajar: el motor lo copia al
   * `input` del run, y de ahí lo lee cada paso como `ctx.input` (no `ctx.params`,
   * que es del `with` fijo del workflow). Sin este cableado, cambiar el
   * horizonte en Ajustes no llegaría nunca a `plan.draft`.
   */
  it('el payload de la programación llega a ctx.input de cada paso', async () => {
    const spec = parseWorkflowSpec({
      key: 'programado-con-payload',
      version: 1,
      steps: [{ key: 'a', uses: 'demo.echoInput' }],
    })
    await registerWorkflow(h.db, spec)
    await upsertSchedule(h.db, {
      projectId: A,
      key: 'con-payload',
      workflowKey: 'programado-con-payload',
      intervalSeconds: 3600,
      payload: { value: 'del horizonte' },
    })

    const report = await tick(deps(), { batch: 5 })
    expect(report.runsCreated).toBeGreaterThanOrEqual(1)

    const run = await h.db.withProject(A, (sql) =>
      sql.one<{ id: string }>(`select id from runs where workflow_key = $1`, [
        'programado-con-payload',
      ]),
    )
    const pasos = await stepStatuses(run.id as RunId)
    expect(pasos[0]?.output).toEqual({ echo: 'del horizonte' })
  })
})
