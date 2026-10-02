import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import { acquireLock } from '@contentos/engine'
import { consultaInformativa } from './gino-consulta'
import type * as Queries from './queries'

const dobles = vi.hoisted(() => ({ completar: vi.fn(), leerEstado: vi.fn() }))
vi.mock('./engine', () => ({ modelRouter: async () => ({ completeJson: dobles.completar }) }))
vi.mock('./queries', async (importOriginal) => ({
  ...(await importOriginal<typeof Queries>()),
  listProjects: async () => [],
  systemStatus: dobles.leerEstado,
  turnosGinoGlobales: async () => [],
}))

let h: TestHarness
let usuario: string
beforeAll(async () => {
  h = await createTestDb()
  usuario = (
    await h.db.withSystem((sql) =>
      sql.one<{ id: string }>(
        "insert into users (email,password_hash) values ('consulta@test.invalid','fixture') returning id",
      ),
    )
  ).id
}, 60_000)
afterAll(async () => h.close())
beforeEach(async () => {
  dobles.completar.mockReset()
  dobles.leerEstado.mockReturnValue({
    diagnostico: { titular: 'Necesita atención.', lineas: ['Falta un backup verificado.'] },
  })
  await h.db.withSystem(async (sql) => {
    await sql.query('delete from gino_turnos')
    await sql.query('delete from system_locks')
  })
})

describe('consulta compartida web/Telegram, con almacenamiento real', () => {
  it('rechaza usuarios inexistentes antes de leer contexto o llamar modelos', async () => {
    await expect(
      consultaInformativa('00000000-0000-4000-8000-000000000001', 'hola', { database: h.db }),
    ).rejects.toThrow('no autorizado')
    expect(dobles.completar).not.toHaveBeenCalled()
  })
  it('un secreto no va al modelo ni queda en el historial', async () => {
    const r = await consultaInformativa(usuario, 'mi contraseña: unaClavePrivada123', {
      database: h.db,
    })
    expect(r.titular).toContain('No compartas')
    expect(dobles.completar).not.toHaveBeenCalled()
    const filas = await h.db.withSystem((sql) =>
      sql.query('select pregunta,respuesta from gino_turnos'),
    )
    expect(JSON.stringify(filas)).not.toContain('unaClavePrivada123')
  })
  it('el estado no usa modelos, queda guardado y libera el bloqueo', async () => {
    const r = await consultaInformativa(usuario, '/estado', { database: h.db })
    expect(r.titular).toBe('Necesita atención.')
    expect(dobles.completar).not.toHaveBeenCalled()
    expect(await acquireLock(h.db, `gino:consulta:${usuario}`, 'otra-peticion', 45)).toBe(true)
  })
  it('dos solicitudes simultáneas del mismo usuario no duplican el consumo', async () => {
    await acquireLock(h.db, `gino:consulta:${usuario}`, 'peticion-anterior', 45)
    const r = await consultaInformativa(usuario, 'explica una idea', { database: h.db })
    expect(r.titular).toContain('consulta anterior')
    expect(dobles.completar).not.toHaveBeenCalled()
  })
  it('limita consultas recientes sin afectar las rutas de aprobación', async () => {
    await h.db.withSystem((sql) =>
      sql.query(
        `insert into gino_turnos(user_id,pregunta,respuesta,estado)
         select $1,'fixture','{"modo":"consulta"}'::jsonb,'respondido' from generate_series(1,10)`,
        [usuario],
      ),
    )
    const r = await consultaInformativa(usuario, 'explica una idea', { database: h.db })
    expect(r.titular).toContain('cuota')
    expect(dobles.completar).not.toHaveBeenCalled()
  })
})
