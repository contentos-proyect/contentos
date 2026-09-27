import { describe, expect, it } from 'vitest'
import type { Orden, PasoOrden } from '@contentos/agents'
import {
  campanaDeArgs,
  describirPaso,
  enlaceDeConectar,
  finDeCampana,
  payloadDeCadencia,
  rangoDeVentana,
  resolverProyecto,
} from './gino-orden'

/**
 * Lo que se puede probar sin base de datos: cómo se describe un paso para la
 * tarjeta, a qué proyecto se refiere una orden, el rango de una ventana de
 * historial y el enlace de «conectar». El resto —`hablar`, `ejecutar`— vive
 * de `leerConfig`, `guardarConfig` y las acciones de servidor, y eso lo
 * cubre `packages/agents/src/gino/orden.test.ts` y las pruebas de PGlite del
 * fin de campaña en `packages/agents`.
 */

const orden = (parcial: Partial<Orden>): Orden => ({
  proyecto: null,
  pasos: [],
  soloLectura: false,
  porque: 'test',
  fuente: 'reglas',
  ...parcial,
})

describe('describirPaso', () => {
  it('describe cada paso nuevo en español llano', () => {
    const casos: [PasoOrden, RegExp][] = [
      [{ tipo: 'crear_proyecto', args: { nombre: 'Luna' } }, /Crear el proyecto «Luna»/],
      [
        { tipo: 'competidores', args: { cuentas: ['@a', '@b'] } },
        /Guardar como competencia: @a, @b/,
      ],
      [{ tipo: 'referencias', args: { enlaces: ['@mia'] } }, /Guardar como referencia: @mia/],
      [{ tipo: 'investigar', args: {} }, /Encender la investigación/],
      [{ tipo: 'campana', args: { dias: 10, horas: [15] } }, /10 día\(s\), publicando a las 15h/],
      [{ tipo: 'conectar', args: { plataforma: 'instagram' } }, /Dar acceso a instagram/],
    ]
    for (const [paso, patron] of casos) expect(describirPaso(paso)).toMatch(patron)
  })

  it('una campaña sin horas no menciona ninguna', () => {
    expect(describirPaso({ tipo: 'campana', args: { dias: 7 } })).toBe(
      'Poner el piloto automático 7 día(s)',
    )
  })
})

describe('resolverProyecto', () => {
  const proyectos = [
    { slug: 'vacas', name: 'Vacas' },
    { slug: 'luna', name: 'Luna' },
  ]

  it('un proyecto nuevo no necesita resolver nada', () => {
    const r = resolverProyecto(orden({ proyecto: { nuevo: 'Luna' } }), undefined, proyectos)
    expect(r).toEqual({ slug: null, falta: null, candidatos: [] })
  })

  it('un proyecto existente en la orden manda sobre el actual', () => {
    const r = resolverProyecto(orden({ proyecto: { existente: 'luna' } }), 'vacas', proyectos)
    expect(r.slug).toBe('luna')
  })

  it('sin proyecto en la orden, se queda con el actual si es válido', () => {
    const r = resolverProyecto(orden({}), 'vacas', proyectos)
    expect(r.slug).toBe('vacas')
  })

  it('sin proyecto en la orden ni actual, con uno solo en la cuenta, usa ese', () => {
    const r = resolverProyecto(orden({}), undefined, [proyectos[0]!])
    expect(r.slug).toBe('vacas')
  })

  it('con varios y ninguna pista, pregunta cuál', () => {
    const r = resolverProyecto(orden({}), undefined, proyectos)
    expect(r.falta).toBe('elige_uno')
    expect(r.candidatos).toEqual(proyectos)
  })

  it('sin ningún proyecto en la cuenta, pide crear uno', () => {
    const r = resolverProyecto(orden({}), undefined, [])
    expect(r.falta).toBe('crea_uno')
  })
})

describe('rangoDeVentana', () => {
  const AHORA = new Date('2026-09-27T18:00:00Z')
  const ZONA = 'America/Caracas'

  it('hoy: desde la medianoche local hasta ahora', () => {
    const r = rangoDeVentana('hoy', ZONA, AHORA)
    expect(r.etiqueta).toBe('hoy')
    expect(r.desde < AHORA).toBe(true)
  })

  it('ayer: el día de calendario completo anterior', () => {
    const r = rangoDeVentana('ayer', ZONA, AHORA)
    expect(r.etiqueta).toBe('ayer')
    expect(r.desde < r.hasta).toBe(true)
    expect(r.hasta <= AHORA).toBe(true)
  })

  it('esta semana y este mes tienen ventanas más largas que hoy', () => {
    const hoy = rangoDeVentana('hoy', ZONA, AHORA)
    const semana = rangoDeVentana('esta semana', ZONA, AHORA)
    const mes = rangoDeVentana('este mes', ZONA, AHORA)
    expect(semana.desde.getTime()).toBeLessThan(hoy.desde.getTime())
    expect(mes.desde.getTime()).toBeLessThan(semana.desde.getTime())
  })

  it('sin nada reconocible, caen en las últimas 24 horas', () => {
    const r = rangoDeVentana('en algún momento', ZONA, AHORA)
    expect(r.etiqueta).toBe('en las últimas 24 horas')
    expect(AHORA.getTime() - r.desde.getTime()).toBe(24 * 3600_000)
  })
})

describe('campanaDeArgs, finDeCampana y payloadDeCadencia (el mapeo campaña → config)', () => {
  it('lee dias, horas, piezas y plataformas, con defectos razonables', () => {
    expect(
      campanaDeArgs({ dias: 10, horas: [15], piezasPorSemana: 3, plataformas: ['instagram'] }),
    ).toEqual({
      dias: 10,
      horas: [15],
      piezasPorSemana: 3,
      plataformas: ['instagram'],
    })
    expect(campanaDeArgs({ dias: 5 })).toEqual({
      dias: 5,
      horas: [],
      piezasPorSemana: null,
      plataformas: [],
    })
  })

  it('sin días, o fuera de 1-180, no vale', () => {
    expect(campanaDeArgs({})).toEqual({
      dias: 7,
      horas: [],
      piezasPorSemana: null,
      plataformas: [],
    })
    expect(campanaDeArgs({ dias: 0 })).toBeNull()
    expect(campanaDeArgs({ dias: 181 })).toBeNull()
    expect(campanaDeArgs({ dias: -3 })).toBeNull()
  })

  it('finDeCampana suma los días a la fecha local de hoy en la zona del proyecto', () => {
    const ahora = new Date('2026-09-27T12:00:00Z')
    expect(finDeCampana(10, 'America/Caracas', ahora)).toBe('2026-10-07')
    expect(finDeCampana(1, 'America/Caracas', ahora)).toBe('2026-09-28')
  })

  it('payloadDeCadencia es null si la orden no trajo nada que cambiar', () => {
    expect(payloadDeCadencia([], null, [])).toBeNull()
    expect(payloadDeCadencia([15], null, [])).toEqual({ hours: [15] })
    expect(payloadDeCadencia([], 3, ['instagram', 'youtube'])).toEqual({
      piecesPerWeek: 3,
      platforms: ['instagram', 'youtube'],
    })
  })
})

describe('enlaceDeConectar', () => {
  it('con proyecto, el enlace directo al OAuth de esa plataforma', () => {
    expect(enlaceDeConectar('instagram', 'luna')).toEqual({
      href: '/api/oauth/instagram/start?proyecto=luna',
      texto: 'Conectar instagram',
    })
  })

  it('sin proyecto resuelto, manda a elegir uno primero', () => {
    expect(enlaceDeConectar('instagram', null).href).toBe('/')
  })
})
