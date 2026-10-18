import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import type { ProjectId } from '@contentos/core'
import { createRunBatch, tick } from '@contentos/engine'
import { createRegistry, PUBLICACION_MANUAL_WORKFLOW } from '@contentos/agents'
import { guardarObjeto } from '@contentos/db'
import { reprogramarPublicacion } from './reprogramar'
let h: TestHarness, p: ProjectId
beforeAll(async () => {
  h = await createTestDb()
  p = await h.createProject('reprogramar')
}, 60_000)
afterAll(async () => await h?.close())
it('adelantar cambia la cita del trabajo; el reloj distingue una cita vencida de un borrador', async () => {
  const datos = await h.db.withProject(p, async (sql) => {
    const c = await sql.one<{ id: string }>(
      `insert into channels(project_id,platform,external_account_id) values($1,'instagram','123') returning id`,
      [p],
    )
    const o = await guardarObjeto(sql, p, {
      body: new Uint8Array([1, 2, 3]),
      mimeType: 'image/jpeg',
      carpeta: 'prueba',
    })
    const a = await sql.one<{ id: string }>(
      `insert into assets(project_id,kind,origin,storage_key,status,checksum) values($1,'image','upload',$2,'ready',$3) returning id`,
      [p, o.key, Buffer.from([1, 2, 3])],
    )
    return { c, a }
  })
  const futuro = new Date(Date.now() + 86400000)
  const [r] = await createRunBatch(h.db, [
    {
      projectId: p,
      spec: PUBLICACION_MANUAL_WORKFLOW,
      trigger: { type: 'manual', detail: { origin: 'user' } },
      idempotencyKey: randomUUID(),
      input: {
        titulo: 'Cita',
        texto: 'Foto',
        canales: [datos.c.id],
        activos: [datos.a.id],
        cuando: futuro.toISOString(),
      },
    },
  ])
  const deps = {
    db: h.db,
    registry: createRegistry({ publish: { publishers: [] } }),
    worker: 'test',
  }
  for (let n = 0; n < 3; n++) await tick(deps, { batch: 5, lanes: ['inline'] })
  const urgente = () =>
    h.db.withSystem((sql) => sql.one<{ v: boolean }>(`select app.reloj_cita_vencida() as v`))
  expect((await urgente()).v).toBe(false)
  await h.db.withProject(p, (sql) =>
    sql.query(`update approvals set status='approved' where run_id=$1`, [r]),
  )
  for (let n = 0; n < 3; n++) await tick(deps, { batch: 5, lanes: ['inline'] })
  expect((await urgente()).v).toBe(false)
  const pub = await h.db.withProject(p, (sql) =>
    sql.one<{ id: string }>(`select id from publications`),
  )
  const antes = new Date(Date.now() - 1000)
  expect(await reprogramarPublicacion(h.db, p, pub.id, antes)).toBe(true)
  const j = await h.db.withProject(p, (sql) =>
    sql.one<{ run_after: Date }>(
      `select run_after from jobs where state='ready' and payload->>'runId'=$1`,
      [r],
    ),
  )
  expect(j.run_after.toISOString()).toBe(antes.toISOString())
  expect((await urgente()).v).toBe(true)
  await h.db.withProject(p, (sql) =>
    sql.query(`update runs set cancel_requested=true where id=$1`, [r]),
  )
  expect((await urgente()).v).toBe(false)
})
