import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import { anotarFallo, intentoFrenado, olvidarFallos } from './freno-login'

let h: TestHarness

beforeAll(async () => {
  h = await createTestDb()
}, 60_000)
afterAll(async () => await h?.close())
beforeEach(async () => {
  await h.db.withSystem((sql) => sql.query(`delete from login_intentos`))
})

const fallar = async (veces: number, email: string, ip: string) => {
  for (let i = 0; i < veces; i++) await anotarFallo(h.db, email, ip)
}

describe('el freno de contraseñas', () => {
  it('frena a la quinta contraseña mala, sin importar mayúsculas', async () => {
    await fallar(4, 'dueno@ejemplo.test', '1.1.1.1')
    expect(await intentoFrenado(h.db, 'dueno@ejemplo.test', '1.1.1.1')).toBe(false)
    await anotarFallo(h.db, 'Dueno@Ejemplo.test', '1.1.1.1')
    expect(await intentoFrenado(h.db, 'dueno@ejemplo.test', '1.1.1.1')).toBe(true)
  })

  it('un atacante desde otra IP no deja fuera al dueño', async () => {
    await fallar(6, 'dueno@ejemplo.test', '6.6.6.6')
    expect(await intentoFrenado(h.db, 'dueno@ejemplo.test', '1.1.1.1')).toBe(false)
  })

  it('probar muchos correos desde una IP también frena', async () => {
    for (let i = 0; i < 20; i++) await anotarFallo(h.db, `c${i}@ejemplo.test`, '6.6.6.6')
    expect(await intentoFrenado(h.db, 'otro@ejemplo.test', '6.6.6.6')).toBe(true)
  })

  it('acertar borra los fallos, y no guarda ni el correo ni la IP en claro', async () => {
    await fallar(3, 'dueno@ejemplo.test', '1.1.1.1')
    const filas = await h.db.withSystem((sql) =>
      sql.query<{ clave: string }>(`select clave from login_intentos`),
    )
    expect(JSON.stringify(filas)).not.toMatch(/ejemplo|1\.1\.1\.1/)
    await olvidarFallos(h.db, 'dueno@ejemplo.test', '1.1.1.1')
    const quedan = await h.db.withSystem((sql) => sql.query(`select 1 from login_intentos`))
    expect(quedan).toHaveLength(0)
  })

  it('una ventana caducada vuelve a empezar la cuenta', async () => {
    await fallar(4, 'dueno@ejemplo.test', '1.1.1.1')
    await h.db.withSystem((sql) =>
      sql.query(`update login_intentos set desde = now() - interval '2 hours'`),
    )
    await anotarFallo(h.db, 'dueno@ejemplo.test', '1.1.1.1')
    expect(await intentoFrenado(h.db, 'dueno@ejemplo.test', '1.1.1.1')).toBe(false)
  })
})
