import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { asProjectId } from '@contentos/core'
import { CATALOGO, type Orden, type PasoOrden } from '@contentos/agents'
import type { ProjectConfig } from './config'
import type { ProjectSummary } from './queries'
import {
  campanaDeArgs,
  decisionDe,
  describirPaso,
  enlaceDeConectar,
  fdConfigBase,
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

describe('decisionDe (aprobar/rechazar → approved/rejected)', () => {
  it('traduce las dos palabras del catálogo', () => {
    expect(decisionDe('aprobar')).toBe('approved')
    expect(decisionDe('rechazar')).toBe('rejected')
  })

  it('cualquier otra cosa no es una decisión', () => {
    expect(decisionDe('quizas')).toBeNull()
    expect(decisionDe(undefined)).toBeNull()
    expect(decisionDe(null)).toBeNull()
  })
})

describe('fdConfigBase (el FormData que guardarAjustesAction necesita para no borrar nada)', () => {
  const proyecto: ProjectSummary = {
    id: asProjectId('11111111-1111-1111-1111-111111111111'),
    slug: 'vacas',
    name: 'Vacas Felices',
    status: 'active',
    createdAt: '2026-01-01T00:00:00Z',
    runsOpen: 0,
    eventsToday: 0,
    errorsToday: 0,
    spentCents: 0,
    limitCents: 0,
    pendingApprovals: 0,
  }

  const config: ProjectConfig = {
    identity: {
      name: 'Vacas Felices',
      type: 'marca',
      description: 'leche de pasto',
      goals: 'vender más',
      audience: 'familias',
      market: 'Perú',
      lang: 'español',
      zonaHoraria: 'America/Lima',
    },
    brand: {
      logoUrl: 'https://x/logo.png',
      colors: ['#fff'],
      visualStyle: 'cercano',
      tone: 'cálido',
    },
    content: { topics: ['leche'], bannedTopics: ['política'], references: ['@vacas'] },
    voice: { forbidden: ['barato'], maxHookChars: 90, lang: 'español' },
    research: { enabled: true, baseIntervalSeconds: 900 },
    autonomy: { READ: 3, WRITE: 3, PUBLISH: 1 },
    piloto: { horizonteDias: 7, finCampana: null },
  }

  it('lleva la ficha entera, no solo lo que cambia: por eso guardarAjustesAction no borra nada', () => {
    const fd = fdConfigBase(proyecto, config)
    expect(fd.get('projectId')).toBe(proyecto.id)
    expect(fd.get('slug')).toBe('vacas')
    expect(fd.get('name')).toBe('Vacas Felices')
    expect(fd.get('tone')).toBe('cálido')
    expect(fd.get('bannedTopics')).toBe('política')
    expect(fd.get('references')).toBe('@vacas')
    expect(fd.get('zonaHoraria')).toBe('America/Lima')
    expect(fd.get('autonomy.PUBLISH')).toBe('1')
    expect(fd.get('piloto.horizonteDiasLibre')).toBe('7')
  })
})

/**
 * El guardián: cada tipo del catálogo con `riesgo` distinto de 'leer' tiene
 * que caer en un `case` de verdad dentro de `ejecutarPaso`, o estar resuelto
 * antes en `ejecutarPasos` (los de `ambito: 'global'`, que no llegan a pedir
 * un proyecto). Sin esta prueba, añadir una ficha nueva al catálogo y
 * olvidarse de implementarla se descubriría el día que alguien la pidiera —
 * como pasó con «crea contenido» antes de esta tarea.
 *
 * Se lee el propio fichero en vez de invocar `ejecutarPaso`: ese ejecuta
 * acciones de servidor de verdad, con su propia base de datos (PGlite), y ese
 * camino ya lo cubren las pruebas de `packages/agents` — aquí solo hace falta
 * saber que el paso NO cae en el «todavía no implementado» del final.
 */
describe('CATALOGO × ejecutarPaso: guardián de cobertura', () => {
  const fuente = readFileSync(join(__dirname, 'gino-orden.ts'), 'utf8')
  const casosDelSwitch = new Set(
    [...fuente.matchAll(/case '([^']+)':/g)].map((m) => m[1] as string),
  )
  // `crear_proyecto` y `parar_todo` son de `ambito: 'global'`: `ejecutarPasos`
  // los resuelve antes de que exista un proyecto, así que nunca llegan al
  // `switch` de `ejecutarPaso`.
  const resueltosEnEjecutarPasos = new Set(['crear_proyecto', 'parar_todo'])

  it('encuentra los pasos ya implementados, para que la lista de arriba no quede obsoleta sola', () => {
    expect(casosDelSwitch.size).toBeGreaterThan(20)
  })

  it.each(CATALOGO.filter((f) => f.riesgo !== 'leer').map((f) => f.tipo))(
    '%s tiene implementación, no cae en «todavía no implementado»',
    (tipo) => {
      expect(casosDelSwitch.has(tipo) || resueltosEnEjecutarPasos.has(tipo)).toBe(true)
    },
  )
})
