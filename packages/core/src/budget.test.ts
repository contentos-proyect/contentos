import { describe, expect, it } from 'vitest'
import { PRIORITY, evaluateBudget } from './budget.js'

const snap = (spentCents: number, limitCents = 1000) => ({ spentCents, limitCents })

describe('evaluateBudget', () => {
  it('sin límite configurado no hay freno', () => {
    expect(evaluateBudget(snap(999_999, 0), PRIORITY.low).kind).toBe('allow')
  })

  it('por debajo del 80% no avisa', () => {
    const d = evaluateBudget(snap(500), PRIORITY.normal)
    expect(d.kind).toBe('allow')
    expect(d.kind === 'allow' && d.notify).toBe(false)
  })

  it('al 80% permite pero avisa', () => {
    const d = evaluateBudget(snap(800), PRIORITY.normal)
    expect(d.kind).toBe('allow')
    expect(d.kind === 'allow' && d.notify).toBe(true)
  })

  it('al 90% pausa lo normal y lo bajo', () => {
    expect(evaluateBudget(snap(900), PRIORITY.normal).kind).toBe('defer')
    expect(evaluateBudget(snap(900), PRIORITY.low).kind).toBe('defer')
  })

  it('al 90% lo alto y lo crítico siguen', () => {
    expect(evaluateBudget(snap(900), PRIORITY.high).kind).toBe('allow')
    expect(evaluateBudget(snap(900), PRIORITY.critical).kind).toBe('allow')
  })

  // El sistema se queda quieto, no roto.
  it('agotado, solo sobrevive la prioridad crítica', () => {
    expect(evaluateBudget(snap(1000), PRIORITY.high).kind).toBe('defer')
    expect(evaluateBudget(snap(1000), PRIORITY.critical).kind).toBe('allow')
  })

  it('el coste estimado cuenta antes de gastarlo, no después', () => {
    expect(evaluateBudget(snap(700), PRIORITY.normal).kind).toBe('allow')
    expect(evaluateBudget(snap(700), PRIORITY.normal, 250).kind).toBe('defer')
  })
})
