import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ProjectId } from '@contentos/core'
import { guardarObjeto } from '@contentos/db'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import type { StepContext } from '@contentos/engine'
import { systemPrune } from './builtin'

let h: TestHarness
let P: ProjectId

const ctx = () =>
  ({
    db: { run: (fn: never) => h.db.withProject(P, fn) },
    emit: async () => {},
  }) as unknown as StepContext

/** Un vídeo terminado hace `dias` días, guardado en Postgres. */
async function video(dias: number, bytes = 1024): Promise<{ id: string; scriptId: string }> {
  return h.db.withProject(P, async (sql) => {
    const { id: scriptId } = await sql.one<{ id: string }>(
      `insert into scripts (project_id, hook) values ($1, 'Gancho') returning id`,
      [P],
    )
    const { id: edl } = await sql.one<{ id: string }>(
      `insert into video_edls (project_id, slug, spec, spec_hash, duration_ms, script_id)
       values ($1, $2, '{}', 'h', 1000, $3) returning id`,
      [P, randomUUID(), scriptId],
    )
    const relleno = new TextEncoder().encode(randomUUID().padEnd(bytes, 'x'))
    const objeto = await guardarObjeto(sql, P, {
      body: relleno,
      mimeType: 'video/mp4',
      carpeta: 'video',
    })
    const { id } = await sql.one<{ id: string }>(
      `insert into video_renders (project_id, edl_id, aspect, status, object_key, finished_at)
       values ($1, $2, '9:16', 'done', $3, now() - make_interval(days => $4::int)) returning id`,
      [P, edl, objeto.key, dias],
    )
    return { id, scriptId }
  })
}

const conservado = (id: string) =>
  h.db.withProject(P, async (sql) => {
    const r = await sql.one<{ object_key: string | null }>(
      `select object_key from video_renders where id = $1`,
      [id],
    )
    return r.object_key !== null
  })

beforeAll(async () => {
  h = await createTestDb()
  P = await h.createProject('limpieza', 'Limpieza')
}, 60_000)
afterAll(async () => await h?.close())
beforeEach(async () => {
  await h.db.withSystem(async (sql) => {
    for (const t of [
      'publications',
      'channels',
      'video_renders',
      'video_edls',
      'objects',
      'runs',
      'scripts',
    ])
      await sql.query(`delete from ${t}`)
  })
})

describe('la limpieza de vídeos', () => {
  it('suelta los de más de 30 días y deja los recientes', async () => {
    const viejo = await video(31)
    const reciente = await video(2)

    const r = (await systemPrune(ctx())) as { videos: number; fallos: unknown[] }

    expect(r.fallos).toEqual([])
    expect(r.videos).toBe(1)
    expect(await conservado(viejo.id)).toBe(false)
    expect(await conservado(reciente.id)).toBe(true)
  })

  it('nunca suelta el que aún espera publicarse, por viejo que sea', async () => {
    const pendiente = await video(60)
    await h.db.withProject(P, async (sql) => {
      const { id: canal } = await sql.one<{ id: string }>(
        `insert into channels (project_id, platform, external_account_id, handle)
         values ($1, 'youtube', 'cuenta', '@tienda') returning id`,
        [P],
      )
      await sql.query(
        `insert into publications (project_id, channel_id, platform, script_id, state, title, idempotency_key)
         values ($1, $2, 'youtube', $3, 'awaiting_approval', 'Vídeo', 'clave')`,
        [P, canal, pendiente.scriptId],
      )
    })

    await systemPrune(ctx())

    expect(await conservado(pendiente.id)).toBe(true)
  })

  it('nunca suelta el que una ejecución en marcha está usando', async () => {
    const enUso = await video(60)
    await h.db.withProject(P, (sql) =>
      sql.query(
        `insert into runs (project_id, workflow_key, workflow_version, spec, trigger, status)
         values ($1, 'publish.cycle', 1, '{}', $2::jsonb, 'awaiting_approval')`,
        [P, JSON.stringify({ input: { scriptId: enUso.scriptId } })],
      ),
    )

    await systemPrune(ctx())

    expect(await conservado(enUso.id)).toBe(true)
  })
})
