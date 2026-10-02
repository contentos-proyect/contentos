import { describe, expect, it } from 'vitest'
import { explicarSalud } from './salud'

const bien = {
  healthy: true,
  clockHealthy: true,
  productionHealthy: true,
  integrationsHealthy: true,
  backupHealthy: true,
  vencidos: 0,
  recentDeadJobs: 0,
  consecutivePlanFailures: 0,
  delayedHeavyJobs: 0,
}
describe('GINO explica la salud real', () => {
  it('no dice todo en orden si solo funciona el reloj', () => {
    const r = explicarSalud({
      ...bien,
      healthy: false,
      productionHealthy: false,
      recentDeadJobs: 2,
      consecutivePlanFailures: 3,
    })
    expect(r.titular).not.toBe('Todo en orden.')
    expect(r.lineas.join(' ')).toContain('2 trabajos muertos')
    expect(r.lineas.join(' ')).toContain('3 fallos del plan')
  })
  it('nombra las conexiones y la copia pendientes sin inventar una avería del reloj', () => {
    const r = explicarSalud({
      ...bien,
      healthy: false,
      integrationsHealthy: false,
      backupHealthy: false,
    })
    expect(r.lineas).toHaveLength(2)
    expect(r.lineas.join(' ')).toContain('48 horas')
    expect(r.lineas.join(' ')).not.toContain('reloj')
  })
  it('la falta de tick reciente admite reposo; un trabajo vencido no', () => {
    expect(explicarSalud({ ...bien, healthy: false, clockHealthy: false }).lineas[0]).toContain(
      'reposo',
    )
    expect(
      explicarSalud({ ...bien, healthy: false, clockHealthy: false, vencidos: 1 }).lineas[0],
    ).toContain('atrasados')
  })
  it('solo declara todo en orden con todas las comprobaciones satisfactorias', () => {
    expect(explicarSalud(bien)).toEqual({ titular: 'Todo en orden.', lineas: [] })
  })
})
