import { describe, expect, it } from 'vitest'
import { firmarTestigo, testigoFirmado } from './testigo'

const KEK = 'a'.repeat(64)
const OTRA = 'b'.repeat(64)
const prod = { NODE_ENV: 'production', CONTENTOS_KEK: KEK }

describe('la cookie de sesión firmada', () => {
  it('devuelve el testigo si la firma es de este servidor', () => {
    const valor = firmarTestigo('testigo-aleatorio', prod)
    expect(testigoFirmado(valor, prod)).toBe('testigo-aleatorio')
  })

  // El caso medido en producción el 26/09/2026: una cookie inventada entraba.
  it('rechaza una cookie inventada, sin firma o con la firma cambiada', () => {
    expect(testigoFirmado('xxxxxxxx', prod)).toBeNull()
    expect(testigoFirmado('xxxxxxxx.', prod)).toBeNull()
    expect(testigoFirmado('.xxxxxxxx', prod)).toBeNull()
    const valor = firmarTestigo('testigo', prod)
    expect(testigoFirmado(valor.slice(0, -2) + 'AA', prod)).toBeNull()
    expect(testigoFirmado(`otro-testigo.${valor.split('.')[1]}`, prod)).toBeNull()
    expect(testigoFirmado(undefined, prod)).toBeNull()
  })

  it('una firma hecha con otra clave maestra no vale', () => {
    const ajena = firmarTestigo('testigo', { NODE_ENV: 'production', CONTENTOS_KEK: OTRA })
    expect(testigoFirmado(ajena, prod)).toBeNull()
  })

  it('en producción, sin clave maestra, no se firma ni se acepta nada', () => {
    const sinClave = { NODE_ENV: 'production' }
    expect(() => firmarTestigo('testigo', sinClave)).toThrow(/CONTENTOS_KEK/)
    const valor = firmarTestigo('testigo', { NODE_ENV: 'development' })
    expect(testigoFirmado(valor, sinClave)).toBeNull()
  })

  it('en local, sin clave maestra, el login sigue funcionando', () => {
    const local = { NODE_ENV: 'development' }
    expect(testigoFirmado(firmarTestigo('testigo', local), local)).toBe('testigo')
  })
})
