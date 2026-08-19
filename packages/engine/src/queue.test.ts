import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ContentOsError, type ProjectId } from '@contentos/core'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import { ack, claim, enqueue, fail, queueStats, reapExpiredJobs } from './queue.js'
import { backoffMs } from './backoff.js'

let h: TestHarness
let A: ProjectId
let B: ProjectId

beforeAll(async () => {
  h = await createTestDb()
  A = await h.createProject('cola-a')
  B = await h.createProject('cola-b')
}, 60_000)

afterAll(async () => await h?.close())

beforeEach(async () => {
  await h.db.withSystem((sql) => sql.query('delete from jobs'))
  await h.db.withSystem((sql) => sql.query('delete from dead_letters'))
})

const push = (p: ProjectId, extra: Record<string, unknown> = {}) =>
  h.db.withProject(p, (sql) => enqueue(sql, { projectId: p, payload: { n: 1 }, ...extra }))

describe('encolar', () => {
  it('encola y reclama', async () => {
    await push(A)
    const jobs = await claim(h.db, { worker: 'w1' })
    expect(jobs).toHaveLength(1)
    expect(jobs[0]?.projectId).toBe(A)
    expect(jobs[0]?.attempts).toBe(1)
  })

  it('la clave de idempotencia impide duplicar', async () => {
    const first = await push(A, { idempotencyKey: 'k1' })
    const second = await push(A, { idempotencyKey: 'k1' })
    expect(first).not.toBeNull()
    expect(second).toBeNull()
    expect((await queueStats(h.db)).ready).toBe(1)
  })

  it('la misma clave en proyectos distintos NO colisiona', async () => {
    expect(await push(A, { idempotencyKey: 'compartida' })).not.toBeNull()
    expect(await push(B, { idempotencyKey: 'compartida' })).not.toBeNull()
  })

  it('respeta run_after: lo diferido no se reclama', async () => {
    await push(A, { runAfter: new Date(Date.now() + 60_000) })
    expect(await claim(h.db, { worker: 'w1' })).toHaveLength(0)
  })

  it('atiende por prioridad, no por orden de llegada', async () => {
    await push(A, { priority: 8, payload: { tag: 'baja' } })
    await push(A, { priority: 0, payload: { tag: 'critica' } })
    const jobs = await claim(h.db, { worker: 'w1', batch: 1, concurrencyPerProject: 10 })
    expect(jobs[0]?.payload['tag']).toBe('critica')
  })
})

describe('equidad entre proyectos', () => {
  /**
   * El requisito de fondo: un proyecto que renderiza cinco vídeos no puede
   * dejar sin CPU a los demás.
   */
  it('un proyecto saturado deja de recibir trabajos, los demás siguen', async () => {
    for (let i = 0; i < 5; i++) await push(A)
    await push(B)

    const primera = await claim(h.db, { worker: 'w1', batch: 10, concurrencyPerProject: 2 })
    expect(primera.filter((j) => j.projectId === A)).toHaveLength(2)
    expect(primera.filter((j) => j.projectId === B)).toHaveLength(1)

    // A ya tiene 2 en vuelo: no recibe más hasta que libere.
    const segunda = await claim(h.db, { worker: 'w1', batch: 10, concurrencyPerProject: 2 })
    expect(segunda.filter((j) => j.projectId === A)).toHaveLength(0)
  })

  it('al liberar, el proyecto vuelve a recibir', async () => {
    for (let i = 0; i < 3; i++) await push(A)
    const primera = await claim(h.db, { worker: 'w1', batch: 10, concurrencyPerProject: 1 })
    expect(primera).toHaveLength(1)
    await ack(h.db, primera[0]!)
    const segunda = await claim(h.db, { worker: 'w1', batch: 10, concurrencyPerProject: 1 })
    expect(segunda).toHaveLength(1)
  })
})

describe('fallos', () => {
  const retryable = new ContentOsError('la API tosió', { class: 'retryable' })
  const terminal = new ContentOsError('petición inválida', { class: 'terminal' })

  it('un error reintentable vuelve a la cola con espera', async () => {
    await push(A, { maxAttempts: 3 })
    const [job] = await claim(h.db, { worker: 'w1' })
    const out = await fail(h.db, job!, retryable)
    expect(out.disposition).toBe('retry')
    expect(out.nextAttemptAt!.getTime()).toBeGreaterThan(Date.now())
    expect((await queueStats(h.db)).ready).toBe(1)
  })

  it('un error terminal NO se reintenta aunque queden intentos', async () => {
    await push(A, { maxAttempts: 5 })
    const [job] = await claim(h.db, { worker: 'w1' })
    const out = await fail(h.db, job!, terminal)
    expect(out.disposition).toBe('dead')
    expect((await queueStats(h.db)).dead).toBe(1)
  })

  it('agotar intentos manda a la cola de muertos', async () => {
    await push(A, { maxAttempts: 2 })
    for (let i = 0; i < 2; i++) {
      const [job] = await claim(h.db, { worker: 'w1' })
      await fail(h.db, job!, retryable, new Date(Date.now() - 60_000))
    }
    expect((await queueStats(h.db)).dead).toBe(1)
    const dl = await h.db.withProject(A, (sql) => sql.query('select * from dead_letters'))
    expect(dl).toHaveLength(1)
  })

  it('rate_limited respeta el Retry-After en vez de adivinar', async () => {
    await push(A, { maxAttempts: 3 })
    const [job] = await claim(h.db, { worker: 'w1' })
    const now = new Date()
    const out = await fail(
      h.db,
      job!,
      new ContentOsError('cuota', { class: 'rate_limited', retryAfterMs: 3_600_000 }),
      now,
    )
    expect(out.nextAttemptAt!.getTime() - now.getTime()).toBe(3_600_000)
  })
})

describe('leases', () => {
  it('un lease vencido devuelve el trabajo a la cola', async () => {
    await push(A)
    const [job] = await claim(h.db, { worker: 'muerto', leaseSeconds: 60 })
    expect(job).toBeDefined()
    expect((await queueStats(h.db)).running).toBe(1)

    // El worker murió: simulamos que su lease caducó.
    await h.db.withSystem((sql) =>
      sql.query(`update jobs set lease_until = now() - interval '1 minute'`),
    )
    expect(await reapExpiredJobs(h.db)).toBe(1)
    expect((await queueStats(h.db)).ready).toBe(1)

    const recuperado = await claim(h.db, { worker: 'vivo' })
    expect(recuperado).toHaveLength(1)
    expect(recuperado[0]?.attempts).toBe(2)
  })
})

describe('backoff', () => {
  it('crece con el intento y respeta el techo', async () => {
    const max = (n: number) => backoffMs(n, { baseMs: 1000, capMs: 10_000, random: () => 1 })
    expect(max(1)).toBe(1000)
    expect(max(2)).toBe(2000)
    expect(max(5)).toBe(10_000)
    expect(max(50)).toBe(10_000)
  })

  it('el jitter reparte: nunca por debajo de la base ni por encima del exponencial', async () => {
    for (let i = 0; i < 50; i++) {
      const v = backoffMs(4, { baseMs: 1000, capMs: 60_000 })
      expect(v).toBeGreaterThanOrEqual(1000)
      expect(v).toBeLessThanOrEqual(8000)
    }
  })
})
