import { describe, expect, it } from 'vitest'
import { createProjectScope } from './internal'
import { asProjectId } from './ids'
import {
  DEFAULT_POLICY,
  authorize,
  levelFor,
  recordApproval,
  recordRejection,
  type AutonomyPolicy,
} from './policy'
import { CAPABILITIES, type Capability } from './capabilities'

const P = asProjectId('11111111-1111-1111-1111-111111111111')
const scope = (caps: Capability[]) =>
  createProjectScope({ projectId: P, capabilities: caps, actor: 'agent:test' })

const req = (capability: Capability, origin: 'user' | 'schedule' | 'untrusted' = 'user') => ({
  action: 'test',
  capability,
  scope: scope([...CAPABILITIES]),
  originChain: [origin] as const,
})

describe('authorize', () => {
  it('deniega si el scope no tiene la capacidad', () => {
    const d = authorize({ ...req('PUBLISH'), scope: scope(['READ']) })
    expect(d.kind).toBe('deny')
  })

  it('READ y WRITE fluyen sin fricción', () => {
    expect(authorize(req('READ')).kind).toBe('allow')
    expect(authorize(req('WRITE')).kind).toBe('allow')
  })

  it('PUBLISH pide aprobación con la política por defecto', () => {
    expect(authorize(req('PUBLISH')).kind).toBe('require_approval')
  })

  it('PUBLISH se permite al llegar a nivel 2', () => {
    const policy: AutonomyPolicy = {
      ...DEFAULT_POLICY,
      levels: { PUBLISH: { level: 2, streak: 0 } },
    }
    expect(authorize(req('PUBLISH'), policy).kind).toBe('allow')
  })

  // El invariante de seguridad más importante del sistema.
  it.each(['DELETE', 'FINANCIAL', 'ADMIN'] as const)(
    '%s pide aprobación incluso configurada a nivel 3',
    (cap) => {
      const policy: AutonomyPolicy = {
        ...DEFAULT_POLICY,
        levels: { [cap]: { level: 3, streak: 0 } },
      }
      expect(levelFor(policy, cap)).toBe(0)
      expect(authorize(req(cap), policy).kind).toBe('require_approval')
    },
  )

  it('un origen contaminado tumba la autonomía por muy alta que sea (ADR-0009)', () => {
    const policy: AutonomyPolicy = {
      ...DEFAULT_POLICY,
      levels: { PUBLISH: { level: 3, streak: 0 } },
    }
    expect(authorize(req('PUBLISH', 'user'), policy).kind).toBe('allow')

    const tainted = authorize(req('PUBLISH', 'untrusted'), policy)
    expect(tainted.kind).toBe('require_approval')
    expect(tainted.kind === 'require_approval' && tainted.reason).toMatch(/no confiable/)
  })

  it('leer contenido no confiable sigue permitido: si no, no se puede investigar', () => {
    expect(authorize(req('READ', 'untrusted')).kind).toBe('allow')
  })
})

describe('rampa de confianza', () => {
  it('sube un nivel tras K aprobaciones consecutivas', () => {
    const state = { level: 1 as const, streak: 0 }
    let current: { level: number; streak: number } = state
    for (let i = 0; i < DEFAULT_POLICY.promoteAfter; i++) {
      current = recordApproval(current as never, 'PUBLISH')
    }
    expect(current.level).toBe(2)
    expect(current.streak).toBe(0)
    void state
  })

  it('un rechazo la tumba a cero de golpe', () => {
    expect(recordRejection()).toEqual({ level: 0, streak: 0 })
  })

  it('las capacidades gobernadas no suben nunca, por muchas aprobaciones', () => {
    let current = { level: 0, streak: 0 }
    for (let i = 0; i < 100; i++) current = recordApproval(current as never, 'DELETE')
    expect(current.level).toBe(0)
  })
})
