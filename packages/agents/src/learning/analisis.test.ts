import { describe, expect, it } from 'vitest'
import {
  MIN_MUESTRA,
  analizar,
  compararGrupos,
  franja,
  mediana,
  normalizarPorPlataforma,
  porQueNoAun,
  tramoGancho,
  type Muestra,
} from './analisis'

/**
 * Estas pruebas van sobre todo de lo que el sistema NO debe concluir.
 *
 * Un analizador que siempre encuentra algo es un horóscopo. Lo valioso aquí es
 * que se calle cuando los datos no dan, porque la alternativa —cambiar la
 * estrategia de un proyecto por ruido— es peor que no aprender nunca.
 */

let n = 0
const m = (over: Partial<Muestra> = {}): Muestra => ({
  publicationId: `p${++n}`,
  plataforma: 'youtube',
  hora: 12,
  diaSemana: 3,
  largoGancho: 60,
  duracionS: 30,
  temas: [],
  etiquetas: [],
  bruto: 100,
  ...over,
})

/** Muchas muestras iguales salvo por una etiqueta y su rendimiento. */
function lote(
  cuantas: number,
  etiqueta: Partial<Muestra>,
  bruto: number | (() => number),
): Muestra[] {
  return Array.from({ length: cuantas }, () =>
    m({ ...etiqueta, bruto: typeof bruto === 'function' ? bruto() : bruto }),
  )
}

describe('estadística de andar por casa', () => {
  it('la mediana de un número par de valores promedia los dos centrales', () => {
    expect(mediana([1, 2, 3, 4])).toBe(2.5)
  })

  it('sin datos, la mediana es cero y no revienta', () => {
    expect(mediana([])).toBe(0)
  })

  /**
   * Mil visitas en TikTok y mil en YouTube no valen lo mismo. Sin normalizar,
   * cualquier análisis descubriría que la plataforma con más alcance funciona
   * mejor — que no es un hallazgo, es la definición de alcance.
   */
  it('normaliza dentro de cada plataforma', () => {
    const muestras = [
      m({ plataforma: 'youtube', bruto: 1000 }),
      m({ plataforma: 'youtube', bruto: 1000 }),
      m({ plataforma: 'tiktok', bruto: 10 }),
      m({ plataforma: 'tiktok', bruto: 10 }),
    ]
    const r = normalizarPorPlataforma(muestras)
    // Todas están en su mediana, así que todas valen 1 pese a diferir en 100x.
    expect([...r.values()]).toEqual([1, 1, 1, 1])
  })

  it('una plataforma sin datos utilizables queda en neutro, no en infinito', () => {
    const r = normalizarPorPlataforma([m({ plataforma: 'x', bruto: 0 })])
    expect([...r.values()][0]).toBe(1)
  })
})

describe('cuándo NO se concluye nada', () => {
  it('con menos muestras del mínimo, nada', () => {
    const pocas = [...lote(3, { hora: 21 }, 500), ...lote(3, { hora: 9 }, 50)]
    // La diferencia es enorme —diez veces— y aun así no se dice nada.
    expect(analizar(pocas)).toEqual([])
  })

  it('un grupo con muy pocos casos no cuenta como grupo', () => {
    const muestras = [
      ...lote(9, { hora: 9 }, 100),
      // Un solo caso a las nueve de la noche, con un pelotazo. Es una anécdota.
      m({ hora: 21, bruto: 100000 }),
    ]
    const h = compararGrupos(
      muestras,
      'horario',
      (x) => [franja(x.hora)],
      () => 'da igual',
    )
    expect(h).toBeNull()
  })

  it('sin nada contra lo que comparar, tampoco', () => {
    const todas = lote(12, { hora: 9 }, 100)
    expect(
      compararGrupos(
        todas,
        'horario',
        (x) => [franja(x.hora)],
        () => 'da igual',
      ),
    ).toBeNull()
  })

  it('una diferencia pequeña no justifica cambiar nada', () => {
    const muestras = [...lote(8, { hora: 21 }, 105), ...lote(8, { hora: 9 }, 100)]
    expect(
      compararGrupos(
        muestras,
        'horario',
        (x) => [franja(x.hora)],
        () => 'da igual',
      ),
    ).toBeNull()
  })

  /**
   * El caso que separa un analizador honesto de uno que inventa: la media del
   * grupo ganador es más alta, pero sus propios datos varían tanto que la
   * diferencia cabe dentro del ruido.
   */
  it('si la diferencia cabe dentro del ruido, no es una señal', () => {
    const caoticas = [1, 500, 2, 900, 3, 700, 1, 800]
    let i = 0
    const muestras = [
      ...lote(8, { hora: 21 }, () => caoticas[i++ % caoticas.length]!),
      ...lote(8, { hora: 9 }, 100),
    ]
    expect(
      compararGrupos(
        muestras,
        'horario',
        (x) => [franja(x.hora)],
        () => 'da igual',
      ),
    ).toBeNull()
  })
})

describe('cuándo SÍ se concluye', () => {
  it('una diferencia grande, consistente y con muestra suficiente sí sale', () => {
    const muestras = [...lote(10, { hora: 21 }, 300), ...lote(10, { hora: 9 }, 100)]
    const h = compararGrupos(
      muestras,
      'horario',
      (x) => [franja(x.hora)],
      (mejor, mejora) => `Publicar ${mejor} da un ${Math.round(mejora * 100)}% más`,
    )
    expect(h).not.toBeNull()
    expect(h!.mejor).toBe('por la noche')
    expect(h!.mejora).toBeCloseTo(2, 1)
    expect(h!.statement).toContain('por la noche')
    expect(h!.muestra).toBe(20)
  })

  it('la confianza nunca finge ser certeza', () => {
    const muestras = [...lote(50, { hora: 21 }, 1000), ...lote(50, { hora: 9 }, 100)]
    const h = compararGrupos(
      muestras,
      'horario',
      (x) => [franja(x.hora)],
      () => 'x',
    )
    // Ni con cien muestras y diez veces de diferencia se pasa de 0,9: esto no
    // es un experimento controlado.
    expect(h!.confianza).toBeLessThanOrEqual(0.9)
    expect(h!.confianza).toBeGreaterThan(0.5)
  })

  it('detecta el tramo de gancho que mejor funciona', () => {
    const muestras = [...lote(10, { largoGancho: 30 }, 400), ...lote(10, { largoGancho: 150 }, 100)]
    const h = analizar(muestras).find((x) => x.kind === 'hook')
    expect(h?.mejor).toBe(tramoGancho(30))
  })

  it('una publicación puede contar en varios temas a la vez', () => {
    const muestras = [
      ...lote(8, { temas: ['leche', 'vacas'] }, 500),
      ...lote(8, { temas: ['maquinaria'] }, 100),
    ]
    const h = analizar(muestras).find((x) => x.kind === 'tema')
    expect(['leche', 'vacas']).toContain(h?.mejor)
  })
})

describe('explicar por qué todavía no', () => {
  it('sin nada medido lo dice claro', () => {
    expect(porQueNoAun([])).toMatch(/ninguna publicación/)
  })

  it('con pocas, dice cuántas faltan', () => {
    const texto = porQueNoAun(lote(5, {}, 100))
    expect(texto).toContain(String(MIN_MUESTRA - 5))
  })

  it('con suficientes, deja de poner excusas', () => {
    expect(porQueNoAun(lote(MIN_MUESTRA, {}, 100))).toBeNull()
  })
})
