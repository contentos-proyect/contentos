import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ProjectId } from '@contentos/core'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import { claim, enqueue } from './queue'
import { runDueSchedules, upsertSchedule } from './scheduler'
import { HandlerRegistry } from './registry'
import { enEspera, estaEnPausa, pausarProyecto, pausarTodo, reanudarProyecto } from './pausa'
import type { EngineDeps } from './runner'

let h: TestHarness
let A: ProjectId
let B: ProjectId

beforeAll(async () => {
  h = await createTestDb()
  A = await h.createProject('pausa-a')
  B = await h.createProject('pausa-b')
}, 60_000)

afterAll(async () => await h?.close())

beforeEach(async () => {
  await h.db.withSystem(async (sql) => {
    await sql.query('delete from jobs')
    await sql.query('delete from runs')
    await sql.query('delete from schedules')
    await sql.query('delete from events')
    await sql.query(`update projects set status = 'active'`)
  })
})

const push = (p: ProjectId) =>
  h.db.withProject(p, (sql) => enqueue(sql, { projectId: p, payload: { n: 1 } }))

const deps = (): EngineDeps => ({ db: h.db, registry: new HandlerRegistry(), worker: 'w1' })

const eventos = (p: ProjectId) =>
  h.db.withProject(p, (sql) =>
    sql.query<{ kind: string; summary: string; actor: string }>(
      `select kind, summary, actor from events order by at`,
    ),
  )

describe('el interruptor', () => {
  it('pausar y reanudar dejan rastro, y repetirlo no', async () => {
    expect(await pausarProyecto(h.db, A, { motivo: 'se me fue de las manos' })).toEqual({
      cambiado: true,
      estado: 'paused',
    })
    expect(await estaEnPausa(h.db, A)).toBe(true)

    // El segundo no cambia nada: sin esto, cada clic escribiría un evento nuevo
    // y el registro contaría una historia que no pasó.
    expect(await pausarProyecto(h.db, A)).toEqual({ cambiado: false, estado: 'paused' })

    expect(await reanudarProyecto(h.db, A)).toEqual({ cambiado: true, estado: 'active' })
    expect(await reanudarProyecto(h.db, A)).toEqual({ cambiado: false, estado: 'active' })

    const e = await eventos(A)
    expect(e.map((x) => x.kind)).toEqual(['project.paused', 'project.resumed'])
    expect(e[0]?.summary).toMatch(/se me fue de las manos/)
    expect(e[0]?.actor).toBe('user:alberto')
  })

  it('un proyecto archivado no se pausa: no está trabajando', async () => {
    await h.db.withSystem((sql) =>
      sql.query(`update projects set status = 'archived' where id = $1`, [A]),
    )
    expect(await pausarProyecto(h.db, A)).toEqual({ cambiado: false, estado: 'archived' })
    expect(await eventos(A)).toHaveLength(0)
  })

  it('pausar todo para los activos y deja en paz a los que ya estaban parados', async () => {
    await pausarProyecto(h.db, A)
    const parados = await pausarTodo(h.db, { motivo: 'algo raro en las publicaciones' })
    expect(parados).toEqual([B])
    expect(await estaEnPausa(h.db, B)).toBe(true)
  })
})

describe('lo que la pausa detiene', () => {
  it('un proyecto en pausa no entrega trabajos, y el de al lado sí', async () => {
    await push(A)
    await push(B)
    await pausarProyecto(h.db, A)

    const lote = await claim(h.db, { worker: 'w1', batch: 10, concurrencyPerProject: 10 })
    expect(lote.map((j) => j.projectId)).toEqual([B])
  })

  /**
   * La propiedad que hace usable la parada: nada se cancela. Es lo que separa
   * «para» de «tira lo que estabas haciendo».
   */
  it('lo encolado espera y sigue al reanudar', async () => {
    await push(A)
    await pausarProyecto(h.db, A)
    expect(await claim(h.db, { worker: 'w1' })).toHaveLength(0)
    expect(await enEspera(h.db, A)).toBe(1)

    await reanudarProyecto(h.db, A)
    expect(await claim(h.db, { worker: 'w1' })).toHaveLength(1)
  })

  it('las programaciones vencidas no disparan, y al reanudar disparan una vez', async () => {
    await upsertSchedule(h.db, {
      projectId: A,
      key: 'mantenimiento',
      workflowKey: 'inexistente',
      intervalSeconds: 3600,
      firstRunAt: new Date(Date.now() - 60_000),
    })
    await pausarProyecto(h.db, A)

    // Ni crea ejecuciones ni se queja de un workflow que no existe: no llega a
    // mirarlo. Y, sobre todo, no reprograma.
    const parado = await runDueSchedules(deps())
    expect(parado).toEqual({ runsCreated: 0, skippedMissingWorkflow: [] })

    const antes = await h.db.withProject(A, (sql) =>
      sql.one<{ next_run_at: Date }>(
        `select next_run_at from schedules where key = 'mantenimiento'`,
      ),
    )
    expect(antes.next_run_at.getTime()).toBeLessThan(Date.now())

    await reanudarProyecto(h.db, A)
    const vuelta = await runDueSchedules(deps())
    expect(vuelta.skippedMissingWorkflow).toEqual(['mantenimiento → inexistente'])
  })

  it('un proyecto archivado tampoco dispara programaciones', async () => {
    await upsertSchedule(h.db, {
      projectId: A,
      key: 'mantenimiento',
      workflowKey: 'inexistente',
      intervalSeconds: 3600,
      firstRunAt: new Date(Date.now() - 60_000),
    })
    await h.db.withSystem((sql) =>
      sql.query(`update projects set status = 'archived' where id = $1`, [A]),
    )
    expect(await runDueSchedules(deps())).toEqual({ runsCreated: 0, skippedMissingWorkflow: [] })
  })
})
