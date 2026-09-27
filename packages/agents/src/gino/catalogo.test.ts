import { describe, expect, it } from 'vitest'
import { CATALOGO, buscarFicha, necesitaConfirmacion } from './catalogo'

/**
 * El catálogo de GINO.
 *
 * Lo que importa comprobar no es que cada ficha "se lea bien" sino las dos
 * cosas de las que depende el resto del paquete: que las claves son únicas
 * (si no, `buscarFicha` devolvería la primera que encontrara y `orden.ts`
 * validaría contra la ficha equivocada) y que `necesitaConfirmacion` marca
 * exactamente lo que el diseño pide que marque.
 */
describe('catálogo de GINO', () => {
  it('no repite ninguna clave', () => {
    const claves = CATALOGO.map((f) => f.tipo)
    expect(new Set(claves).size).toBe(claves.length)
  })

  it('cada ficha describe sus argumentos, no los deja vacíos y sin más', () => {
    for (const ficha of CATALOGO) {
      expect(ficha.titulo.length).toBeGreaterThan(0)
      expect(ficha.descripcion.length).toBeGreaterThan(0)
      expect(ficha.ejemplo.length).toBeGreaterThan(0)
    }
  })

  it('busca una ficha que existe y no encuentra una que no', () => {
    expect(buscarFicha('campana')?.titulo).toBe('Campaña')
    expect(buscarFicha('esto-no-existe')).toBeUndefined()
  })

  it('marca "confirmar" para borrar, desconectar, decidir, publicar y parar todo', () => {
    for (const tipo of [
      'quitar_fuente',
      'quitar_carpeta',
      'desconectar',
      'decidir_aprobacion',
      'decidir_idea',
      'decidir_guion',
      'nivel_publicar',
      'parar_todo',
    ]) {
      expect(necesitaConfirmacion({ pasos: [{ tipo }] })).toBe(true)
    }
  })

  it('no pide confirmar para un paso suelto y reversible', () => {
    expect(necesitaConfirmacion({ pasos: [{ tipo: 'investigar' }] })).toBe(false)
    expect(necesitaConfirmacion({ pasos: [{ tipo: 'resumen' }] })).toBe(false)
  })

  it('cualquier orden con más de un paso pide confirmar, aunque cada uno sea inocuo', () => {
    expect(
      necesitaConfirmacion({ pasos: [{ tipo: 'investigar' }, { tipo: 'competidores' }] }),
    ).toBe(true)
  })

  it('las de leer nunca aparecen como "confirmar" ni "reversible" no marcado', () => {
    for (const ficha of CATALOGO) {
      if (ficha.riesgo === 'leer') {
        expect(necesitaConfirmacion({ pasos: [{ tipo: ficha.tipo }] })).toBe(false)
      }
    }
  })
})
