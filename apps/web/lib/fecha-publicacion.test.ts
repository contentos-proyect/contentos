import { describe, expect, it } from 'vitest'
import { fechaDelFormulario, fechaParaFormulario } from './fecha-publicacion'

describe('el reloj que ve el dueño es el que se programa', () => {
  it.each([
    ['America/Lima', '2026-10-18T14:37', '2026-10-18T19:37:00.000Z'],
    ['America/Caracas', '2026-10-18T00:05', '2026-10-18T04:05:00.000Z'],
    ['Asia/Tokyo', '2026-10-18T00:05', '2026-10-17T15:05:00.000Z'],
    ['Asia/Kathmandu', '2026-10-18T08:17', '2026-10-18T02:32:00.000Z'],
  ])('%s conserva día y minuto', (zona, local, utc) => {
    expect(fechaDelFormulario(local, zona).toISOString()).toBe(utc)
    expect(fechaParaFormulario(utc, zona)).toBe(local)
  })
  it.each(['2026-02-31T12:00', '2026-10-18T24:01', '2026-10-18T12:60', 'ayer'])(
    'rechaza %s',
    (v) => {
      expect(() => fechaDelFormulario(v, 'America/Lima')).toThrow()
    },
  )
  it('rechaza zonas inexistentes', () => {
    expect(() => fechaDelFormulario('2026-10-18T12:00', 'Inventada/No')).toThrow()
  })
  it('no adivina una hora inexistente o repetida por horario de verano', () => {
    expect(() => fechaDelFormulario('2026-03-29T02:30', 'Europe/Madrid')).toThrow()
    expect(() => fechaDelFormulario('2026-10-25T02:30', 'Europe/Madrid')).toThrow()
  })
})
