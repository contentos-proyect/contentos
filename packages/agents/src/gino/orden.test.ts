import { describe, expect, it } from 'vitest'
import type { CompletionResult } from '@contentos/core'
import {
  detectaSecreto,
  enmascararSecretos,
  entenderConModelo,
  entenderOrden,
  interpretarConModelo,
  type ContextoOrden,
} from './orden'
import type { ModeloDeTexto } from './traductor'

const SIN_PROYECTOS: ContextoOrden = { proyectos: [] }

function modeloQueDice(texto: string): ModeloDeTexto {
  return {
    candidatos: () => Promise.resolve([{ name: 'falso' }]),
    complete: () =>
      Promise.resolve({
        text: texto,
        usage: { inputTokens: 10, outputTokens: 5 },
        provider: 'falso',
        model: 'falso-1',
        costCents: 0,
        free: true,
      } satisfies CompletionResult),
  }
}

const SIN_PROVEEDOR: ModeloDeTexto = {
  candidatos: () => Promise.resolve([]),
  complete: () => Promise.reject(new Error('no debería llamarse')),
}

const QUE_LANZA: ModeloDeTexto = {
  candidatos: () => Promise.resolve([{ name: 'falso' }]),
  complete: () => Promise.reject(new Error('el proveedor se cayó')),
}

/**
 * GINO · entender una orden completa.
 *
 * Igual que `traductor.test.ts`, lo que se vigila de verdad no es que las
 * reglas acierten con la frase bonita del diseño —eso es lo fácil— sino que
 * nada que no esté anclado en la frase pueda colarse en una orden que
 * después alguien va a ejecutar.
 */
describe('entenderOrden (reglas)', () => {
  it('la frase de ejemplo del diseño sale entera', () => {
    const orden = entenderOrden(
      'vamos a hacer un nuevo proyecto para la tienda Luna, las competencias son @mimos.kids y @bebeshop, programa la investigación y publica a las 3pm durante 10 días',
      SIN_PROYECTOS,
    )

    expect(orden.proyecto).toEqual({ nuevo: expect.stringContaining('Luna') })
    expect(orden.fuente).toBe('reglas')
    expect(orden.soloLectura).toBe(false)

    const tipos = orden.pasos.map((p) => p.tipo)
    expect(tipos).toContain('crear_proyecto')
    expect(tipos).toContain('competidores')
    expect(tipos).toContain('investigar')
    expect(tipos).toContain('campana')

    const competidores = orden.pasos.find((p) => p.tipo === 'competidores')!
    expect(competidores.args['cuentas']).toEqual(['@mimos.kids', '@bebeshop'])

    const campana = orden.pasos.find((p) => p.tipo === 'campana')!
    expect(campana.args['dias']).toBe(10)
    expect(campana.args['horas']).toEqual([15])
  })

  it('"organizame 8 dias a las 3pm con dos posts diarios y vigila a @a y @b"', () => {
    const orden = entenderOrden(
      'organizame 8 dias a las 3pm con dos posts diarios y vigila a @a y @b',
      SIN_PROYECTOS,
    )
    const tipos = orden.pasos.map((p) => p.tipo)
    expect(tipos).toContain('campana')
    expect(tipos).toContain('competidores')

    const campana = orden.pasos.find((p) => p.tipo === 'campana')!
    expect(campana.args['dias']).toBe(8)
    expect(campana.args['horas']).toEqual([15])
    expect(campana.args['piezasPorSemana']).toBe(14)

    const competidores = orden.pasos.find((p) => p.tipo === 'competidores')!
    expect(competidores.args['cuentas']).toEqual(['@a', '@b'])
  })

  it('"programalo para las 3 de la tarde durante dos meses"', () => {
    const orden = entenderOrden(
      'programalo para las 3 de la tarde durante dos meses',
      SIN_PROYECTOS,
    )
    const campana = orden.pasos.find((p) => p.tipo === 'campana')
    expect(campana).toBeDefined()
    expect(campana!.args['dias']).toBe(60)
    expect(campana!.args['horas']).toEqual([15])
  })

  it('"que paso el martes en ropa infantil" pide historial del proyecto', () => {
    const contexto: ContextoOrden = {
      proyectos: [{ slug: 'ropa-infantil', name: 'Ropa infantil' }],
    }
    const orden = entenderOrden('que paso el martes en ropa infantil', contexto)
    expect(orden.proyecto).toEqual({ existente: 'ropa-infantil' })
    expect(orden.soloLectura).toBe(true)
    const historial = orden.pasos.find((p) => p.tipo === 'historial')
    expect(historial).toBeDefined()
    expect(historial!.args['ventana']).toBe('el martes')
  })

  it('"conecta mi instagram" da el paso conectar con la plataforma anclada', () => {
    const orden = entenderOrden('conecta mi instagram', SIN_PROYECTOS)
    expect(orden.pasos).toEqual([{ tipo: 'conectar', args: { plataforma: 'instagram' } }])
    expect(orden.soloLectura).toBe(false)
  })

  // La pregunta real de Alberto el 27/09/2026: GINO contestó el resumen de 24 h.
  // Preguntar si está conectada es LEER; conectarla es otra cosa.
  it.each([
    'ya esta conectada google?',
    '¿Ya está conectada Google?',
    'sigue conectado instagram?',
  ])('"%s" pregunta por las conexiones, no conecta nada', (frase) => {
    const orden = entenderOrden(frase, SIN_PROYECTOS)
    expect(orden.pasos).toEqual([{ tipo: 'conexiones', args: {} }])
    expect(orden.soloLectura).toBe(true)
  })

  it('delega en entender() lo que no reconoce como orden compuesta', () => {
    const orden = entenderOrden('qué se ha publicado hoy', SIN_PROYECTOS)
    expect(orden.pasos).toEqual([{ tipo: 'publicado', args: {} }])
    expect(orden.soloLectura).toBe(true)
  })
})

describe('entenderConModelo', () => {
  it('corta un intérprete lento para que no bloquee la conversación posterior', async () => {
    const lento: ModeloDeTexto = {
      candidatos: async () => [{ name: 'falso' }],
      complete: async (req) => {
        expect(req.signal).toBeDefined()
        await new Promise<void>((resolve) => {
          if (req.signal?.aborted) resolve()
          else req.signal?.addEventListener('abort', () => resolve(), { once: true })
        })
        throw new Error('cancelado')
      },
    }
    expect(
      await interpretarConModelo('una frase abierta', SIN_PROYECTOS, lento, { timeoutMs: 5 }),
    ).toBeNull()
  })
  it('con las reglas alcanza, no llama al modelo', async () => {
    const orden = await entenderConModelo('conecta mi instagram', SIN_PROYECTOS, SIN_PROVEEDOR)
    expect(orden?.pasos[0]?.tipo).toBe('conectar')
  })

  it('descarta un tipo inventado, un @handle que no está en la frase y un número inventado', async () => {
    const modelo = modeloQueDice(
      JSON.stringify({
        proyecto: null,
        pasos: [
          { tipo: 'volar_a_la_luna', args: {} },
          { tipo: 'competidores', args: { cuentas: ['@no_estaba_en_la_frase'] } },
          { tipo: 'campana', args: { dias: 999 } },
        ],
      }),
    )

    // El tipo inventado no existe en el catálogo: fuera.
    // El handle no estaba en la frase: el paso de competidores se queda sin
    // su único argumento obligatorio, así que también cae.
    // 999 se sale del rango 1-180 de campana: cae igual. No queda nada.
    const orden = await interpretarConModelo('haz algo con esto por favor', SIN_PROYECTOS, modelo)
    expect(orden).toBeNull()
  })

  it('si el modelo lanza, no rompe: se queda con las reglas (o null)', async () => {
    const orden = await entenderConModelo('haz algo con esto por favor', SIN_PROYECTOS, QUE_LANZA)
    expect(orden === null || orden.fuente === 'reglas').toBe(true)
  })

  it('sin modelo, se queda con las reglas aunque sean parciales', async () => {
    const orden = await entenderConModelo('haz algo con esto por favor', SIN_PROYECTOS, null)
    expect(orden === null || orden.fuente === 'reglas').toBe(true)
  })

  it('valida una orden completa del modelo cuando todo está anclado en la frase', async () => {
    const modelo = modeloQueDice(
      JSON.stringify({
        proyecto: null,
        pasos: [{ tipo: 'conectar', args: { plataforma: 'instagram' } }],
      }),
    )
    const orden = await entenderConModelo('dame acceso a mi instagram porfa', SIN_PROYECTOS, modelo)
    expect(orden?.pasos).toEqual([{ tipo: 'conectar', args: { plataforma: 'instagram' } }])
    expect(orden?.fuente).toBe('modelo')
  })
})

describe('enmascarado de secretos', () => {
  it('detecta y oculta un Bearer token', () => {
    const frase = 'usa Authorization: Bearer abcdEFGH12345678 para entrar'
    expect(detectaSecreto(frase)).toBe(true)
    expect(enmascararSecretos(frase)).not.toContain('abcdEFGH12345678')
    expect(enmascararSecretos(frase)).toContain('[oculto]')
  })

  it('detecta y oculta "contraseña: xxx" y "password xxx"', () => {
    expect(detectaSecreto('mi contraseña: superSecreta123')).toBe(true)
    expect(enmascararSecretos('mi contraseña: superSecreta123')).not.toContain('superSecreta123')

    expect(detectaSecreto('el password miClaveDe2026')).toBe(true)
    expect(enmascararSecretos('el password miClaveDe2026')).not.toContain('miClaveDe2026')
  })

  it('una frase normal no dispara nada', () => {
    expect(detectaSecreto('conecta mi instagram por favor')).toBe(false)
    expect(enmascararSecretos('conecta mi instagram por favor')).toBe(
      'conecta mi instagram por favor',
    )
  })
})
