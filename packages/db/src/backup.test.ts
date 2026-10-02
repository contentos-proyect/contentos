import { describe, it, expect } from 'vitest'
import { claveBackup, cifrarBackup, descifrarBackup } from './backup'
describe('backup autenticado', () => {
  const key = claveBackup('ab'.repeat(32))
  it('restaura exactamente el contenido y no expone texto', () => {
    const input = Buffer.from('datos privados de recuperación')
    const encrypted = cifrarBackup(input, key)
    expect(encrypted.includes(input)).toBe(false)
    expect(descifrarBackup(encrypted, key)).toEqual(input)
    expect(cifrarBackup(input, key)).not.toEqual(encrypted)
  })
  it('rechaza alteraciones y claves equivocadas', () => {
    const encrypted = cifrarBackup(Buffer.from('secreto'), key)
    expect(() => descifrarBackup(encrypted, claveBackup('cd'.repeat(32)))).toThrow()
    encrypted[encrypted.length - 1] = encrypted[encrypted.length - 1]! ^ 1
    expect(() => descifrarBackup(encrypted, key)).toThrow()
    expect(() => claveBackup('clave-corta')).toThrow()
  })
})
