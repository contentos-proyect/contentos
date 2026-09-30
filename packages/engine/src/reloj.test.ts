import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { parseWorkflowSpec, type ProjectId } from '@contentos/core'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import { repairStalledRuns } from './reaper'

/**
 * `app.reloj_hay_trabajo()` (migraciones 0014 y 0027): la pregunta que hace
 * Postgres cada cinco minutos para decidir si despierta a la web. Si algo que
 * `tick()` sabe arreglar no cuenta aquí como trabajo, en producción no se
 * arregla hasta que otra cosa despierte a la web.
 */

let h: TestHarness
let P: ProjectId

const SPEC = parseWorkflowSpec({
  key: 'prueba.reloj',
  version: 1,
  steps: [{ key: 'a', uses: 'prueba.nada' }],
})

beforeAll(async () => {
  h = await createTestDb()
  P = await h.createProject('reloj')
}, 60_000)

afterAll(async () => await h?.close())

beforeEach(async () => {
  await h.db.withSystem(async (sql) => {
    await sql.query('delete from jobs')
    await sql.query('delete from runs')
    await sql.query('delete from schedules')
  })
})

const motivo = () =>
  h.db.withSystem((sql) =>
    sql.one<{ m: string | null }>(`select app.reloj_hay_trabajo() as m`).then((r) => r.m),
  )

/** Una ejecución como la deja un proceso que murió antes de avanzar el grafo. */
const sembrarEjecucion = (haceMin: number, estadoPaso = 'pending') =>
  h.db.withProject(P, async (sql) => {
    const run = await sql.one<{ id: string }>(
      `insert into runs (project_id, workflow_key, workflow_version, spec, trigger, status, created_at)
       values ($1, $2, 1, $3, '{"type":"manual","detail":{"origin":"user"}}', 'pending',
               now() - make_interval(mins => $4))
       returning id`,
      [P, SPEC.key, JSON.stringify(SPEC), haceMin],
    )
    await sql.query(
      `insert into run_steps (run_id, project_id, step_key, uses, lane, priority, max_attempts, status)
       values ($1, $2, 'a', 'prueba.nada', 'inline', 5, 1, $3)`,
      [run.id, P, estadoPaso],
    )
    return run.id
  })

describe('el reloj', () => {
  it('sin nada pendiente, no despierta a nadie', async () => {
    expect(await motivo()).toBeNull()
  })

  it('despierta por una ejecución atascada', async () => {
    await sembrarEjecucion(5)
    expect(await motivo()).toBe('ejecuciones atascadas')
  })

  it('una vez reparada, ya no la cuenta como atascada', async () => {
    await sembrarEjecucion(5)
    expect(await repairStalledRuns(h.db)).toBe(1)
    // Ahora su paso está en la cola, que es otro motivo (y el de siempre).
    expect(await motivo()).toBe('cola')
  })

  it('no confunde con atascada una que se está creando ahora mismo', async () => {
    await sembrarEjecucion(0)
    expect(await motivo()).toBeNull()
  })

  it('un paso listo o esperando aprobación no es un atasco', async () => {
    await sembrarEjecucion(5, 'awaiting_approval')
    expect(await motivo()).toBeNull()
  })

  /**
   * Una aprobación sin avisar despierta a la web para que salga el aviso por
   * Telegram, pero SOLO si hay a quién avisar: sin chat vinculado, despertar
   * sería gastar una llamada de Vercel para nada (0028).
   */
  it('despierta para avisar por Telegram solo si hay un chat vinculado', async () => {
    await h.db.withProject(P, (sql) =>
      sql.query(
        `insert into approvals (project_id, action, capability, payload, status)
         values ($1, 'publish.send', 'PUBLISH', '{}', 'pending')`,
        [P],
      ),
    )
    expect(await motivo()).toBeNull()

    const u = await h.db.withSystem((sql) =>
      sql.one<{ id: string }>(
        `insert into users (email, password_hash) values ('reloj@prueba.es', 'x') returning id`,
      ),
    )
    await h.db.withSystem((sql) =>
      sql.query(`insert into telegram_chats (chat_id, user_id) values (777, $1)`, [u.id]),
    )
    try {
      expect(await motivo()).toBe('avisos por telegram')
      // Ya avisada: no vuelve a despertar por ella.
      await h.db.withSystem((sql) => sql.query(`update approvals set notified_at = now()`))
      expect(await motivo()).toBeNull()
    } finally {
      await h.db.withSystem(async (sql) => {
        await sql.query(`delete from approvals`)
        await sql.query(`delete from telegram_chats`)
        await sql.query(`delete from users where id = $1`, [u.id])
      })
    }
  })
})
