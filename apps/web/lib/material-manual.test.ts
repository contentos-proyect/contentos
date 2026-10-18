import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import type { ProjectId } from '@contentos/core'
import { guardarFotosManuales, TOPE_CARGA_MANUAL } from './material-manual'
let h: TestHarness, p: ProjectId
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jrKsAAAAASUVORK5CYII=',
  'base64',
)
const foto = () => new File([png], 'foto.png', { type: 'image/png' })
beforeAll(async () => {
  h = await createTestDb()
  p = await h.createProject('fotos')
}, 60_000)
beforeEach(
  async () =>
    await h.db.withProject(p, async (sql) => {
      await sql.query('delete from assets')
      await sql.query('delete from objects')
    }),
)
afterAll(async () => await h?.close())
describe('carga manual sin modelos ni red', () => {
  it('conserva bytes, mide dimensiones y deduplica una repetición', async () => {
    const a = await guardarFotosManuales(h.db, p, [foto()]),
      b = await guardarFotosManuales(h.db, p, [foto()])
    expect(a).toEqual(b)
    const filas = await h.db.withProject(p, (sql) =>
      sql.query<{ width: number; height: number; mime_type: string }>(
        `select a.width,a.height,o.mime_type from assets a join objects o on o.key=a.storage_key`,
      ),
    )
    expect(filas).toEqual([{ width: 1, height: 1, mime_type: 'image/png' }])
  })
  it('un lote repetido se revierte, no deja media selección guardada', async () => {
    await expect(guardarFotosManuales(h.db, p, [foto(), foto()])).rejects.toThrow(/repetidas/)
    expect(await h.db.withProject(p, (sql) => sql.query('select id from assets'))).toHaveLength(0)
  })
  it('rechaza archivos disfrazados y cargas superiores al límite HTTP', async () => {
    await expect(
      guardarFotosManuales(h.db, p, [
        new File(['no soy una foto'], 'foto.jpg', { type: 'image/jpeg' }),
      ]),
    ).rejects.toThrow(/imagen válida/)
    await expect(
      guardarFotosManuales(h.db, p, [
        new File([new Uint8Array(TOPE_CARGA_MANUAL + 1)], 'foto.jpg', { type: 'image/jpeg' }),
      ]),
    ).rejects.toThrow(/4 MB/)
    expect(await h.db.withProject(p, (sql) => sql.query('select id from objects'))).toHaveLength(0)
  })
})
