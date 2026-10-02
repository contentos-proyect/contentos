import { afterAll, beforeAll, it, expect, vi } from 'vitest'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import { parseWorkflowSpec, type ProjectId } from '@contentos/core'
import { createRun, HandlerRegistry, tick } from '@contentos/engine'
import { createTendencias, tendenciasDeRespuesta } from './recoger'
let h: TestHarness
let p: ProjectId
beforeAll(async () => {
  h = await createTestDb()
  p = await h.createProject('trends-test')
}, 60_000)
afterAll(async () => h?.close())
it('no convierte estadísticas ausentes en visitas ni inventa IDs', () => {
  expect(
    tendenciasDeRespuesta({
      items: [
        { id: 'dQw4w9WgXcQ', snippet: { title: 'x' }, statistics: { viewCount: '20' } },
        { id: 'dQw4w9WgXcQ', snippet: { title: 'x' } },
        { id: 'dQw4w9WgXcQ', snippet: { title: 'x' }, statistics: { viewCount: null } },
        { id: 'dQw4w9WgXcQ', snippet: { title: 'x' }, statistics: { viewCount: '' } },
        null,
      ],
    }),
  ).toEqual([{ id: 'dQw4w9WgXcQ', title: 'x', views: 20, likes: null }])
})
it('recoge solo datos reales, deduplica la cuota diaria y conserva aislamiento', async () => {
  const buscar = vi.fn<typeof fetch>().mockResolvedValue(
    new Response(
      JSON.stringify({
        items: [
          {
            id: 'dQw4w9WgXcQ',
            snippet: { title: 'Ropa infantil cómoda' },
            statistics: { viewCount: '200', likeCount: '8' },
          },
        ],
      }),
    ),
  )
  await h.db.withProject(p, (sql) =>
    sql.query(
      `insert into project_config_revisions(project_id,revision,config,changed_by) values($1,1,$2,'test')`,
      [p, JSON.stringify({ content: { topics: ['ropa infantil'] } })],
    ),
  )
  const registry = new HandlerRegistry().register(
    'trends.collect',
    createTendencias({ fetch: buscar, token: async () => 'fake-token' }),
  )
  const spec = parseWorkflowSpec({
    key: 'trends.cycle',
    version: 1,
    steps: [{ key: 'trends', uses: 'trends.collect' }],
  })
  for (let i = 0; i < 2; i++) {
    await createRun(h.db, {
      projectId: p,
      spec,
      trigger: { type: 'manual', detail: { origin: 'user' } },
    })
    await tick({ db: h.db, registry, worker: 'test' })
  }
  expect(buscar).toHaveBeenCalledTimes(1)
  expect(
    await h.db.withProject(p, (sql) => sql.query('select views,likes from trend_snapshots')),
  ).toMatchObject([{ views: 200, likes: 8 }])
  expect(
    (await h.db.withProject(p, (sql) => sql.query('select id from knowledge_items'))).length,
  ).toBe(1)
  const other = await h.createProject('trends-other')
  expect(
    await h.db.withProject(other, (sql) => sql.query('select id from trend_snapshots')),
  ).toEqual([])
})
