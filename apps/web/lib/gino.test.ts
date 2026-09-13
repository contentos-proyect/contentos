import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  ACCIONES,
  entender,
  IMAGE_CARD_WORKFLOW,
  IMAGE_FORMAT_WORKFLOW,
  IMAGE_WORKFLOW,
  type Habilidad,
} from '@contentos/agents'
import { AJUSTES, aTurno, describirAccion, DESTINOS, leerTurno, noEntiendo } from './gino'
import { MODULOS_PROYECTO } from './modules'
import type { Respuesta } from './gino'

/**
 * Lo que GINO contesta, comprobado donde se puede comprobar sin base de datos.
 *
 * Las ramas de `responderLectura` necesitan datos reales y las cubre el motor;
 * aquí está lo que no depende de nadie y sin embargo ya falló: los enlaces.
 * Enlazaba a `/plan` y a `/aprendizajes`, dos rutas que no existen, y nada lo
 * detectó porque el resto de la respuesta era correcta. Un enlace roto dentro de
 * una respuesta que convence es peor que un error: nadie sospecha de él.
 */

const AQUI = dirname(fileURLToPath(import.meta.url))
const PANTALLAS = join(AQUI, '..', 'app')

describe('los enlaces de las respuestas existen', () => {
  /**
   * Contra el disco, no contra una lista. Una prueba que compara la tabla con
   * otra tabla escrita a mano solo comprueba que me equivoqué dos veces igual.
   */
  it.each(Object.entries(DESTINOS))('«%s» tiene su página', (_clave, destino) => {
    const pagina = join(PANTALLAS, 'projects', '[slug]', destino.sub, 'page.tsx')
    expect(existsSync(pagina), pagina).toBe(true)
  })

  it('los ajustes del sistema también', () => {
    expect(existsSync(join(PANTALLAS, AJUSTES.href, 'page.tsx'))).toBe(true)
  })

  /**
   * Y además son secciones anunciadas en el catálogo. Si GINO enlazara a una
   * carpeta que existe pero que la barra lateral no lista, estaría mandando a un
   * sitio al que no se puede volver por su cuenta.
   */
  it('cada destino es una sección del catálogo', () => {
    const delCatalogo = new Set(MODULOS_PROYECTO.map((m) => m.slug))
    const fuera = Object.values(DESTINOS)
      .map((d) => d.sub)
      .filter((sub) => !delCatalogo.has(sub))
    expect(fuera).toEqual([])
  })

  it('ninguno lleva barra de más ni de menos', () => {
    for (const d of Object.values(DESTINOS)) {
      expect(d.sub.startsWith('/')).toBe(false)
      expect(d.sub.endsWith('/')).toBe(false)
    }
  })
})

describe('lo que dice antes de ponerse', () => {
  /**
   * Cada acción tiene su frase. El `default` del `switch` contesta «Hecho.», que
   * es exactamente lo que no se quiere leer cuando acabas de mandar algo: hay que
   * saber qué entendió antes de que lo haga.
   */
  it.each(ACCIONES)('«%s» se anuncia con una frase propia', (habilidad) => {
    const texto = describirAccion({
      habilidad,
      confianza: 1,
      ventana: { horas: 24, etiqueta: 'hoy' },
      argumento: 'un plato de pasta',
      porque: 'prueba',
    })
    expect(texto).not.toBe('Hecho.')
    expect(texto.length).toBeGreaterThan(12)
  })

  it('al generar una imagen repite de qué es, para poder corregirlo', () => {
    const i = entender('genera una imagen de un niño en el césped')
    expect(describirAccion(i)).toContain('un niño en el césped')
  })

  /** Y el titular igual: va a acabar pintado, así que la errata se ve antes. */
  it('al rotular repite el titular entero', () => {
    const i = entender('ponle un titular que diga «Abrimos los domingos»')
    expect(describirAccion(i)).toContain('Abrimos los domingos')
  })
})

describe('cuando no se aclara', () => {
  it('una orden sin objeto se contesta pidiendo el objeto, no con el menú', () => {
    const i = entender('genera una imagen')
    const r = noEntiendo(i, 'genera una imagen')
    expect(r.titular).toContain('dime de qué')
    expect(r.lineas.join(' ')).toContain('estilo visual de la marca')
  })

  /**
   * El rótulo falta por lo mismo que la imagen, pero se pide distinto: el texto
   * es literal, así que la respuesta tiene que enseñar las comillas. Sin ellas,
   * el titular sale cortado por donde adivine el analizador.
   */
  it('una tarjeta sin texto se contesta enseñando las comillas', () => {
    const i = entender('hazme una tarjeta')
    const r = noEntiendo(i, 'hazme una tarjeta')
    expect(i.habilidad).toBe('rotular')
    expect(r.titular).toContain('qué tiene que poner')
    expect(r.lineas.some((l) => l.includes('«'))).toBe(true)
  })

  it('lo que no se parece a nada enseña ejemplos copiables', () => {
    const i = entender('qwerty asdfgh')
    const r = noEntiendo(i, 'qwerty asdfgh')
    expect(r.lineas.join(' ')).toContain('qwerty asdfgh')
    // Los ejemplos van entre comillas españolas porque se copian tal cual.
    expect(r.lineas.some((l) => l.includes('«'))).toBe(true)
    expect(r.enlace).toBeNull()
  })

  it('no se queda callado si no se escribió nada', () => {
    const r = noEntiendo(entender(''), '   ')
    expect(r.lineas[0]).toBe('No escribiste nada.')
  })
})

function respuesta(pregunta: string): Respuesta {
  return {
    intencion: entender(pregunta),
    titular: '3 publicaciones en la última hora.',
    lineas: ['Instagram: 2 · TikTok: 1'],
    enlace: { href: '/projects/vacas/publicaciones', texto: 'Ver publicaciones' },
  }
}

describe('el turno guardado y leído', () => {
  it('lo que se guarda se vuelve a pintar igual', () => {
    const r = respuesta('qué se ha publicado en la última hora')
    const leido = leerTurno(JSON.parse(JSON.stringify(aTurno('qué se ha publicado', r))))
    expect(leido?.titular).toBe(r.titular)
    expect(leido?.lineas).toEqual(r.lineas)
    expect(leido?.enlace).toEqual(r.enlace)
    expect(leido?.habilidad).toBe('publicado')
  })

  it('guarda la ventana dicha en palabras, que es lo que se leerá luego', () => {
    const t = aTurno(
      'qué se publicó en la última hora',
      respuesta('qué se publicó en la última hora'),
    )
    expect(t.ventana).toBe('en la última hora')
    expect(t.confianza).toBeGreaterThan(0)
  })

  /**
   * `events` es append-only: aquí llegan turnos escritos por versiones anteriores
   * y llegarán los de esta cuando la siguiente cambie la forma. Ninguno puede
   * tumbar la pantalla.
   */
  it('un turno sin titular no se pinta, pero no revienta', () => {
    expect(leerTurno({})).toBeNull()
    expect(leerTurno({ titular: '' })).toBeNull()
    expect(leerTurno({ titular: 42 })).toBeNull()
  })

  it('un turno con campos de otra versión se pinta con lo que se entiende', () => {
    const leido = leerTurno({
      titular: 'Algo pasó',
      lineas: ['buena', 7, null, 'otra buena'],
      habilidad: 'una_habilidad_que_ya_no_existe',
      confianza: 'mucha',
      enlace: { href: '/projects/vacas' },
    })
    expect(leido?.lineas).toEqual(['buena', 'otra buena'])
    expect(leido?.habilidad).toBe('una_habilidad_que_ya_no_existe')
    expect(leido?.confianza).toBe(0)
    expect(leido?.enlace).toEqual({ href: '/projects/vacas', texto: 'Ver' })
  })

  it('un enlace a medias se descarta entero en vez de pintar un hueco', () => {
    expect(leerTurno({ titular: 'x', enlace: { texto: 'Ver publicaciones' } })?.enlace).toBeNull()
    expect(leerTurno({ titular: 'x', enlace: 'sí' })?.enlace).toBeNull()
    expect(leerTurno({ titular: 'x', enlace: null })?.enlace).toBeNull()
  })

  it('las líneas que no son lista se quedan en ninguna línea', () => {
    expect(leerTurno({ titular: 'x', lineas: 'una sola' })?.lineas).toEqual([])
  })
})

describe('el reparto entre leer y hacer', () => {
  /**
   * La invariante que sostiene la pantalla: `ginoAction` ejecuta lo que `esAccion`
   * dice que es acción y contesta leyendo todo lo demás. Una habilidad de lectura
   * que se colara en la lista de acciones lanzaría un run por una pregunta.
   */
  it('ninguna pregunta está en la lista de las que ejecutan', () => {
    const lecturas: Habilidad[] = [
      'resumen',
      'publicado',
      'que_toca',
      'investigacion',
      'contenido',
      'analitica',
      'aprendizajes',
      'pendiente',
      'costes',
      'estado',
      'biblioteca',
    ]
    expect(lecturas.filter((h) => ACCIONES.includes(h))).toEqual([])
  })

  /**
   * Lo que GINO le dice a un ciclo —el prompt de la imagen, el activo que hay
   * que adaptar— viaja metiéndoselo al paso que se llama `image`. Si ese paso
   * cambiara de nombre, el parámetro se perdería sin ruido: el ciclo se encolaría
   * igual y fallaría dentro, lejos de aquí. Por eso el nombre se comprueba.
   */
  it('los ciclos que GINO parametriza tienen su paso «image»', () => {
    for (const spec of [IMAGE_WORKFLOW, IMAGE_FORMAT_WORKFLOW, IMAGE_CARD_WORKFLOW]) {
      expect(spec.steps.some((paso) => paso.key === 'image')).toBe(true)
    }
  })

  /** Se guarda en una columna `jsonb`: lo que no sobreviva a `JSON` se pierde. */
  it('el turno es JSON puro', () => {
    const t = aTurno('dame un resumen', respuesta('dame un resumen'))
    expect(JSON.parse(JSON.stringify(t))).toEqual(t)
  })
})
