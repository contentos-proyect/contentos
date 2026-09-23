import { describe, expect, it } from 'vitest'
import { franja } from '../learning/analisis'
import { diaDeLaSemana } from './calendario'
import {
  DIA_POR_NOMBRE,
  HORA_DE_FRANJA,
  adaptar,
  type Conclusion,
  type HuecoPendiente,
} from './adaptar'

/** 2026-09-14 es lunes. */
const LUNES = '2026-09-14'
const RANGO = { desde: LUNES, hasta: '2026-10-13' }

const hueco = (id: string, slotOn: string, over: Partial<HuecoPendiente> = {}): HuecoPendiente => ({
  id,
  slotOn,
  hour: null,
  platform: 'youtube',
  format: 'long',
  ...over,
})

const conclusion = (kind: string, mejor: string, id = `l-${kind}-${mejor}`): Conclusion => ({
  id,
  kind,
  statement: `${mejor} gana`,
  mejor,
})

describe('el puente con el análisis', () => {
  /**
   * La prueba que impide que el plan programe a una hora que contradice la
   * conclusión que lo cambió: si alguien mueve los cortes de `franja`, se rompe
   * aquí y no en producción tres semanas después.
   */
  it('la hora de cada franja cae dentro de esa franja', () => {
    for (const [nombre, hora] of Object.entries(HORA_DE_FRANJA)) {
      expect(franja(hora)).toBe(nombre)
    }
  })

  it('los nombres de los días coinciden con la numeración del calendario', () => {
    expect(DIA_POR_NOMBRE['lunes']).toBe(diaDeLaSemana(LUNES))
    expect(DIA_POR_NOMBRE['domingo']).toBe(diaDeLaSemana('2026-09-20'))
  })
})

describe('qué se cambia', () => {
  it('mueve la mitad de los huecos que no cumplen, los más lejanos primero', () => {
    const { cambios, aplicadas } = adaptar(
      [
        hueco('a', '2026-09-14'),
        hueco('b', '2026-09-16'),
        hueco('c', '2026-09-18'),
        hueco('d', '2026-09-20', { platform: 'instagram', format: 'short' }),
      ],
      [conclusion('plataforma', 'instagram')],
      RANGO,
    )

    const canales = cambios.filter((c) => c.campo === 'platform')
    expect(canales.map((c) => c.slotId).sort()).toEqual(['b', 'c'])
    expect(aplicadas).toHaveLength(1)
  })

  /**
   * La razón de no llevárselo todo al ganador: el análisis compara grupos. Sin
   * grupo de comparación, la siguiente vuelta no puede aprender nada.
   */
  it('siempre deja huecos que no cumplen, para poder seguir comparando', () => {
    const huecos = Array.from({ length: 6 }, (_, i) => hueco(`h${i}`, `2026-09-1${i + 4}`))
    const { cambios } = adaptar(huecos, [conclusion('plataforma', 'instagram')], RANGO)
    const movidos = new Set(cambios.filter((c) => c.campo === 'platform').map((c) => c.slotId))
    expect(movidos.size).toBe(3)
    expect(huecos.filter((h) => !movidos.has(h.id))).toHaveLength(3)
  })

  it('el formato sigue al canal', () => {
    const { cambios } = adaptar(
      [hueco('a', '2026-09-16')],
      [conclusion('plataforma', 'tiktok')],
      RANGO,
    )
    expect(cambios).toEqual([
      {
        slotId: 'a',
        campo: 'platform',
        de: 'youtube',
        a: 'tiktok',
        porLearning: expect.any(String),
      },
      { slotId: 'a', campo: 'format', de: 'long', a: 'short', porLearning: expect.any(String) },
    ])
  })

  it('da igual la mayúscula con la que venga la etiqueta ganadora', () => {
    const { cambios } = adaptar(
      [hueco('a', '2026-09-16')],
      [conclusion('plataforma', 'Instagram')],
      RANGO,
    )
    expect(cambios.some((c) => c.campo === 'platform' && c.a === 'instagram')).toBe(true)
  })

  it('pone la hora de la franja que ganó', () => {
    const { cambios } = adaptar(
      [hueco('a', '2026-09-16'), hueco('b', '2026-09-18')],
      [conclusion('horario', 'por la mañana')],
      RANGO,
    )
    expect(cambios).toHaveLength(1)
    expect(cambios[0]).toMatchObject({ slotId: 'b', campo: 'hour', de: 'sin hora', a: '9' })
  })

  it('mueve al día de la semana que ganó, hacia delante', () => {
    const { cambios } = adaptar(
      [hueco('a', '2026-09-16')],
      [conclusion('horario', 'martes')],
      RANGO,
    )
    // Del miércoles 16 al martes siguiente, el 22.
    expect(cambios[0]).toMatchObject({ campo: 'slotOn', a: '2026-09-22' })
  })

  it('si el salto hacia delante se sale del plan, prueba la semana anterior', () => {
    const { cambios } = adaptar([hueco('a', '2026-09-16')], [conclusion('horario', 'martes')], {
      desde: LUNES,
      hasta: '2026-09-17',
    })
    expect(cambios[0]).toMatchObject({ campo: 'slotOn', a: '2026-09-15' })
  })

  it('si no cabe en ningún sentido, el hueco se queda donde está', () => {
    const { cambios, aplicadas, inaplicables } = adaptar(
      [hueco('a', '2026-09-16')],
      [conclusion('horario', 'martes')],
      { desde: '2026-09-16', hasta: '2026-09-17' },
    )
    expect(cambios).toEqual([])
    expect(aplicadas).toEqual([])
    expect(inaplicables).toHaveLength(1)
  })
})

describe('qué no se cambia', () => {
  /** Un hueco del calendario no tiene gancho: decirlo es mejor que fingir. */
  it('una conclusión sobre el gancho no toca el plan', () => {
    const { cambios, inaplicables } = adaptar(
      [hueco('a', '2026-09-16')],
      [conclusion('hook', 'ganchos cortos (40-70)')],
      RANGO,
    )
    expect(cambios).toEqual([])
    expect(inaplicables).toHaveLength(1)
  })

  it('un canal que la base no acepta se ignora', () => {
    const { cambios, inaplicables } = adaptar(
      [hueco('a', '2026-09-16')],
      [conclusion('plataforma', 'linkedin')],
      RANGO,
    )
    expect(cambios).toEqual([])
    expect(inaplicables).toHaveLength(1)
  })

  /**
   * Esto es lo que evita que una conclusión ya cumplida vuelva en cada ciclo a
   * no cambiar nada: se marca aplicada igualmente.
   */
  it('lo que el plan ya cumple cuenta como aplicado', () => {
    const { cambios, aplicadas } = adaptar(
      [hueco('a', '2026-09-16', { platform: 'instagram', format: 'short' })],
      [conclusion('plataforma', 'instagram')],
      RANGO,
    )
    expect(cambios).toEqual([])
    expect(aplicadas).toHaveLength(1)
  })
})

describe('varias conclusiones a la vez', () => {
  /**
   * La segunda conclusión ve el plan COMO LO DEJÓ la primera. Si no, pediría
   * cambiar un formato que la primera ya había cambiado y el resultado
   * dependería del orden de escritura en la base.
   */
  it('la segunda ve los cambios de la primera', () => {
    const { cambios } = adaptar(
      [hueco('a', '2026-09-16')],
      [conclusion('plataforma', 'instagram'), conclusion('formato', 'post')],
      RANGO,
    )
    const formatos = cambios.filter((c) => c.campo === 'format')
    // Instagram arranca en carrusel (calendario.ts); la segunda conclusión parte
    // de ese carrusel, no del formato largo que tenía el hueco.
    expect(formatos.map((c) => `${c.de}→${c.a}`)).toEqual(['long→carousel', 'carousel→post'])
  })

  it('cada cambio dice de qué conclusión viene', () => {
    const { cambios } = adaptar(
      [hueco('a', '2026-09-16')],
      [conclusion('horario', 'por la noche', 'L1')],
      RANGO,
    )
    expect(cambios[0]?.porLearning).toBe('L1')
  })
})
