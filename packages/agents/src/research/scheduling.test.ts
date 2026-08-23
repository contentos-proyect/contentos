import { describe, expect, it } from 'vitest'
import {
  cifrasDe,
  maxBackoffLevel,
  planNextFetch,
  sameStory,
  shouldSuggestDisable,
  titleContainment,
  titleSimilarity,
  yieldRate,
} from './scheduling'

const estado = (over: Partial<Parameters<typeof planNextFetch>[0]> = {}) => ({
  baseIntervalS: 900,
  backoffLevel: 0,
  trustTier: 3,
  consecutiveEmpty: 0,
  ...over,
})

const sinJitter = () => 0.5

describe('backoff adaptativo', () => {
  it('un hallazgo resetea el backoff a cero', () => {
    const plan = planNextFetch(
      estado({ backoffLevel: 4, consecutiveEmpty: 9 }),
      true,
      new Date(),
      sinJitter,
    )
    expect(plan.backoffLevel).toBe(0)
    expect(plan.consecutiveEmpty).toBe(0)
    expect(plan.intervalS).toBe(900)
  })

  it('cada silencio duplica el intervalo', () => {
    expect(planNextFetch(estado({ backoffLevel: 0 }), false, new Date(), sinJitter).intervalS).toBe(
      1800,
    )
    expect(planNextFetch(estado({ backoffLevel: 1 }), false, new Date(), sinJitter).intervalS).toBe(
      3600,
    )
    expect(planNextFetch(estado({ backoffLevel: 2 }), false, new Date(), sinJitter).intervalS).toBe(
      7200,
    )
  })

  /**
   * El caso que motiva el diseño: una fuente que dejó de publicar pasa de
   * consultarse cada 15 minutos a cada varias horas, sola.
   */
  it('una fuente muerta acaba consultándose cada muchas horas', () => {
    let s = estado()
    for (let i = 0; i < 20; i++) {
      const plan = planNextFetch(s, false, new Date(), sinJitter)
      s = { ...s, backoffLevel: plan.backoffLevel, consecutiveEmpty: plan.consecutiveEmpty }
    }
    // Con confianza media el techo es ×16 → 4 horas.
    expect(s.backoffLevel).toBe(4)
    expect(planNextFetch(s, false, new Date(), sinJitter).intervalS).toBe(900 * 16)
  })

  it('una fuente de alta confianza tiene un techo mucho más bajo', () => {
    expect(maxBackoffLevel(1)).toBe(2)
    expect(maxBackoffLevel(3)).toBe(4)
    expect(maxBackoffLevel(5)).toBe(6)

    let s = estado({ trustTier: 1 })
    for (let i = 0; i < 20; i++) {
      const plan = planNextFetch(s, false, new Date(), sinJitter)
      s = { ...s, backoffLevel: plan.backoffLevel, consecutiveEmpty: plan.consecutiveEmpty }
    }
    // Nunca se deja de mirar más allá de una hora.
    expect(planNextFetch(s, false, new Date(), sinJitter).intervalS).toBe(900 * 4)
  })

  it('el jitter reparte pero nunca baja de 30 segundos', () => {
    const corto = planNextFetch(estado({ baseIntervalS: 30 }), true, new Date(), () => 0)
    expect(corto.nextRunAt.getTime()).toBeGreaterThanOrEqual(Date.now() + 29_000)
  })

  it('el jitter mueve la próxima consulta en ambos sentidos', () => {
    const ahora = new Date()
    const bajo = planNextFetch(estado(), true, ahora, () => 0)
    const alto = planNextFetch(estado(), true, ahora, () => 1)
    expect(alto.nextRunAt.getTime()).toBeGreaterThan(bajo.nextRunAt.getTime())
  })
})

describe('poda de fuentes', () => {
  it('sin historial, la tasa de acierto es neutra', () => {
    expect(yieldRate(0, 0)).toBe(0.5)
  })

  it('calcula la proporción real', () => {
    expect(yieldRate(100, 25)).toBe(0.25)
  })

  it('sugiere desactivar una fuente con mucho historial y ningún acierto', () => {
    expect(shouldSuggestDisable(200, 1, 60)).toBe(true)
  })

  it('no sugiere nada con poco historial, aunque no haya acierto', () => {
    expect(shouldSuggestDisable(10, 0, 10)).toBe(false)
  })

  it('no sugiere nada si acaba de traer algo', () => {
    expect(shouldSuggestDisable(200, 1, 0)).toBe(false)
  })
})

describe('deduplicación por titular', () => {
  it('la misma noticia contada igual', () => {
    expect(
      sameStory(
        'Una vaca produce 1400 litros de leche al año',
        'Una vaca produce 1.400 litros de leche al año',
      ),
    ).toBe(true)
  })

  /**
   * El caso frecuente de la vida real, y el que Jaccard solo no resuelve:
   * dos medios cuentan lo mismo y uno añade coletillas. Jaccard cae a 0,71
   * — por debajo de un umbral estricto — mientras el solapamiento sube a 0,83.
   */
  it('la misma noticia con coletillas añadidas', () => {
    const a = 'Estudio: las vacas producen más leche con música clásica'
    const b = 'Las vacas producen más leche escuchando música clásica'
    expect(titleSimilarity(a, b)).toBeLessThan(0.75)
    expect(titleContainment(a, b)).toBeGreaterThan(0.8)
    expect(sameStory(a, b)).toBe(true)
  })

  it('noticias distintas no se confunden', () => {
    const a = 'Las vacas producen más leche con música'
    const b = 'El Real Madrid ficha a un delantero'
    expect(titleSimilarity(a, b)).toBeLessThan(0.1)
    expect(titleContainment(a, b)).toBeLessThan(0.1)
    expect(sameStory(a, b)).toBe(false)
  })

  /** Ante la duda, NO fusionar: perder un hallazgo distinto no se recupera. */
  it('dos noticias del mismo tema pero distintas no se fusionan', () => {
    expect(
      sameStory(
        'Las vacas de Galicia baten récord de producción',
        'Las vacas de Asturias sufren una sequía histórica',
      ),
    ).toBe(false)
  })

  it('ignora acentos y puntuación', () => {
    expect(titleSimilarity('Producción láctea récord', 'produccion lactea record')).toBe(1)
    expect(sameStory('Producción láctea récord', 'produccion lactea record')).toBe(true)
  })

  /**
   * El fallo que esto evita es de los caros: dos titulares que solo se
   * diferencian en la cifra son, por texto, casi idénticos. Fusionarlos borra
   * en silencio una de las dos versiones — y con ella, la contradicción que el
   * sistema debería avisar.
   */
  it('dos cifras distintas NO son la misma noticia, por parecido que suene', () => {
    const a = 'Una vaca produce 1.400 litros de leche al año'
    const b = 'Una vaca produce 2.100 litros de leche al año'
    // Por texto son casi el mismo titular…
    expect(titleSimilarity(a, b)).toBeGreaterThan(0.8)
    // …pero la cifra manda.
    expect(sameStory(a, b)).toBe(false)
  })

  it('la misma cifra escrita de otra forma sí fusiona', () => {
    expect(cifrasDe('1.400 litros')).toEqual(cifrasDe('1,400 litros'))
    expect(sameStory('Produce 1.400 litros de leche', 'Produce 1,400 litros de leche')).toBe(true)
  })

  it('si solo uno lleva cifra, decide el texto', () => {
    expect(
      sameStory(
        'Las vacas producen más leche con música clásica',
        'Las vacas producen 20% más leche con música clásica',
      ),
    ).toBe(true)
  })
})
