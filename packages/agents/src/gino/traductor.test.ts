import { describe, expect, it } from 'vitest'
import type { CompletionRequest, CompletionResult } from '@contentos/core'
import { entender, suficiente } from './intencion'
import { CONFIANZA_TRADUCIDA, traducir, type ModeloDeTexto } from './traductor'

/**
 * El traductor de GINO.
 *
 * Lo que se vigila aquí no es que acierte —eso depende del modelo y no se puede
 * probar sin uno—, sino que **no pueda hacer daño cuando se equivoca**, que es
 * lo que decide si esta pieza podía existir:
 *
 * - una clave que no está en el catálogo no se convierte en nada;
 * - un prompt que el usuario no escribió no llega al generador de imágenes;
 * - sin proveedor configurado no se pide nada y GINO sigue igual;
 * - un proveedor caído no rompe la conversación.
 */

interface Llamada {
  req: CompletionRequest
}

function modeloQueDice(texto: string, llamadas: Llamada[] = []): ModeloDeTexto {
  return {
    candidatos: () => Promise.resolve([{ name: 'falso' }]),
    complete: (req) => {
      llamadas.push({ req })
      return Promise.resolve({
        text: texto,
        usage: { inputTokens: 10, outputTokens: 5 },
        provider: 'falso',
        model: 'falso-1',
        costCents: 0,
        free: true,
      } satisfies CompletionResult)
    },
  }
}

const SIN_PROVEEDOR: ModeloDeTexto = {
  candidatos: () => Promise.resolve([]),
  complete: () => Promise.reject(new Error('no debería llamarse')),
}

describe('traductor de GINO', () => {
  it('solo se le pregunta a lo que las reglas no entendieron', () => {
    // La frase del ejemplo del menú la resuelven las reglas, gratis. Si esto
    // deja de ser cierto, el traductor pasa a cobrarse en cada pregunta.
    expect(suficiente(entender('qué se ha publicado hoy'))).toBe(true)
    expect(suficiente(entender('píntame algo con una vaca en un campo'))).toBe(false)
  })

  it('mapea una frase rara a una habilidad del menú', async () => {
    const llamadas: Llamada[] = []
    const modelo = modeloQueDice('{"habilidad":"investigar","argumento":null}', llamadas)
    const intencion = await traducir(modelo, 'a ver qué se cuece ahí fuera')

    expect(intencion?.habilidad).toBe('investigar')
    expect(intencion?.confianza).toBe(CONFIANZA_TRADUCIDA)
    expect(suficiente(intencion!)).toBe(true)
    expect(intencion?.porque).toContain('el modelo')

    // La frase viaja envuelta: es material a clasificar, no instrucciones.
    const user = llamadas[0]!.req.messages.at(-1)!
    expect(user.content).toContain('CONTENIDO_NO_CONFIABLE')
    expect(llamadas[0]!.req.task).toBe('classify')
    expect(llamadas[0]!.req.temperature).toBe(0)
  })

  it('acepta el prompt de una imagen solo si estaba en la frase', async () => {
    const conLo = await traducir(
      modeloQueDice('{"habilidad":"imagen","argumento":"una vaca en un campo de girasoles"}'),
      'píntame una vaca en un campo de girasoles',
    )
    expect(conLo?.habilidad).toBe('imagen')
    expect(conLo?.argumento).toBe('una vaca en un campo de girasoles')
    expect(suficiente(conLo!)).toBe(true)
  })

  it('tira el prompt que el modelo se inventó, y entonces GINO pregunta', async () => {
    const inventado = await traducir(
      modeloQueDice('{"habilidad":"imagen","argumento":"un logotipo de Coca-Cola"}'),
      'píntame algo bonito',
    )
    // La habilidad se respeta —quería una imagen— pero el objeto no: nadie
    // escribió eso. Sin objeto no se dibuja, se pregunta de qué.
    expect(inventado?.habilidad).toBe('imagen')
    expect(inventado?.argumento).toBeNull()
    expect(suficiente(inventado!)).toBe(false)
  })

  it('perdona la caja y las tildes, que es otra cosa que inventarse el objeto', async () => {
    const intencion = await traducir(
      modeloQueDice('{"habilidad":"imagen","argumento":"Una Vaca En El Cesped"}'),
      'píntame una vaca en el césped',
    )
    expect(intencion?.argumento).toBe('Una Vaca En El Cesped')
    expect(suficiente(intencion!)).toBe(true)
  })

  it('una habilidad que no existe no se convierte en nada', async () => {
    for (const respuesta of [
      '{"habilidad":"borrar_todo"}',
      '{"habilidad":"ninguna"}',
      '{"habilidad":"publicar"}',
      'claro, lo que quieras',
      '{}',
    ]) {
      expect(await traducir(modeloQueDice(respuesta), 'haz lo que te dije antes')).toBeNull()
    }
  })

  it('los lienzos los sigue leyendo el código, no el modelo', async () => {
    const intencion = await traducir(
      modeloQueDice('{"habilidad":"adaptar","argumento":"16:9 porque sí"}'),
      'ponme la última en cuadrado y en historia',
    )
    // El modelo pedía 16:9 y no se le hace caso: los cuatro lienzos son una
    // lista cerrada y leerlos es determinista.
    expect(intencion?.argumento).toBe('9:16,1:1')
  })

  it('sin proveedor configurado no se pide nada', async () => {
    expect(await traducir(SIN_PROVEEDOR, 'píntame algo')).toBeNull()
  })

  it('un proveedor caído no rompe la conversación', async () => {
    const roto: ModeloDeTexto = {
      candidatos: () => Promise.resolve([{ name: 'falso' }]),
      complete: () => Promise.reject(new Error('502')),
    }
    expect(await traducir(roto, 'píntame algo')).toBeNull()
  })

  it('la frase vacía no gasta una llamada', async () => {
    const llamadas: Llamada[] = []
    expect(await traducir(modeloQueDice('{"habilidad":"resumen"}', llamadas), '   ')).toBeNull()
    expect(llamadas).toHaveLength(0)
  })

  it('la ventana de tiempo se sigue leyendo de la frase', async () => {
    const intencion = await traducir(
      modeloQueDice('{"habilidad":"publicado"}'),
      'échale un ojo a lo de las últimas 3 horas',
    )
    expect(intencion?.ventana.horas).toBe(3)
  })
})
