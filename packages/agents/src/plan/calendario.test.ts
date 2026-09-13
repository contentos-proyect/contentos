import { describe, expect, it } from 'vitest'
import {
  CADENCIA_POR_DEFECTO,
  calendario,
  diaDeLaSemana,
  normalizarCadencia,
  sumarDias,
} from './calendario'

/** 2026-09-14 es lunes. Todo lo de aquí cuenta desde ese lunes. */
const LUNES = '2026-09-14'

describe('fechas', () => {
  it('el lunes es 1 y el domingo 7', () => {
    expect(diaDeLaSemana(LUNES)).toBe(1)
    expect(diaDeLaSemana('2026-09-20')).toBe(7)
  })

  /** Sin esto, un plan que empieza el 30 de septiembre se iría a octubre mal. */
  it('sumar días cruza el mes y el año', () => {
    expect(sumarDias('2026-09-30', 1)).toBe('2026-10-01')
    expect(sumarDias('2026-12-31', 1)).toBe('2027-01-01')
    expect(sumarDias(LUNES, 30)).toBe('2026-10-14')
  })
})

describe('cadencia', () => {
  it('sin nada configurado, tres piezas por semana en tres canales', () => {
    expect(normalizarCadencia(undefined)).toEqual(CADENCIA_POR_DEFECTO)
  })

  it('no se cuela un día 9 ni una hora 40', () => {
    const c = normalizarCadencia({ days: [1, 9, 3, 0], hours: [40, 9, -2, 21] })
    expect(c.days).toEqual([1, 3])
    expect(c.hours).toEqual([9, 21])
  })

  it('descarta lo que no es número y ordena', () => {
    expect(normalizarCadencia({ days: ['lunes', 5, 2] }).days).toEqual([2, 5])
  })

  /** Veintiuna al día es ya absurdo; más es un error de quien escribió el spec. */
  it('el tope de piezas por semana no se puede pasar', () => {
    expect(normalizarCadencia({ piecesPerWeek: 500 }).piecesPerWeek).toBe(21)
    expect(normalizarCadencia({ piecesPerWeek: 0 }).piecesPerWeek).toBe(3)
  })
})

describe('calendario', () => {
  it('tres por semana en treinta días son trece piezas', () => {
    expect(calendario(LUNES, 30, CADENCIA_POR_DEFECTO)).toHaveLength(13)
  })

  it('el primer hueco es el primer día y el último cae dentro del rango', () => {
    const h = calendario(LUNES, 30, CADENCIA_POR_DEFECTO)
    expect(h[0]!.slotOn).toBe(LUNES)
    expect(h.at(-1)!.slotOn <= sumarDias(LUNES, 29)).toBe(true)
  })

  /**
   * La razón de repartir por posición y no «cada X días»: con un paso redondeado
   * la última semana se quedaba vacía.
   */
  it('reparte de punta a punta, sin dejar la última semana vacía', () => {
    const h = calendario(LUNES, 30, CADENCIA_POR_DEFECTO)
    const ultimaSemana = h.filter((x) => x.slotOn >= sumarDias(LUNES, 23))
    expect(ultimaSemana.length).toBeGreaterThanOrEqual(2)
  })

  it('rota los canales en el orden que se le da', () => {
    const h = calendario(LUNES, 7, { ...CADENCIA_POR_DEFECTO, piecesPerWeek: 3 })
    expect(h.map((x) => x.platform)).toEqual(['instagram', 'youtube', 'tiktok'])
  })

  it('cada canal recibe el formato que pide', () => {
    const h = calendario(LUNES, 7, {
      ...CADENCIA_POR_DEFECTO,
      platforms: ['youtube', 'tiktok', 'blog'],
    })
    expect(h.map((x) => x.format)).toEqual(['long', 'short', 'post'])
  })

  it('solo usa los días permitidos', () => {
    const h = calendario(LUNES, 30, { ...CADENCIA_POR_DEFECTO, days: [2, 4] })
    expect([...new Set(h.map((x) => diaDeLaSemana(x.slotOn)))].sort()).toEqual([2, 4])
  })

  it('rota las horas cuando se le dan', () => {
    const h = calendario(LUNES, 7, { ...CADENCIA_POR_DEFECTO, hours: [9, 20] })
    expect(h.map((x) => x.hour)).toEqual([9, 20, 9])
  })

  it('sin horas, los huecos no inventan una', () => {
    expect(calendario(LUNES, 7, CADENCIA_POR_DEFECTO).every((x) => x.hour === null)).toBe(true)
  })

  /** Dos por día era lo pedido: no se comprime la semana ni se pierde una pieza. */
  it('con más piezas que días válidos, caen varias el mismo día', () => {
    const h = calendario(LUNES, 7, { ...CADENCIA_POR_DEFECTO, piecesPerWeek: 14, days: [1, 2] })
    expect(h).toHaveLength(14)
    expect(new Set(h.map((x) => x.slotOn)).size).toBe(2)
  })

  it('un rango vacío o sin canales no da huecos', () => {
    expect(calendario(LUNES, 0, CADENCIA_POR_DEFECTO)).toEqual([])
    expect(calendario(LUNES, 30, { ...CADENCIA_POR_DEFECTO, platforms: [] })).toEqual([])
  })

  /** Un día válido que no existe en el rango no puede devolver un hueco inventado. */
  it('si ningún día del rango vale, no hay plan', () => {
    expect(calendario(LUNES, 3, { ...CADENCIA_POR_DEFECTO, days: [6, 7] })).toEqual([])
  })
})
