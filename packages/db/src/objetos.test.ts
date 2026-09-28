import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ProjectId } from '@contentos/core'
import { guardarObjeto, leerObjetoParcial, medidaDeObjeto } from './objetos'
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
