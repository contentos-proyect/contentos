import { describe, expect, it } from 'vitest'
import {
  RITMO_AVISOS_S,
  RITMO_COMENTARIOS_S,
  RITMO_MINIMO_INVESTIGACION_S,
  ritmoDeInvestigacion,
} from './ritmos'

describe('los ritmos caben en el reloj', () => {
  it('la investigación nunca baja de tres horas, pida lo que pida la configuración', () => {
    expect(ritmoDeInvestigacion(900)).toBe(3 * 3600)
    expect(ritmoDeInvestigacion(0)).toBe(3 * 3600)
    expect(ritmoDeInvestigacion(undefined)).toBe(3 * 3600)
    expect(ritmoDeInvestigacion(6 * 3600)).toBe(6 * 3600)
  })

  it('lo programado deja sitio de sobra bajo las 48 llamadas diarias', () => {
    const porDia = (s: number) => Math.ceil((24 * 3600) / s)
    const programado =
      porDia(RITMO_MINIMO_INVESTIGACION_S) + // investigación
      porDia(RITMO_AVISOS_S) + // avisos
      porDia(RITMO_COMENTARIOS_S) + // comentarios
      porDia(6 * 3600) + // mantenimiento
      porDia(12 * 3600) + // plan
      porDia(24 * 3600) + // aprendizaje
      porDia(24 * 3600) // competencia
    // Doce de margen para lo que despiertan las ejecuciones sueltas, los
    // avisos por Telegram y los envíos aprobados.
    expect(programado).toBeLessThanOrEqual(36)
  })
})
