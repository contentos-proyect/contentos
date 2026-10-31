import { afterAll, beforeAll, beforeEach, describe, it, expect } from 'vitest'
import { ContentOsError, parseWorkflowSpec, type ProjectId } from '@contentos/core'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import { createRun } from './runner'
import { HandlerRegistry } from './registry'
import { tick } from './tick'
import { recoverDeadJobs } from './recovery'
import { recordIntegration, systemHealth } from './health'
let h: TestHarness
let p: ProjectId
beforeAll(async () => {
  h = await createTestDb()
  p = await h.createProject('health-recovery')
}, 60_000)
afterAll(async () => h?.close())
beforeEach(async () => {
  await h.db.withSystem(async (sql) => {
    for (const t of ['dead_letters', 'jobs', 'runs', 'integration_health', 'system_heartbeat'])
      await sql.query(`delete from ${t}`)
  })
})
describe('salud real', () => {
  it('un reloj vivo no oculta trabajos muertos', async () => {
    const registry = new HandlerRegistry().register('content.social', async () => {
      throw new ContentOsError('caída', { class: 'retryable' })
    })
    await createRun(h.db, {
      projectId: p,
      spec: parseWorkflowSpec({
        key: 'plan.cycle',
        version: 1,
        steps: [{ key: 'social', uses: 'content.social', retries: 0 }],
      }),
      trigger: { type: 'manual', detail: { origin: 'user' } },
    })
    await tick({ db: h.db, registry, worker: 'test' })
    await h.db.withSystem((sql) =>
      sql.query("insert into system_heartbeat(key) values('backup_verified')"),
    )
    const health = await systemHealth(h.db)
    expect(health.clockHealthy).toBe(true)
    expect(health.productionHealthy).toBe(false)
    expect(health.healthy).toBe(false)
    expect(health.consecutivePlanFailures).toBe(1)
    expect(health.recentDeadJobs).toBe(1)
    await h.db.withSystem((sql) =>
      sql.query("update system_heartbeat set at=now()-interval '20 minutes' where key='tick'"),
    )
    expect((await systemHealth(h.db)).clockHealthy).toBe(true)
    await h.db.withSystem((sql) =>
      sql.query("update system_heartbeat set at=now()-interval '90 minutes' where key='tick'"),
    )
    expect((await systemHealth(h.db)).clockHealthy).toBe(false)
  })
  it('un trabajo muerto deja de contar cuando su flujo vuelve a salir bien', async () => {
    const spec = parseWorkflowSpec({
      key: 'plan.video',
      version: 1,
      steps: [{ key: 'render', uses: 'content.social', retries: 0 }],
    })
    let falla = true
    const registry = new HandlerRegistry().register('content.social', async () => {
      if (falla) throw new ContentOsError('caída', { class: 'retryable' })
      return {}
    })
    const trigger = { type: 'manual', detail: { origin: 'user' } } as const
    await createRun(h.db, { projectId: p, spec, trigger, idempotencyKey: 'una' })
    await tick({ db: h.db, registry, worker: 'test' })
    expect((await systemHealth(h.db)).recentDeadJobs).toBe(1)

    falla = false
    await createRun(h.db, { projectId: p, spec, trigger, idempotencyKey: 'otra' })
    await tick({ db: h.db, registry, worker: 'test' })
    expect((await systemHealth(h.db)).recentDeadJobs).toBe(0)
  })
  it('sin la clave opcional de los bancos no hay avería; con el fallo real, sí', async () => {
    const integraciones = async () => (await systemHealth(h.db)).integrationsHealthy
    await h.db.withProject(p, (sql) =>
      recordIntegration(sql, 'library.stock', p, { motivo: 'sin PEXELS_API_KEY' }),
    )
    expect(await integraciones()).toBe(true)
    await h.db.withProject(p, (sql) =>
      recordIntegration(sql, 'library.stock', p, { fallos: ['error externo'] }),
    )
    expect(await integraciones()).toBe(false)
  })
  it('persistencia por integración; no confunde falta de publicaciones con autorización', async () => {
    await h.db.withProject(p, async (sql) => {
      await recordIntegration(sql, 'library.stock', p, { motivo: 'sin PEXELS_API_KEY' })
      await recordIntegration(sql, 'library.stock', p, { fallos: ['error externo'] })
      expect(
        await sql.one('select status,consecutive_failures from integration_health'),
      ).toMatchObject({ status: 'degraded', consecutive_failures: 2 })
      await recordIntegration(sql, 'library.stock', p, { guardadas: 3 })
      expect(
        await sql.one('select status,consecutive_failures from integration_health'),
      ).toMatchObject({ status: 'ok', consecutive_failures: 0 })
      await recordIntegration(sql, 'analytics.collect', p, {
        motivo: 'no hay nada publicado todavía',
      })
      expect(
        await sql.one("select status from integration_health where provider='analytics.collect'"),
      ).toMatchObject({ status: 'ok' })
    })
  })
})
describe('recuperación controlada', () => {
  it('solo recupera lo interno y tiene un máximo de dos recuperaciones', async () => {
    const registry = new HandlerRegistry().register('content.social', async () => {
      throw new ContentOsError('apagón', { class: 'retryable' })
    })
    const run = await createRun(h.db, {
      projectId: p,
      spec: parseWorkflowSpec({
        key: 'safe.cycle',
        version: 1,
        steps: [{ key: 'social', uses: 'content.social', retries: 0 }],
      }),
      trigger: { type: 'manual', detail: { origin: 'user' } },
    })
    for (let i = 0; i < 3; i++) {
      await tick({ db: h.db, registry, worker: 'test' })
      await h.db.withProject(p, (sql) =>
        sql.query(
          "update jobs set finished_at=now()-interval '2 hours',recovered_at=null where state='dead'",
        ),
      )
      expect(await recoverDeadJobs(h.db)).toBe(i < 2 ? 1 : 0)
    }
    expect(
      await h.db.withProject(p, (sql) => sql.one('select recovery_count,state from jobs')),
    ).toMatchObject({ recovery_count: 2, state: 'dead' })
    expect(
      await h.db.withProject(p, (sql) => sql.one('select status from runs where id=$1', [run])),
    ).toMatchObject({ status: 'failed' })
  })
  it('no recupera una publicación ni un paso terminal', async () => {
    const registry = new HandlerRegistry().register('content.social', async () => {
      throw new ContentOsError('petición inválida', { class: 'terminal' })
    })
    await createRun(h.db, {
      projectId: p,
      spec: parseWorkflowSpec({
        key: 'publish.cycle',
        version: 1,
        steps: [{ key: 'social', uses: 'content.social', retries: 0 }],
      }),
      trigger: { type: 'manual', detail: { origin: 'user' } },
    })
    await tick({ db: h.db, registry, worker: 'test' })
    await h.db.withProject(p, (sql) =>
      sql.query("update jobs set finished_at=now()-interval '2 hours'"),
    )
    expect(await recoverDeadJobs(h.db)).toBe(0)
  })
})
