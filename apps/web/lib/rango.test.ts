import { describe, expect, it } from 'vitest'
import { resolverRango, TOPE_RANGO_BYTES } from './rango'

const TOTAL = 10_000_000 // 10 MB: mayor que el tope, como un vídeo de verdad.

describe('resolverRango', () => {
  it('sin cabecera, no hay rango que resolver', () => {
    expect(resolverRango(null, TOTAL)).toBeNull()
  })

  it('un tramo normal se respeta si cabe dentro del tope', () => {
    expect(resolverRango('bytes=100-199', TOTAL)).toEqual({ inicio: 100, fin: 199 })
  })

  it("'bytes=N-' pide hasta el final, pero nunca más de 4 MB", () => {
    const r = resolverRango('bytes=0-', TOTAL)
    expect(r).toEqual({ inicio: 0, fin: TOPE_RANGO_BYTES - 1 })
  })

  it('un tramo explícito más grande que el tope también se recorta', () => {
    const r = resolverRango(`bytes=0-${TOTAL - 1}`, TOTAL)
    expect(r).toEqual({ inicio: 0, fin: TOPE_RANGO_BYTES - 1 })
  })

  it('el sufijo bytes=-N pide los últimos N bytes', () => {
    expect(resolverRango('bytes=-500', TOTAL)).toEqual({ inicio: TOTAL - 500, fin: TOTAL - 1 })
  })

  it('un inicio más allá del final es inválido', () => {
    expect(resolverRango(`bytes=${TOTAL}-`, TOTAL)).toBe('invalido')
  })

  it('un fin antes que el inicio es inválido', () => {
    expect(resolverRango('bytes=100-50', TOTAL)).toBe('invalido')
  })

  it('una cabecera sin ningún número es inválida', () => {
    expect(resolverRango('bytes=-', TOTAL)).toBe('invalido')
  })

  it('varios tramos a la vez no se soportan: inválido, no "el primero"', () => {
    expect(resolverRango('bytes=0-10,20-30', TOTAL)).toBe('invalido')
  })

  it('una unidad que no es bytes es inválida', () => {
    expect(resolverRango('items=0-10', TOTAL)).toBe('invalido')
  })
})
