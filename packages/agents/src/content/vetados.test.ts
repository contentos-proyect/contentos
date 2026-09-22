import { describe, expect, it } from 'vitest'
import { temasVetados } from './guardrails'

describe('temasVetados', () => {
  it('lee los temas vetados de Ajustes, sin vacíos ni valores que no sean texto', () => {
    expect(
      temasVetados({ content: { bannedTopics: ['política', '', '  ', 3, 'religión'] } }),
    ).toEqual(['política', 'religión'])
  })

  it('sin configuración no veta nada', () => {
    expect(temasVetados(undefined)).toEqual([])
    expect(temasVetados({ content: {} })).toEqual([])
  })
})
