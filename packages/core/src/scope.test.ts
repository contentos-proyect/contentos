import { describe, expect, it } from 'vitest'
import { ProjectScope } from './scope.js'
import { createProjectScope } from './internal.js'
import { asProjectId } from './ids.js'

const P = asProjectId('11111111-1111-1111-1111-111111111111')

const full = () =>
  createProjectScope({
    projectId: P,
    capabilities: ['READ', 'WRITE', 'PUBLISH'],
    actor: 'test',
  })

describe('ProjectScope', () => {
  it('no se puede construir sin la guarda del motor', () => {
    // Un `as any` tampoco sirve: la comprobación es en tiempo de ejecución.
    const fakeGuard = Symbol('impostor') as never
    expect(() => new ProjectScope(fakeGuard, { projectId: P, capabilities: [], actor: 'x' })).toThrow(
      /Solo el motor/,
    )
  })

  it('el motor sí lo construye', () => {
    expect(full().projectId).toBe(P)
  })

  it('narrow reduce capacidades', () => {
    const narrowed = full().narrow(['READ'])
    expect(narrowed.has('READ')).toBe(true)
    expect(narrowed.has('PUBLISH')).toBe(false)
  })

  it('narrow NUNCA amplía: un agente investigador no se auto-concede PUBLISH', () => {
    const research = full().narrow(['READ'])
    expect(() => research.narrow(['READ', 'PUBLISH'])).toThrow(/No se puede ampliar/)
  })

  it('require lanza si falta la capacidad', () => {
    expect(() => full().narrow(['READ']).require('DELETE')).toThrow(/no tiene la capacidad DELETE/)
  })
})
