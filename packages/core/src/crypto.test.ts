import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  cifrar,
  descifrar,
  enmascarar,
  igualSeguro,
  leerKek,
  secretoAleatorio,
  type ContextoCredencial,
} from './crypto'

const KEK = randomBytes(32)
const OTRA_KEK = randomBytes(32)

const ctx = (over: Partial<ContextoCredencial> = {}): ContextoCredencial => ({
  projectId: '01920000-0000-7000-8000-000000000001',
  provider: 'youtube',
  label: 'default',
  ...over,
})

describe('ida y vuelta', () => {
  it('lo cifrado se recupera igual', () => {
    const c = cifrar('ya29.token-secreto', ctx(), KEK)
    expect(descifrar(c, ctx(), KEK)).toBe('ya29.token-secreto')
  })

  it('el mismo secreto cifrado dos veces da resultados distintos', () => {
    const a = cifrar('mismo', ctx(), KEK)
    const b = cifrar('mismo', ctx(), KEK)
    // Nonce aleatorio por registro: sin esto, dos filas iguales delatarían que
    // guardan lo mismo sin necesidad de descifrar ninguna.
    expect(a.ciphertext.equals(b.ciphertext)).toBe(false)
    expect(descifrar(a, ctx(), KEK)).toBe(descifrar(b, ctx(), KEK))
  })

  it('acepta acentos y emoji sin romperse', () => {
    const raro = 'contraseña·ñ·🔐·日本'
    expect(descifrar(cifrar(raro, ctx(), KEK), ctx(), KEK)).toBe(raro)
  })
})

describe('el cifrado está atado a su sitio', () => {
  /**
   * La propiedad que más importa: aunque alguien con acceso de escritura a la
   * base copiara la credencial de un proyecto a otro, no descifra. El
   * aislamiento deja de depender de que las consultas estén bien escritas.
   */
  it('una credencial de otro proyecto NO descifra', () => {
    const guardado = cifrar('token-de-vacas', ctx(), KEK)
    expect(() =>
      descifrar(guardado, ctx({ projectId: '01920000-0000-7000-8000-000000000002' }), KEK),
    ).toThrow(/no pertenece a este proyecto|clave maestra/i)
  })

  it('cambiar el proveedor tampoco cuela', () => {
    const guardado = cifrar('token', ctx({ provider: 'youtube' }), KEK)
    expect(() => descifrar(guardado, ctx({ provider: 'tiktok' }), KEK)).toThrow()
  })

  it('cambiar la etiqueta tampoco', () => {
    const guardado = cifrar('token', ctx({ label: 'principal' }), KEK)
    expect(() => descifrar(guardado, ctx({ label: 'secundaria' }), KEK)).toThrow()
  })

  it('con otra clave maestra no se abre', () => {
    const guardado = cifrar('token', ctx(), KEK)
    expect(() => descifrar(guardado, ctx(), OTRA_KEK)).toThrow()
  })

  /** GCM autentica: un ciphertext tocado falla en vez de devolver basura. */
  it('un ciphertext manipulado se detecta', () => {
    const guardado = cifrar('token', ctx(), KEK)
    guardado.ciphertext[0] = guardado.ciphertext[0]! ^ 0xff
    expect(() => descifrar(guardado, ctx(), KEK)).toThrow()
  })

  it('un ciphertext truncado se detecta', () => {
    const guardado = cifrar('token', ctx(), KEK)
    guardado.ciphertext = guardado.ciphertext.subarray(0, 4)
    expect(() => descifrar(guardado, ctx(), KEK)).toThrow(/truncada/)
  })

  /**
   * El error no dice qué falló. Distinguir «clave equivocada» de «esto es de
   * otro proyecto» le daría pistas a quien esté probando.
   */
  it('el mensaje de error no revela cuál de las dos cosas pasó', () => {
    const guardado = cifrar('token', ctx(), KEK)
    let a = ''
    let b = ''
    try {
      descifrar(guardado, ctx(), OTRA_KEK)
    } catch (e) {
      a = (e as Error).message
    }
    try {
      descifrar(guardado, ctx({ projectId: 'otro' }), KEK)
    } catch (e) {
      b = (e as Error).message
    }
    expect(a).toBe(b)
  })
})

describe('la clave maestra', () => {
  it('sin configurar devuelve null en vez de reventar', () => {
    expect(leerKek({})).toBeNull()
    expect(leerKek({ CONTENTOS_KEK: '   ' })).toBeNull()
  })

  it('una clave con formato incorrecto se rechaza al leerla, no al usarla', () => {
    expect(() => leerKek({ CONTENTOS_KEK: 'demasiado-corta' })).toThrow(/64 caracteres/)
    expect(() => leerKek({ CONTENTOS_KEK: 'zz'.repeat(32) })).toThrow(/hexadecimales/)
  })

  it('una clave válida se lee como 32 bytes', () => {
    const k = leerKek({ CONTENTOS_KEK: 'ab'.repeat(32) })
    expect(k?.length).toBe(32)
  })
})

describe('utilidades', () => {
  it('la comparación segura funciona como una normal', () => {
    expect(igualSeguro('abc', 'abc')).toBe(true)
    expect(igualSeguro('abc', 'abd')).toBe(false)
    expect(igualSeguro('abc', 'abcd')).toBe(false)
  })

  it('los secretos aleatorios no se repiten', () => {
    const muchos = new Set(Array.from({ length: 200 }, () => secretoAleatorio()))
    expect(muchos.size).toBe(200)
  })

  it('enmascarar deja reconocer sin exponer', () => {
    expect(enmascarar('ya29.abcdefghij1234')).toBe('••••1234')
    expect(enmascarar('corto')).toBe('••••••••')
  })
})
