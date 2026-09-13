import { describe, expect, it } from 'vitest'
import {
  ajusteAutomatico,
  argsLienzo,
  colorSeguro,
  PERDIDA_MAXIMA,
  perdidaAlRecortar,
  planLienzo,
  type Ajuste,
  type Lienzo,
} from './lienzo'

/**
 * Aritmética de encuadre.
 *
 * Todo lo que se comprueba aquí es lo que NO se ve mirando una imagen de
 * prueba bonita: que el intermedio nunca se queda un píxel corto (franja negra
 * en el borde), que el recorte no se sale del intermedio (FFmpeg falla o
 * recorta donde no es), y que un color que viene de un formulario no puede
 * abrir un filtro nuevo dentro del grafo.
 *
 * Que el resultado se vea bien es otra prueba, la de integración, y esa sí
 * ejecuta FFmpeg.
 */

const LIENZOS: Record<string, Lienzo> = {
  '9:16': { width: 1080, height: 1920 },
  '1:1': { width: 1080, height: 1080 },
  '16:9': { width: 1920, height: 1080 },
  '4:5': { width: 1080, height: 1350 },
}

/** Lo que el grafo le pide a FFmpeg, en números. */
function escalados(filtro: string): { width: number; height: number }[] {
  return [...filtro.matchAll(/scale=(\d+):(\d+)/g)].map((m) => ({
    width: Number(m[1]),
    height: Number(m[2]),
  }))
}

function recorte(filtro: string): { w: number; h: number; x: number; y: number } | null {
  const m = /crop=(\d+):(\d+):(\d+):(\d+)/.exec(filtro)
  return m ? { w: Number(m[1]), h: Number(m[2]), x: Number(m[3]), y: Number(m[4]) } : null
}

describe('cuánto se pierde al recortar', () => {
  it.each([
    ['1:1', '9:16', 0.4375],
    ['1:1', '4:5', 0.2],
    ['16:9', '1:1', 0.4375],
    ['4:5', '1:1', 0.2],
    ['1:1', '1:1', 0],
  ])('de %s a %s se pierde %d', (de, a, esperado) => {
    expect(perdidaAlRecortar(LIENZOS[de]!, LIENZOS[a]!)).toBeCloseTo(esperado, 4)
  })

  /** Lo que decide el ajuste automático tiene que ser una fracción de verdad. */
  it('nunca sale de 0..1, ni con tamaños absurdos', () => {
    for (const o of [
      { width: 1, height: 4000 },
      { width: 4000, height: 1 },
      { width: 7, height: 7 },
    ]) {
      for (const d of Object.values(LIENZOS)) {
        const p = perdidaAlRecortar(o, d)
        expect(p).toBeGreaterThanOrEqual(0)
        expect(p).toBeLessThanOrEqual(1)
      }
    }
  })
})

describe('qué ajuste se elige solo', () => {
  it('recorta lo que un humano encuadraría a mano', () => {
    expect(ajusteAutomatico(LIENZOS['1:1']!, LIENZOS['4:5']!)).toBe('recortar')
    expect(ajusteAutomatico(LIENZOS['4:5']!, LIENZOS['1:1']!)).toBe('recortar')
  })

  it('difumina cuando recortar sería tirar media imagen', () => {
    expect(ajusteAutomatico(LIENZOS['1:1']!, LIENZOS['9:16']!)).toBe('difuminar')
    expect(ajusteAutomatico(LIENZOS['16:9']!, LIENZOS['9:16']!)).toBe('difuminar')
    expect(ajusteAutomatico(LIENZOS['16:9']!, LIENZOS['1:1']!)).toBe('difuminar')
  })

  it('el umbral es el que dice la constante, no otro', () => {
    // Justo por debajo y justo por encima del umbral, construidos a mano.
    const casi: Lienzo = { width: 1000, height: 1000 }
    const poco: Lienzo = { width: 1000, height: 1000 / (1 - PERDIDA_MAXIMA + 0.01) }
    const mucho: Lienzo = { width: 1000, height: 1000 / (1 - PERDIDA_MAXIMA - 0.01) }
    expect(ajusteAutomatico(casi, poco)).toBe('recortar')
    expect(ajusteAutomatico(casi, mucho)).toBe('difuminar')
  })
})

describe('el plan de recorte', () => {
  it('el resultado es exactamente el lienzo pedido', () => {
    const p = planLienzo({ width: 1024, height: 1024 }, LIENZOS['9:16']!, 'recortar')
    expect(recorte(p.filtro)).toMatchObject({ w: 1080, h: 1920 })
    expect(p.destino).toEqual({ width: 1080, height: 1920 })
  })

  /**
   * El fallo que nadie ve hasta que está publicado: escalar con `round` deja el
   * intermedio un píxel corto y aparece una franja negra pegada al borde.
   */
  it('el intermedio nunca se queda corto, con ningún tamaño', () => {
    const raros = [
      { width: 1023, height: 1025 },
      { width: 997, height: 331 },
      { width: 333, height: 1999 },
      { width: 4001, height: 3 },
      { width: 3, height: 4001 },
      { width: 1080, height: 1920 },
    ]
    for (const o of raros) {
      for (const [nombre, d] of Object.entries(LIENZOS)) {
        const p = planLienzo(o, d, 'recortar')
        const s = escalados(p.filtro)[0]!
        const c = recorte(p.filtro)!
        const donde = `${o.width}×${o.height} → ${nombre}`
        expect(s.width, donde).toBeGreaterThanOrEqual(c.w)
        expect(s.height, donde).toBeGreaterThanOrEqual(c.h)
        expect(c.x + c.w, donde).toBeLessThanOrEqual(s.width)
        expect(c.y + c.h, donde).toBeLessThanOrEqual(s.height)
      }
    }
  })

  it('sin foco recorta por el centro', () => {
    const p = planLienzo({ width: 2000, height: 1000 }, LIENZOS['1:1']!, 'recortar')
    const s = escalados(p.filtro)[0]!
    const c = recorte(p.filtro)!
    expect(c.x).toBe(Math.round((s.width - c.w) / 2))
    expect(c.y).toBe(0)
  })

  it('con foco arriba se queda con la parte de arriba', () => {
    const alto = planLienzo({ width: 1000, height: 3000 }, LIENZOS['1:1']!, 'recortar', {
      foco: { x: 0.5, y: 0 },
    })
    expect(recorte(alto.filtro)!.y).toBe(0)

    const abajo = planLienzo({ width: 1000, height: 3000 }, LIENZOS['1:1']!, 'recortar', {
      foco: { x: 0.5, y: 1 },
    })
    const s = escalados(abajo.filtro)[0]!
    const c = recorte(abajo.filtro)!
    expect(c.y).toBe(s.height - c.h)
  })

  /** Un foco fuera de 0..1 es un error de quien llama, no una excusa para salirse. */
  it('un foco imposible se acota en vez de romper el recorte', () => {
    const p = planLienzo({ width: 1000, height: 3000 }, LIENZOS['1:1']!, 'recortar', {
      foco: { x: -5, y: 9 },
    })
    const s = escalados(p.filtro)[0]!
    const c = recorte(p.filtro)!
    expect(c.x).toBeGreaterThanOrEqual(0)
    expect(c.y + c.h).toBeLessThanOrEqual(s.height)
  })
})

describe('los planes que no pierden nada', () => {
  it('difuminar no recorta la imagen, solo el fondo', () => {
    const p = planLienzo({ width: 1024, height: 1024 }, LIENZOS['9:16']!, 'difuminar')
    expect(p.recorte).toBe(0)
    // Dos escalados: el fondo que cubre y el frente que cabe.
    const [fondo, frente] = escalados(p.filtro)
    expect(fondo!.height).toBeGreaterThanOrEqual(1920)
    expect(frente!.width).toBeLessThanOrEqual(1080)
    expect(frente!.height).toBeLessThanOrEqual(1920)
    expect(p.filtro).toContain('gblur=sigma=')
  })

  it('el color encaja la imagen entera dentro del lienzo', () => {
    const p = planLienzo({ width: 1920, height: 1080 }, LIENZOS['9:16']!, 'color', {
      color: '#FF8800',
    })
    expect(p.recorte).toBe(0)
    expect(p.filtro).toContain('color=c=0xff8800:s=1080x1920')
    const frente = escalados(p.filtro).at(-1)!
    expect(frente.width).toBe(1080)
    expect(frente.height).toBe(608)
  })

  it('el frente siempre cabe y va centrado', () => {
    for (const o of [
      { width: 3000, height: 1000 },
      { width: 1000, height: 3000 },
      { width: 640, height: 640 },
    ]) {
      for (const d of Object.values(LIENZOS)) {
        for (const a of ['difuminar', 'color'] as Ajuste[]) {
          const p = planLienzo(o, d, a)
          const frente = escalados(p.filtro).at(-1)!
          const m = /overlay=(\d+):(\d+)/.exec(p.filtro)!
          expect(Number(m[1]) * 2 + frente.width).toBeLessThanOrEqual(d.width + 1)
          expect(Number(m[2]) * 2 + frente.height).toBeLessThanOrEqual(d.height + 1)
        }
      }
    }
  })
})

describe('el color del relleno', () => {
  it.each([
    ['#fff', '0xffffff'],
    ['#FF8800', '0xff8800'],
    ['  #0a0b0c  ', '0x0a0b0c'],
    ['f00', '0xff0000'],
  ])('%s se entiende como %s', (dado, esperado) => {
    expect(colorSeguro(dado)).toBe(esperado)
  })

  /**
   * Esto es lo importante de esta función. La paleta de la marca la escribe una
   * persona en un formulario y acaba dentro de un grafo de filtros, donde una
   * coma empieza un filtro nuevo. No se escapa: o es un color o es negro.
   */
  it.each(['red,crop=1:1', 'black[x];[x]scale=1:1', "'; rm -rf /", '#zzz', '', undefined])(
    '%s no llega al grafo',
    (dado) => {
      expect(colorSeguro(dado)).toBe('black')
    },
  )

  it('un color hostil no deja rastro en el filtro', () => {
    const p = planLienzo({ width: 100, height: 100 }, LIENZOS['1:1']!, 'color', {
      color: 'red,crop=1:1',
    })
    expect(p.filtro).not.toContain('crop=1:1')
    expect(p.filtro).toContain('color=c=black')
  })
})

describe('los bordes del plan', () => {
  it('el mismo tamaño se reconoce como tal', () => {
    const p = planLienzo(LIENZOS['9:16']!, LIENZOS['9:16']!)
    expect(p.identico).toBe(true)
    expect(p.recorte).toBe(0)
    expect(p.ampliacion).toBe(1)
  })

  it('avisa de cuánto hay que ampliar, sin negarse', () => {
    const p = planLienzo({ width: 256, height: 256 }, LIENZOS['9:16']!, 'difuminar')
    expect(p.ampliacion).toBeCloseTo(1080 / 256, 4)
    expect(p.identico).toBe(false)
  })

  it('sin medidas no hay encuadre posible, y lo dice', () => {
    expect(() => planLienzo({ width: 0, height: 100 }, LIENZOS['1:1']!)).toThrow(/medidas/)
    expect(() => planLienzo({ width: 100, height: 100 }, { width: -1, height: 5 })).toThrow()
  })

  it('el grafo siempre acaba en la salida que se mapea', () => {
    for (const a of ['recortar', 'difuminar', 'color'] as Ajuste[]) {
      const p = planLienzo({ width: 800, height: 600 }, LIENZOS['9:16']!, a)
      expect(p.filtro.endsWith('[out]'), a).toBe(true)
      expect(p.filtro, a).toContain('format=yuv420p')
    }
  })
})

describe('los argumentos de FFmpeg', () => {
  const plan = () => planLienzo({ width: 800, height: 600 }, LIENZOS['9:16']!, 'recortar')

  it('escribe una imagen, no una secuencia', () => {
    const a = argsLienzo('e.png', 's.jpg', plan())
    expect(a).toContain('-update')
    expect(a).toContain('-frames:v')
    expect(a[a.length - 1]).toBe('s.jpg')
    expect(a).toContain('[out]')
  })

  it('una calidad imposible se acota al rango que entiende FFmpeg', () => {
    const bajo = argsLienzo('e.png', 's.jpg', plan(), 0)
    expect(bajo[bajo.indexOf('-q:v') + 1]).toBe('1')
    const alto = argsLienzo('e.png', 's.jpg', plan(), 99)
    expect(alto[alto.indexOf('-q:v') + 1]).toBe('31')
  })
})
