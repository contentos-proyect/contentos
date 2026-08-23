import { describe, expect, it } from 'vitest'
import {
  extractNumericClaims,
  findConflicts,
  normalizar,
  normalizarUnidad,
  parseNumero,
  type NumericClaim,
} from './claims'

describe('interpretación de números', () => {
  /**
   * "1.400" son mil cuatrocientos en español y uno coma cuatro en inglés.
   * Confundirlos convierte una cifra correcta en una contradicción falsa.
   */
  it('separador de millares a la española', () => {
    expect(parseNumero('1.400')).toBe(1400)
    expect(parseNumero('12.500')).toBe(12500)
    expect(parseNumero('1.234.567')).toBe(1234567)
  })

  it('separador de millares a la inglesa', () => {
    expect(parseNumero('1,400')).toBe(1400)
    expect(parseNumero('1,234,567')).toBe(1234567)
  })

  it('decimales', () => {
    expect(parseNumero('3,5')).toBe(3.5)
    expect(parseNumero('3.5')).toBe(3.5)
    expect(parseNumero('1.234,56')).toBe(1234.56)
  })

  it('enteros simples', () => {
    expect(parseNumero('23')).toBe(23)
    expect(parseNumero('2026')).toBe(2026)
  })

  it('devuelve null ante lo que no es número', () => {
    expect(parseNumero('mil')).toBeNull()
    expect(parseNumero('')).toBeNull()
    expect(parseNumero('1.2.3.4')).toBeNull()
  })
})

describe('normalización', () => {
  it('quita acentos y puntuación', () => {
    expect(normalizar('Producción láctea, récord!')).toBe('produccion lactea record')
  })

  /** Sin esto, "litros" y "litro" serían unidades distintas. */
  it('unifica singular y plural', () => {
    expect(normalizarUnidad('litros')).toBe('litro')
    expect(normalizarUnidad('litro')).toBe('litro')
    expect(normalizarUnidad('liters')).toBe('litro')
  })

  it('unifica sinónimos entre idiomas', () => {
    expect(normalizarUnidad('kilogramos')).toBe('kg')
    expect(normalizarUnidad('feet')).toBe('pie')
    expect(normalizarUnidad('años')).toBe('año')
    expect(normalizarUnidad('years')).toBe('año')
  })
})

describe('extracción de afirmaciones', () => {
  it('extrae cifra con unidad y sujeto', () => {
    const claims = extractNumericClaims('Una vaca produce 1.400 litros de leche al año')
    const litros = claims.find((c) => c.unit === 'litro')
    expect(litros).toBeDefined()
    expect(litros?.value).toBe(1400)
    expect(litros?.subject).toContain('vaca')
    expect(litros?.predicate).toBe('produce')
  })

  it('conserva el fragmento original para poder mostrarlo', () => {
    const [claim] = extractNumericClaims('Una vaca produce 1.400 litros al año')
    expect(claim?.raw).toContain('1.400 litros')
  })

  /** Conservador a propósito: una contradicción falsa cuesta más que una no detectada. */
  it('ignora números pequeños sin unidad', () => {
    const claims = extractNumericClaims('El estudio analizó 3 casos y 12 muestras')
    expect(claims.filter((c) => c.unit === 'sin_unidad')).toHaveLength(0)
  })

  it('no extrae nada de una frase sin cifras', () => {
    expect(extractNumericClaims('Las vacas pastan tranquilamente en el prado')).toHaveLength(0)
  })

  it('extrae varias cifras de un mismo texto', () => {
    const claims = extractNumericClaims(
      'Una vaca produce 1.400 litros al año. Un toro pesa 900 kilos.',
    )
    expect(claims.length).toBeGreaterThanOrEqual(2)
    expect(claims.some((c) => c.unit === 'litro' && c.value === 1400)).toBe(true)
    expect(claims.some((c) => c.unit === 'kg' && c.value === 900)).toBe(true)
  })

  it('funciona también en inglés', () => {
    const claims = extractNumericClaims('This 23-foot crocodylian ruled the food chain')
    expect(claims.some((c) => c.unit === 'pie' && c.value === 23)).toBe(true)
  })

  it('el sujeto no depende del orden de las palabras', () => {
    const a = extractNumericClaims('La vaca lechera produce 1.400 litros')
    const b = extractNumericClaims('Produce 1.400 litros la lechera vaca')
    expect(a[0]?.subject).toBe(b[0]?.subject)
  })

  it('no duplica la misma cifra repetida en el texto', () => {
    const claims = extractNumericClaims('Produce 1.400 litros. Produce 1.400 litros.')
    expect(claims.filter((c) => c.value === 1400 && c.unit === 'litro')).toHaveLength(1)
  })
})

describe('detección de conflictos', () => {
  const claim = (subject: string, value: number, unit: string): NumericClaim => ({
    subject,
    predicate: 'produce',
    value,
    unit,
    raw: `${value} ${unit}`,
  })

  /** El caso que motiva toda esta pieza. */
  it('detecta dos cifras incompatibles sobre lo mismo', () => {
    const nuevo = claim('leche vaca', 2100, 'litro')
    const conflictos = findConflicts(nuevo, [claim('leche vaca', 1400, 'litro')])
    expect(conflictos).toHaveLength(1)
    expect(conflictos[0]?.divergencia).toBeCloseTo(0.333, 2)
  })

  it('un redondeo no es una contradicción', () => {
    const nuevo = claim('leche vaca', 1450, 'litro')
    expect(findConflicts(nuevo, [claim('leche vaca', 1400, 'litro')])).toHaveLength(0)
  })

  it('unidades distintas no se comparan', () => {
    const nuevo = claim('leche vaca', 900, 'kg')
    expect(findConflicts(nuevo, [claim('leche vaca', 1400, 'litro')])).toHaveLength(0)
  })

  it('sujetos distintos no se comparan', () => {
    const nuevo = claim('coche motor gasolina', 2100, 'litro')
    expect(findConflicts(nuevo, [claim('leche vaca', 1400, 'litro')])).toHaveLength(0)
  })

  it('sujetos parecidos sí se comparan', () => {
    const nuevo = claim('leche vaca lechera', 2100, 'litro')
    expect(findConflicts(nuevo, [claim('leche vaca', 1400, 'litro')])).toHaveLength(1)
  })

  /** Sin unidad no hay contexto suficiente: comparar sería adivinar. */
  it('las cifras sin unidad nunca generan conflicto', () => {
    const nuevo = claim('leche vaca', 2100, 'sin_unidad')
    expect(findConflicts(nuevo, [claim('leche vaca', 1400, 'sin_unidad')])).toHaveLength(0)
  })

  it('encuentra varios conflictos a la vez', () => {
    const nuevo = claim('leche vaca', 3000, 'litro')
    const conflictos = findConflicts(nuevo, [
      claim('leche vaca', 1400, 'litro'),
      claim('leche vaca', 2100, 'litro'),
      claim('leche vaca', 2950, 'litro'), // dentro del margen: no cuenta
    ])
    expect(conflictos).toHaveLength(2)
  })

  it('el circuito completo: dos titulares reales que se contradicen', () => {
    const a = extractNumericClaims('Una vaca produce 1.400 litros de leche al año')
    const b = extractNumericClaims('Una vaca produce 2.100 litros de leche al año')
    const litrosA = a.filter((c) => c.unit === 'litro')
    const litrosB = b.filter((c) => c.unit === 'litro')
    expect(litrosB.flatMap((c) => findConflicts(c, litrosA)).length).toBeGreaterThan(0)
  })
})
