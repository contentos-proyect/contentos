import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ProjectId } from '@contentos/core'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import type { StepContext } from '@contentos/engine'
import { createSyncHistory } from './historial'
let h: TestHarness, p: ProjectId, otro: ProjectId
beforeAll(async () => {
  h = await createTestDb()
  p = await h.createProject('historial')
  otro = await h.createProject('ajeno')
  for (const project of [p, otro])
    await h.db.withProject(project, (sql) =>
      sql.query(
        `insert into channels(project_id,platform,external_account_id) values($1,'instagram','12345')`,
        [project],
      ),
    )
}, 60_000)
afterAll(async () => await h?.close())
function ctx(): StepContext {
  return {
    scope: { projectId: p, runId: null, actor: 'prueba' },
    db: { run: (fn) => h.db.withProject(p, fn) },
    input: {},
    params: {},
    outputs: {},
    signal: new AbortController().signal,
  } as StepContext
}
describe('historial oficial, sin inventar visión ni métricas', () => {
  it('importa una vez, no sigue enlaces de paginación y no mezcla cuentas', async () => {
    const f = vi.fn<typeof fetch>(async () =>
      Response.json({
        data: [
          {
            id: 'post-1',
            caption: 'Lo publicado realmente',
            timestamp: new Date().toISOString(),
            permalink: 'https://www.instagram.com/p/prueba/',
          },
        ],
        paging: { next: 'http://127.0.0.1/robar' },
      }),
    )
    const handler = createSyncHistory({ fetch: f, token: async () => 'solo-prueba' })
    const r = await handler(ctx())
    await handler(ctx())
    expect(r).toMatchObject({ importadas: 1, analisisVisual: false })
    expect(f).toHaveBeenCalledTimes(2)
    expect(
      await h.db.withProject(p, (sql) => sql.query(`select id from channel_post_history`)),
    ).toHaveLength(1)
    expect(
      await h.db.withProject(otro, (sql) => sql.query(`select id from channel_post_history`)),
    ).toHaveLength(0)
    expect(String(f.mock.calls[0]?.[0])).toMatch(/^https:\/\/graph.facebook.com\//)
  })
  it('sin permisos devuelve advertencia sin simular publicaciones', async () => {
    const handler = createSyncHistory({
      fetch: async () => new Response('', { status: 403 }),
      token: async () => 'solo-prueba',
    })
    expect(await handler(ctx())).toMatchObject({
      importadas: 0,
      avisos: ['instagram: historial no confirmado; revisa Conexiones y permisos'],
    })
  })
})
