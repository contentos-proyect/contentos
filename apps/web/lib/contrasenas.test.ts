import { describe, expect, it } from 'vitest'
import { hashearContrasena, normalizarEmail, verificarContrasena } from './contrasenas'

describe('contraseñas', () => {
  it('la contraseña correcta verifica', async () => {
    const guardado = await hashearContrasena('un secreto bastante largo')
    expect(await verificarContrasena('un secreto bastante largo', guardado)).toBe(true)
  })

  it('la contraseña incorrecta no verifica', async () => {
    const guardado = await hashearContrasena('un secreto bastante largo')
    expect(await verificarContrasena('un secreto bastante largn', guardado)).toBe(false)
    expect(await verificarContrasena('', guardado)).toBe(false)
  })

  /**
   * Dos usuarios con la misma contraseña deben tener hashes distintos. Si no,
   * el hash sería una huella reutilizable: quien viera la tabla sabría al
   * instante qué cuentas comparten contraseña, y una tabla precalculada las
   * rompería todas de una vez.
   */
  it('la misma contraseña da hashes distintos', async () => {
    const a = await hashearContrasena('idéntica')
    const b = await hashearContrasena('idéntica')
    expect(a).not.toEqual(b)
    expect(await verificarContrasena('idéntica', a)).toBe(true)
    expect(await verificarContrasena('idéntica', b)).toBe(true)
  })

  it('el formato guardado nombra su algoritmo', async () => {
    const guardado = await hashearContrasena('cualquiera')
    expect(guardado.startsWith('scrypt$')).toBe(true)
    expect(guardado.split('$')).toHaveLength(3)
  })

  /**
   * Un hash corrupto o de un algoritmo desconocido devuelve `false`, nunca
   * lanza. Lanzar aquí sería peor de lo que parece: una fila estropeada en la
   * tabla tumbaría la pantalla de login para todo el mundo.
   */
  it('un hash ilegible no verifica y no revienta', async () => {
    for (const basura of ['', 'basura', 'bcrypt$aa$bb', 'scrypt$', 'scrypt$aa', 'scrypt$aa$']) {
      expect(await verificarContrasena('lo que sea', basura)).toBe(false)
    }
  })
})

describe('normalización del correo', () => {
  it('quita espacios y baja a minúsculas', () => {
    expect(normalizarEmail('  Alberto@Ejemplo.COM ')).toBe('alberto@ejemplo.com')
  })

  /**
   * Importa porque la tabla tiene `unique` sobre el correo y `unique` sí
   * distingue mayúsculas. Sin normalizar, `A@x.com` y `a@x.com` serían dos
   * cuentas distintas para la base y la misma persona para todo lo demás.
   */
  it('dos escrituras del mismo correo colapsan en una', () => {
    expect(normalizarEmail('A@X.com')).toBe(normalizarEmail('a@x.COM'))
  })
})
