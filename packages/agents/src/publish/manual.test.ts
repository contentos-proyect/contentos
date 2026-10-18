import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ProjectId } from '@contentos/core'
import { guardarObjeto } from '@contentos/db'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import { createRunBatch, tick } from '@contentos/engine'
import type { PublishRequest, Publisher } from '@contentos/publish'
import { createRegistry } from '../builtin'
import { PUBLICACION_MANUAL_WORKFLOW, validarPublicacionManual } from './manual'

let h: TestHarness, p: ProjectId, otro: ProjectId, canal: string, imagen: string
let envios: PublishRequest[] = []
const publisher: Publisher = {
  platform: 'instagram',
  isAvailable: async () => ({ ok: true }),
  whoami: async () => ({ externalAccountId: 'tienda' }),
  publish: async (pedido) => {
    envios.push(pedido)
    return { externalId: randomUUID(), url: 'https://www.instagram.com/p/prueba/' }
  },
  findByIdempotency: async () => undefined,
}
const deps = () => ({
  db: h.db,
  registry: createRegistry({
    publish: {
      publishers: [],
      enVivo: async () => publisher,
      urlDeMedio: (_p, key) => `https://contentos.test/${key}`,
    },
  }),
  worker: 'prueba',
})
async function drenar() {
  for (let n = 0; n < 8; n++) {
    const r = await tick(deps(), { batch: 10, lanes: ['inline'], concurrencyPerProject: 4 })
    if (!r.processed && !r.runsCreated) break
  }
}
async function archivo(proyecto: ProjectId, kind = 'image') {
  return h.db.withProject(proyecto, async (sql) => {
    const o = await guardarObjeto(sql, proyecto, {
      body: new TextEncoder().encode(randomUUID()),
      mimeType: kind === 'image' ? 'image/jpeg' : 'video/mp4',
      carpeta: 'pruebas',
      origin: 'upload',
    })
    return (
      await sql.one<{ id: string }>(
        `insert into assets(project_id,kind,origin,storage_key,checksum,status,width,height)
      values($1,$2,'upload',$3,$4,'ready',1080,1920) returning id`,
        [proyecto, kind, o.key, Buffer.from(randomUUID())],
      )
    ).id
  })
}
async function cuenta(proyecto: ProjectId, red = 'instagram') {
  return (
    await h.db.withProject(proyecto, (sql) =>
      sql.one<{ id: string }>(
        `insert into channels(project_id,platform,external_account_id) values($1,$2,'tienda') returning id`,
        [proyecto, red],
      ),
    )
  ).id
}
function entrada(cambios: Record<string, unknown> = {}) {
  return validarPublicacionManual({
    titulo: 'Foto propia',
    texto: 'Una novedad de nuestra tienda',
    canales: [canal],
    activos: [imagen],
    cuando: new Date(Date.now() - 60_000).toISOString(),
    ...cambios,
  })
}
async function crear(cambios: Record<string, unknown> = {}, clave = randomUUID()) {
  const [r] = await createRunBatch(h.db, [
    {
      projectId: p,
      spec: PUBLICACION_MANUAL_WORKFLOW,
      trigger: { type: 'manual', detail: { origin: 'user' } },
      input: entrada(cambios),
      idempotencyKey: clave,
    },
  ])
  return r!
}
async function aprobar(run: string) {
  await h.db.withProject(p, (sql) =>
    sql.query(
      `update approvals set status='approved',decided_at=now(),decided_by='user:prueba' where run_id=$1 and status='pending'`,
      [run],
    ),
  )
  await drenar()
}
beforeAll(async () => {
  h = await createTestDb()
  p = await h.createProject('manual')
  otro = await h.createProject('ajeno')
}, 60_000)
afterAll(async () => await h?.close())
beforeEach(async () => {
  envios = []
  await h.db.withSystem(async (sql) => {
    for (const t of ['jobs', 'runs', 'approvals', 'publications', 'assets', 'objects', 'channels'])
      await sql.query(`delete from ${t}`)
  })
  canal = await cuenta(p)
  imagen = await archivo(p)
})

describe('publicaciones propias con permisos independientes', () => {
  it('no envía antes del permiso y aprobar A no envía B', async () => {
    const a = await crear({ titulo: 'Primera' }),
      b = await crear({ titulo: 'Segunda' })
    await drenar()
    expect(envios).toHaveLength(0)
    await aprobar(a)
    expect(envios.map((e) => e.title)).toEqual(['Primera'])
    expect(
      await h.db.withProject(p, (sql) =>
        sql.one<{ state: string }>(`select state from publications where run_id=$1`, [b]),
      ),
    ).toEqual({ state: 'planned' })
    await aprobar(b)
    expect(envios.map((e) => e.title)).toEqual(['Primera', 'Segunda'])
    await drenar()
    expect(envios).toHaveLength(2)
  })
  it('aprobar una cita futura no la adelanta', async () => {
    const fecha = new Date(Date.now() + 86400000).toISOString(),
      r = await crear({ cuando: fecha })
    await drenar()
    await aprobar(r)
    expect(envios).toHaveLength(0)
    const job = await h.db.withProject(p, (sql) =>
      sql.one<{ run_after: Date }>(
        `select run_after from jobs where state='ready' and payload->>'runId'=$1 and payload->>'stepKey'='send'`,
        [r],
      ),
    )
    expect(job.run_after.toISOString()).toBe(fecha)
  })
  it('repetir el mismo encargo es idempotente', async () => {
    const clave = randomUUID(),
      cuando = new Date(Date.now() + 86400000).toISOString()
    const a = await crear({ cuando }, clave),
      b = await crear({ cuando }, clave)
    expect(a).toBe(b)
    await drenar()
    const n = await h.db.withProject(p, (sql) =>
      sql.one<{ n: number }>(`select count(*)::int as n from publications`),
    )
    expect(n.n).toBe(1)
  })
  it.each(['cuenta', 'archivo'])('no acepta %s de otro proyecto', async (tipo) => {
    const r = await crear(
      tipo === 'cuenta' ? { canales: [await cuenta(otro)] } : { activos: [await archivo(otro)] },
    )
    await drenar()
    const estado = await h.db.withProject(p, (sql) =>
      sql.one<{ status: string }>(`select status from runs where id=$1`, [r]),
    )
    expect(estado.status).toBe('failed')
    expect(envios).toHaveLength(0)
    expect(
      await h.db.withProject(p, (sql) => sql.query(`select id from publications`)),
    ).toHaveLength(0)
  })
  it.each(['youtube', 'facebook'])('no promete un formato no soportado en %s', async (red) => {
    const c = await cuenta(p, red)
    await crear({
      canales: [c],
      activos: red === 'facebook' ? [imagen, await archivo(p)] : [imagen],
    })
    await drenar()
    expect(envios).toHaveLength(0)
    expect(
      await h.db.withProject(p, (sql) => sql.query(`select id from publications`)),
    ).toHaveLength(0)
  })
  it('rechaza fechas normalizadas, identificadores repetidos y secretos', () => {
    expect(() => entrada({ cuando: '2026-02-31T12:00:00.000Z' })).toThrow()
    expect(() => entrada({ canales: [canal, canal] })).toThrow()
    expect(() => entrada({ texto: 'api_key=credencial-ficticia-1234567890' })).toThrow()
  })
})
