import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ProjectId } from '@contentos/core'
import { guardarObjeto, leerObjeto, leerObjetoParcial, medidaDeObjeto } from './objetos'
import { createTestDb, type TestHarness } from './testing'

/**
 * `leerObjetoParcial` y `medidaDeObjeto` son las dos piezas que hacen posible
 * servir `Range` sin traer un vídeo entero a memoria (ruta
 * `api/media/[...ruta]`). Si el offset 0-based no se traduce bien al
 * `substring` 1-based de Postgres, el primer byte del rango sale corrido y
 * cualquier reproductor que pida un fragmento exacto lo ve.
 */

let h: TestHarness
let A: ProjectId

beforeAll(async () => {
  h = await createTestDb()
  A = await h.createProject('proyecto-video', 'Proyecto vídeo')
}, 60_000)

afterAll(async () => {
  await h?.close()
})

const CUERPO = Buffer.from('0123456789abcdefghij')

it('R2 guarda más de 8 MB fuera de Postgres y mantiene Range, identidad y aislamiento', async () => {
  vi.stubEnv('CONTENTOS_R2_ACCOUNT_ID', 'a'.repeat(32))
  vi.stubEnv('CONTENTOS_R2_ACCESS_KEY_ID', 'fake')
  vi.stubEnv('CONTENTOS_R2_SECRET_ACCESS_KEY', 'fake')
  vi.stubEnv('CONTENTOS_R2_BUCKET', 'contentos-test')
  const body = Buffer.alloc(9 * 1024 * 1024, 7)
  const buscar = vi.fn<typeof fetch>().mockImplementation(async (request) => {
    const r = request as Request
    if (r.method === 'PUT') return new Response(null, { status: 200 })
    if (r.headers.has('range')) return new Response(body.subarray(1, 5), { status: 206 })
    return new Response(body)
  })
  vi.stubGlobal('fetch', buscar)
  try {
    const object = await h.db.withProject(A, (sql) =>
      guardarObjeto(sql, A, { body, mimeType: 'video/mp4', carpeta: 'large' }),
    )
    expect(object.bytes).toBe(body.length)
    expect(
      await h.db.withProject(A, (sql) =>
        sql.one('select body,external_bytes from objects where key=$1', [object.key]),
      ),
    ).toMatchObject({ body: null, external_bytes: body.length })
    expect((await h.db.withProject(A, (sql) => leerObjeto(sql, object.key)))?.body.length).toBe(
      body.length,
    )
    expect(
      Buffer.from(
        (await h.db.withProject(A, (sql) => leerObjetoParcial(sql, object.key, 1, 4)))!.body,
      ),
    ).toEqual(body.subarray(1, 5))
    const requests = buscar.mock.calls.length
    expect(
      (
        await h.db.withProject(A, (sql) =>
          guardarObjeto(sql, A, { body, mimeType: 'video/mp4', carpeta: 'large' }),
        )
      ).nuevo,
    ).toBe(false)
    const b = await h.createProject('r2-other')
    expect(await h.db.withProject(b, (sql) => leerObjeto(sql, object.key))).toBeNull()
    expect(buscar.mock.calls.length).toBe(requests)
  } finally {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  }
}, 30_000)

describe('medidaDeObjeto', () => {
  it('da el tamaño y el tipo sin traer el cuerpo', async () => {
    const { key } = await h.db.withProject(A, (sql) =>
      guardarObjeto(sql, A, { body: CUERPO, mimeType: 'video/mp4', carpeta: 'video' }),
    )
    const medida = await h.db.withProject(A, (sql) => medidaDeObjeto(sql, key))
    expect(medida).toEqual({ mimeType: 'video/mp4', bytes: CUERPO.length })
  })

  it('null si la clave no existe', async () => {
    const medida = await h.db.withProject(A, (sql) => medidaDeObjeto(sql, 'video/no-existe.mp4'))
    expect(medida).toBeNull()
  })
})

describe('leerObjetoParcial', () => {
  it('el offset es 0-based: pedir desde 0 da el primer byte de verdad', async () => {
    const { key } = await h.db.withProject(A, (sql) =>
      guardarObjeto(sql, A, { body: CUERPO, mimeType: 'video/mp4', carpeta: 'video' }),
    )
    const trozo = await h.db.withProject(A, (sql) => leerObjetoParcial(sql, key, 0, 5))
    expect(Buffer.from(trozo!.body).toString()).toBe('01234')
  })

  it('un offset intermedio no se corre un byte (1-based de Postgres)', async () => {
    const { key } = await h.db.withProject(A, (sql) =>
      guardarObjeto(sql, A, { body: CUERPO, mimeType: 'video/mp4', carpeta: 'video' }),
    )
    // Bytes 10..14 de '0123456789abcdefghij' son 'abcde'.
    const trozo = await h.db.withProject(A, (sql) => leerObjetoParcial(sql, key, 10, 5))
    expect(Buffer.from(trozo!.body).toString()).toBe('abcde')
  })

  it('pedir más allá del final devuelve solo lo que queda, no rellena', async () => {
    const { key } = await h.db.withProject(A, (sql) =>
      guardarObjeto(sql, A, { body: CUERPO, mimeType: 'video/mp4', carpeta: 'video' }),
    )
    const trozo = await h.db.withProject(A, (sql) =>
      leerObjetoParcial(sql, key, CUERPO.length - 3, 100),
    )
    expect(Buffer.from(trozo!.body).toString()).toBe('hij')
  })

  it('null si la clave no existe', async () => {
    const trozo = await h.db.withProject(A, (sql) =>
      leerObjetoParcial(sql, 'video/no-existe', 0, 5),
    )
    expect(trozo).toBeNull()
  })
})
