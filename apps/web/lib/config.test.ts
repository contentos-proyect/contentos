import { describe, expect, it } from 'vitest'
import { CONFIG_POR_DEFECTO, HORIZONTES_PILOTO_VALIDOS, normalizarConfig } from './config'

/**
 * La zona horaria del proyecto: la mitad que le faltaba a la hora del plan
 * (RETOMAR §14, E1). `packages/agents` lee la misma columna con su propio
 * defecto (`zonaHorariaDelProyecto`), así que el valor de aquí abajo no es
 * decorativo: si algún día cambia, tiene que cambiar en los dos sitios.
 */
describe('la zona horaria del proyecto', () => {
  it('por defecto es América/Caracas', () => {
    expect(CONFIG_POR_DEFECTO.identity.zonaHoraria).toBe('America/Caracas')
    expect(normalizarConfig({}).identity.zonaHoraria).toBe('America/Caracas')
    expect(normalizarConfig(null).identity.zonaHoraria).toBe('America/Caracas')
  })

  it('acepta cualquier zona IANA real', () => {
    expect(
      normalizarConfig({ identity: { zonaHoraria: 'Europe/Madrid' } }).identity.zonaHoraria,
    ).toBe('Europe/Madrid')
    expect(normalizarConfig({ identity: { zonaHoraria: 'Asia/Tokyo' } }).identity.zonaHoraria).toBe(
      'Asia/Tokyo',
    )
  })

  it('un texto que no es una zona cae al defecto, no lo deja pasar tal cual', () => {
    expect(normalizarConfig({ identity: { zonaHoraria: 'Lima' } }).identity.zonaHoraria).toBe(
      'America/Caracas',
    )
    expect(normalizarConfig({ identity: { zonaHoraria: 'GMT+5' } }).identity.zonaHoraria).toBe(
      'America/Caracas',
    )
    expect(normalizarConfig({ identity: { zonaHoraria: '' } }).identity.zonaHoraria).toBe(
      'America/Caracas',
    )
  })

  it('un valor que no es texto —número, null— también cae al defecto', () => {
    expect(normalizarConfig({ identity: { zonaHoraria: 42 } }).identity.zonaHoraria).toBe(
      'America/Caracas',
    )
    expect(normalizarConfig({ identity: { zonaHoraria: null } }).identity.zonaHoraria).toBe(
      'America/Caracas',
    )
  })

  it('no pisa el resto de la identidad guardada', () => {
    const c = normalizarConfig({
      identity: { name: 'Vacas', zonaHoraria: 'Europe/Madrid' },
    })
    expect(c.identity.name).toBe('Vacas')
    expect(c.identity.zonaHoraria).toBe('Europe/Madrid')
  })
})

/**
 * El horizonte del piloto: uno de los tres valores válidos, o siete por
 * defecto. `normalizarConfig` es lo único que se prueba aquí porque es lo
 * único con lógica: `leerConfig` y `guardarConfig` son la base de datos sin
 * más, y ya están cubiertos por las pruebas que sí montan una.
 */
describe('el horizonte del piloto en la ficha del proyecto', () => {
  it('por defecto es una semana', () => {
    expect(CONFIG_POR_DEFECTO.piloto.horizonteDias).toBe(7)
    expect(normalizarConfig({}).piloto.horizonteDias).toBe(7)
    expect(normalizarConfig(null).piloto.horizonteDias).toBe(7)
  })

  it('acepta los tres horizontes válidos', () => {
    for (const valor of HORIZONTES_PILOTO_VALIDOS) {
      expect(normalizarConfig({ piloto: { horizonteDias: valor } }).piloto.horizonteDias).toBe(
        valor,
      )
    }
  })

  it('cualquier otro número cae al de siete días, no lo deja pasar tal cual', () => {
    expect(normalizarConfig({ piloto: { horizonteDias: 3 } }).piloto.horizonteDias).toBe(7)
    expect(normalizarConfig({ piloto: { horizonteDias: 0 } }).piloto.horizonteDias).toBe(7)
    expect(normalizarConfig({ piloto: { horizonteDias: -7 } }).piloto.horizonteDias).toBe(7)
    expect(normalizarConfig({ piloto: { horizonteDias: 365 } }).piloto.horizonteDias).toBe(7)
  })

  it('un valor que no es número —texto, null— también cae al de siete días', () => {
    expect(normalizarConfig({ piloto: { horizonteDias: '30' } }).piloto.horizonteDias).toBe(7)
    expect(normalizarConfig({ piloto: { horizonteDias: null } }).piloto.horizonteDias).toBe(7)
    expect(normalizarConfig({ piloto: {} }).piloto.horizonteDias).toBe(7)
  })

  it('no pisa el resto de la ficha guardada', () => {
    const c = normalizarConfig({
      identity: { name: 'Vacas' },
      piloto: { horizonteDias: 30 },
    })
    expect(c.identity.name).toBe('Vacas')
    expect(c.piloto.horizonteDias).toBe(30)
  })
})
