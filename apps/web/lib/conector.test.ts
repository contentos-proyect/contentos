import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { asProjectId, type ProjectId } from '@contentos/core'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import { guardarObjeto } from '@contentos/db'
import { autorizarConector, encargoConector, variableConector } from './conector'
let h: TestHarness, p: ProjectId, c: string, a: string
beforeAll(async () => {
  h = await createTestDb()
  p = await h.createProject('conector')
  await h.db.withProject(p, async (sql) => {
    c = (
      await sql.one<{ id: string }>(
        `insert into channels(project_id,platform,external_account_id) values($1,'instagram','1') returning id`,
        [p],
      )
    ).id
    const o = await guardarObjeto(sql, p, {
      body: new Uint8Array([1, 2, 3]),
      mimeType: 'image/jpeg',
      carpeta: 'prueba',
    })
    a = (
      await sql.one<{ id: string }>(
        `insert into assets(project_id,kind,origin,storage_key,status,checksum) values($1,'image','upload',$2,'ready',$3) returning id`,
        [p, o.key, Buffer.from([1, 2, 3])],
      )
    ).id
  })
}, 60_000)
afterAll(async () => await h?.close())
describe('conector externo sin permisos de publicación', () => {
  it('se apaga sin clave; una clave no autoriza otro proyecto', () => {
    const key = 'credencial-ficticia-de-pruebas-sin-validez',
      env = { [variableConector(p)]: key }
    expect(autorizarConector(p, 'Bearer ' + key, {})).toBe(false)
    expect(autorizarConector(p, 'Bearer ' + key, env)).toBe(true)
    expect(autorizarConector(p, 'Bearer ' + 'x'.repeat(key.length), env)).toBe(false)
    expect(autorizarConector(asProjectId(randomUUID()), 'Bearer ' + key, env)).toBe(false)
    expect(autorizarConector(p, key, env)).toBe(false)
  })
  it('repetir el UUID crea un encargo, siempre de origen no confiable', async () => {
    const key = randomUUID(),
      input = {
        titulo: 'Desde n8n',
        texto: 'Borrador de prueba',
        canales: [c],
        activos: [a],
        cuando: new Date(Date.now() + 3600000).toISOString(),
      }
    const primero = await encargoConector(h.db, p, key, input),
      segundo = await encargoConector(h.db, p, key, input)
    expect(primero).toEqual(segundo)
    const fila = await h.db.withProject(p, (sql) =>
      sql.one<{ trigger: { detail: { origin: string } } }>(`select trigger from runs where id=$1`, [
        primero[0],
      ]),
    )
    expect(fila.trigger.detail.origin).toBe('untrusted')
    await expect(encargoConector(h.db, p, key, { ...input, texto: 'Otro texto' })).rejects.toThrow(
      /otras opciones/,
    )
  })
  it('no acepta identificadores ajenos ni claves de replay arbitrarias', async () => {
    const input = {
      titulo: 'Prueba',
      texto: 'Texto',
      canales: [c],
      activos: [randomUUID()],
      cuando: new Date(Date.now() + 3600000).toISOString(),
    }
    await expect(encargoConector(h.db, p, randomUUID(), input)).rejects.toThrow(/disponible/)
    await expect(encargoConector(h.db, p, 'sin-uuid', input)).rejects.toThrow(/UUID/)
  })
})
