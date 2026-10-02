import { describe, expect, it, vi } from 'vitest'
import type { ModelRouter } from '@contentos/adapters'
import { consultarGino, preguntaAbierta } from './conversacion'
const contexto = { estado: ['Producción pendiente de comprobación'], proyectos: [], turnos: [] }
describe('conversación abierta de GINO', () => {
  it('contesta una pregunta general como información y no devuelve pasos ejecutables', async () => {
    const completar = vi.fn(async (_req, parse) => ({
      value: parse({
        titular: 'Qué es una copia',
        lineas: ['Una segunda versión recuperable de los datos.'],
      }),
      result: {},
    }))
    const r = await consultarGino('¿Qué es una copia de seguridad?', contexto, {
      completeJson: completar,
    } as unknown as Pick<ModelRouter, 'completeJson'>)
    expect(r.modo).toBe('consulta')
    expect(r.lineas.join(' ')).toContain('no he ejecutado acciones')
    expect(r).not.toHaveProperty('pasos')
    expect(completar.mock.calls[0]?.[0].messages[0].content).toContain('No tienes navegación web')
  })
  it('no envía secretos a un modelo', async () => {
    const completar = vi.fn()
    const r = await consultarGino('mi contraseña: unaClavePrivada123', contexto, {
      completeJson: completar,
    } as unknown as Pick<ModelRouter, 'completeJson'>)
    expect(completar).not.toHaveBeenCalled()
    expect(JSON.stringify(r)).not.toContain('unaClavePrivada123')
  })
  it('modelo caído o respuesta inválida no aparentan inteligencia disponible', async () => {
    const completar = vi.fn(async (_req, parse) => ({
      value: parse({ titular: 'Hecho', lineas: [], pasos: [{ tipo: 'publicar' }] }),
      result: {},
    }))
    const r = await consultarGino('explica la astronomía', contexto, {
      completeJson: completar,
    } as unknown as Pick<ModelRouter, 'completeJson'>)
    expect(r.titular).toContain('no tengo un modelo')
    expect(r.lineas).toContain(contexto.estado[0])
  })
  it('sin modelo mantiene un respaldo explícito, no una respuesta inventada', async () => {
    expect((await consultarGino('una pregunta', contexto, null)).titular).toContain(
      'no tengo un modelo',
    )
  })
  it('las consultas conceptuales no se confunden con ejecutar el plan', () => {
    expect(preguntaAbierta('explícame qué es Supabase')).toBe(true)
    expect(preguntaAbierta('¿Qué es una copia de seguridad?')).toBe(true)
    expect(preguntaAbierta('/estado')).toBe(true)
    expect(preguntaAbierta('prepara una campaña de siete días')).toBe(false)
  })
})
