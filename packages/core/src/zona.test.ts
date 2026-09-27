import { describe, expect, it } from 'vitest'
import { fechaLocalDeHoy, instanteUtc, zonaHorariaValida, ZONA_HORARIA_POR_DEFECTO } from './zona'

/**
 * La conversión que le faltaba a `content_plan_slots.hour` (RETOMAR §14, E1):
 * una fecha local y una hora en punto, en la zona del proyecto, convertidas al
 * instante UTC real que hay que guardar en `scheduled_for`.
 *
 * Las dos zonas de prueba no son intercambiables: Caracas tiene un desfase FIJO
 * (-04:00 desde 2016, sin horario de verano) y Madrid lo cambia dos veces al
 * año. Una función que solo se probara contra Caracas podría estar sumando el
 * desfase de HOY sin mirar la fecha pedida, y no fallaría ninguna prueba hasta
 * el día del cambio de hora.
 */
describe('instanteUtc', () => {
  it('América/Caracas: desfase fijo -04:00, en enero y en julio por igual', () => {
    expect(instanteUtc('2026-01-15', 9, 'America/Caracas').toISOString()).toBe(
      '2026-01-15T13:00:00.000Z',
    )
    expect(instanteUtc('2026-07-15', 9, 'America/Caracas').toISOString()).toBe(
      '2026-07-15T13:00:00.000Z',
    )
  })

  it('Europe/Madrid: invierno es CET (+01:00)', () => {
    expect(instanteUtc('2026-01-15', 9, 'Europe/Madrid').toISOString()).toBe(
      '2026-01-15T08:00:00.000Z',
    )
  })

  it('Europe/Madrid: verano es CEST (+02:00), la MISMA hora local cae distinto en UTC', () => {
    expect(instanteUtc('2026-07-15', 9, 'Europe/Madrid').toISOString()).toBe(
      '2026-07-15T07:00:00.000Z',
    )
  })

  it('cruza el adelanto de reloj de primavera (2026-03-29, +01:00 → +02:00) sin tabla propia', () => {
    // Medianoche todavía es CET: el cambio no ha ocurrido.
    expect(instanteUtc('2026-03-29', 0, 'Europe/Madrid').toISOString()).toBe(
      '2026-03-28T23:00:00.000Z',
    )
    // Las diez de la mañana ya son CEST: el cambio ocurrió a la 1:00 UTC.
    expect(instanteUtc('2026-03-29', 10, 'Europe/Madrid').toISOString()).toBe(
      '2026-03-29T08:00:00.000Z',
    )
  })

  it('cruza el atraso de reloj de otoño (2026-10-25, +02:00 → +01:00) sin tabla propia', () => {
    // Medianoche todavía es CEST.
    expect(instanteUtc('2026-10-25', 0, 'Europe/Madrid').toISOString()).toBe(
      '2026-10-24T22:00:00.000Z',
    )
    // Las diez de la mañana ya son CET.
    expect(instanteUtc('2026-10-25', 10, 'Europe/Madrid').toISOString()).toBe(
      '2026-10-25T09:00:00.000Z',
    )
  })

  it('los dos extremos del día: medianoche y las once de la noche', () => {
    expect(instanteUtc('2026-06-01', 0, 'America/Caracas').toISOString()).toBe(
      '2026-06-01T04:00:00.000Z',
    )
    expect(instanteUtc('2026-06-01', 23, 'America/Caracas').toISOString()).toBe(
      '2026-06-02T03:00:00.000Z',
    )
  })

  it('una zona al este de UTC empuja la fecha al día ANTERIOR', () => {
    // Tokio es +09:00: las cero horas del día 1 caen en el 31 de UTC.
    expect(instanteUtc('2026-06-01', 0, 'Asia/Tokyo').toISOString()).toBe(
      '2026-05-31T15:00:00.000Z',
    )
  })

  it('rechaza una fecha que no es YYYY-MM-DD', () => {
    expect(() => instanteUtc('1-2-2026', 9, 'America/Caracas')).toThrow()
    expect(() => instanteUtc('2026/01/15', 9, 'America/Caracas')).toThrow()
  })

  it('rechaza una hora fuera de 0-23', () => {
    expect(() => instanteUtc('2026-01-15', 24, 'America/Caracas')).toThrow()
    expect(() => instanteUtc('2026-01-15', -1, 'America/Caracas')).toThrow()
    expect(() => instanteUtc('2026-01-15', 9.5, 'America/Caracas')).toThrow()
  })
})

describe('fechaLocalDeHoy', () => {
  it('en Caracas (-04:00), la 1 de la madrugada UTC todavía es el día anterior', () => {
    const unaDeLaMadrugadaUtc = new Date('2026-05-10T01:00:00.000Z')
    expect(fechaLocalDeHoy('America/Caracas', unaDeLaMadrugadaUtc)).toBe('2026-05-09')
  })

  it('en Caracas, pasadas las 4 de la madrugada UTC ya es el día siguiente', () => {
    const cincoUtc = new Date('2026-05-10T05:00:00.000Z')
    expect(fechaLocalDeHoy('America/Caracas', cincoUtc)).toBe('2026-05-10')
  })

  it('en UTC, la fecha local coincide siempre con la fecha del instante', () => {
    expect(fechaLocalDeHoy('UTC', new Date('2026-05-10T00:00:00.000Z'))).toBe('2026-05-10')
    expect(fechaLocalDeHoy('UTC', new Date('2026-05-10T23:59:59.000Z'))).toBe('2026-05-10')
  })

  it('es EXACTAMENTE la inversa de instanteUtc a la hora 0: ida y vuelta sin perder el día', () => {
    for (const zona of ['America/Caracas', 'Europe/Madrid', 'Asia/Tokyo']) {
      const hoy = '2026-04-20'
      const instante = instanteUtc(hoy, 0, zona)
      expect(fechaLocalDeHoy(zona, instante)).toBe(hoy)
    }
  })
})

describe('zonaHorariaValida', () => {
  it('acepta zonas IANA reales, con y sin horario de verano', () => {
    expect(zonaHorariaValida('America/Caracas')).toBe(true)
    expect(zonaHorariaValida('Europe/Madrid')).toBe(true)
    expect(zonaHorariaValida('UTC')).toBe(true)
    expect(zonaHorariaValida(ZONA_HORARIA_POR_DEFECTO)).toBe(true)
  })

  it('rechaza texto que no es una zona', () => {
    expect(zonaHorariaValida('')).toBe(false)
    expect(zonaHorariaValida('no-es-una-zona')).toBe(false)
    expect(zonaHorariaValida('GMT+5')).toBe(false)
    expect(zonaHorariaValida('América/Caracas')).toBe(false) // con tilde: no es el identificador IANA
  })
})
