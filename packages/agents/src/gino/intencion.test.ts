import { describe, expect, it } from 'vitest'
import {
  CONFIANZA_MINIMA,
  CONFIANZA_MINIMA_ACCION,
  entender,
  esAccion,
  extraerLienzos,
  extraerPrompt,
  extraerTitular,
  horizonteDeEncargo,
  leerVentana,
  lienzosDelRotulo,
  MENU,
  normalizarFrase,
  suficiente,
  type Habilidad,
} from './intencion'

/**
 * Entender a Alberto.
 *
 * Estas pruebas son el contrato de GINO: cada frase que debería entender está
 * aquí escrita como él la escribiría —sin tildes, sin signos, en minúsculas o
 * no—, y las tres que puso como ejemplo cuando pidió la mascota están literales.
 *
 * Hay dos grupos que importan más que el resto:
 *
 * - **Preguntar no dispara trabajo.** «qué imágenes tengo» no puede acabar
 *   generando una imagen. Ese error gasta cuota de un proveedor con bolsa diaria
 *   y mete basura en la biblioteca, así que se comprueba por separado.
 * - **Una orden sin objeto no se inventa.** «genera una imagen» a secas no es
 *   una orden completa: falta qué dibujar, y GINO tiene que preguntarlo en vez
 *   de rellenarlo.
 */

/** Atajo: qué habilidad sale de esta frase. */
const h = (texto: string): Habilidad => entender(texto).habilidad

/** Lo que GINO haría de verdad: la habilidad solo si hay confianza para ella. */
function resuelve(texto: string): Habilidad | 'pregunta' {
  const i = entender(texto)
  return suficiente(i) ? i.habilidad : 'pregunta'
}

describe('normalizarFrase', () => {
  it('quita tildes, signos y mayúsculas', () => {
    expect(normalizarFrase('¿Qué se ha PUBLICADO hoy?')).toBe('que se ha publicado hoy')
  })

  it('colapsa los espacios', () => {
    expect(normalizarFrase('  dame   un    resumen  ')).toBe('dame un resumen')
  })

  /** Nadie escribe las tildes siempre. Fallar en eso es un examen de ortografía. */
  it('iguala la frase con tildes y sin ellas', () => {
    expect(normalizarFrase('qué día es')).toBe(normalizarFrase('que dia es'))
  })
})

describe('las frases que pidió Alberto', () => {
  it('«dame un resumen de las ultimas publicaciones» habla de publicaciones', () => {
    // Y no de `resumen`: el resumen la contestaría de refilón, pero preguntó por
    // las publicaciones.
    expect(resuelve('dame un resumen de las ultimas publicaciones')).toBe('publicado')
  })

  it('«que publicaciones o en que cuenta se a publicado en la ultima hora»', () => {
    const i = entender('que publicaciones o en que cuenta se a publicado en la ultima hora')
    expect(i.habilidad).toBe('publicado')
    expect(i.ventana).toEqual({ horas: 1, etiqueta: 'en la última hora' })
    expect(suficiente(i)).toBe(true)
  })

  it('«genera una imagen de un plato de pasta recien servido»', () => {
    const i = entender('genera una imagen de un plato de pasta recien servido')
    expect(i.habilidad).toBe('imagen')
    expect(i.argumento).toBe('un plato de pasta recien servido')
    expect(suficiente(i)).toBe(true)
  })

  it('«haz diseños de este proyecto… publícalo en las redes y haz el contenido de la semana»', () => {
    // La frase con la que Alberto describió el sistema entero, tal cual la
    // escribió. Hasta que existió `encargarse`, GINO contestaba «no te he
    // pillado» con confianza cero.
    const i = entender(
      'haz diseños de este proyecto (el que este seleccionado) publicalo en las redes y haz el contenido de la semana.',
    )
    expect(i.habilidad).toBe('encargarse')
    expect(suficiente(i)).toBe(true)
  })
})

describe('leer', () => {
  const casos: [string, Habilidad][] = [
    ['dame un resumen', 'resumen'],
    ['que ha pasado hoy', 'resumen'],
    ['ponme al dia', 'resumen'],
    ['que has publicado', 'publicado'],
    ['en que cuenta se ha publicado', 'publicado'],
    ['que toca hoy', 'que_toca'],
    ['que viene despues', 'que_toca'],
    ['que has encontrado', 'investigacion'],
    ['que dicen las fuentes', 'investigacion'],
    ['que ideas hay', 'contenido'],
    ['que guiones hay', 'contenido'],
    ['como han funcionado las publicaciones', 'analitica'],
    ['cuantas visitas tenemos', 'analitica'],
    ['que has aprendido', 'aprendizajes'],
    ['que falta', 'pendiente'],
    ['que tengo que aprobar', 'pendiente'],
    ['cuanto se ha gastado', 'costes'],
    ['cuanta cuota queda', 'costes'],
    ['como esta el sistema', 'estado'],
    ['hay algun error', 'estado'],
    ['que imagenes tengo', 'biblioteca'],
    ['que hay en la biblioteca', 'biblioteca'],
    ['donde puedo ver video generado?', 'videos'],
    ['donde puedo ver el video generado hace un momento?', 'videos'],
    ['mis videos', 'videos'],
    ['el video que hiciste', 'videos'],
    ['hola', 'saludo'],
    ['buenas', 'saludo'],
    ['hey', 'saludo'],
    ['buenos dias', 'saludo'],
    // La pregunta de Alberto del 28/09/2026, tal cual.
    ['ya puede publicar directamente en tiktok, fb, instagram etc?', 'publicar_estado'],
    ['que falta para publicar en instagram', 'publicar_estado'],
    ['¿puedo publicar en TikTok?', 'publicar_estado'],
  ]

  for (const [frase, esperada] of casos) {
    it(`«${frase}» → ${esperada}`, () => {
      expect(resuelve(frase)).toBe(esperada)
    })
  }
})

describe('hacer', () => {
  const casos: [string, Habilidad][] = [
    ['genera una imagen de un gato', 'imagen'],
    ['hazme una imagen de la fachada', 'imagen'],
    ['dibuja un gato naranja', 'imagen'],
    ['quiero una imagen de unas gafas de sol', 'imagen'],
    ['investiga', 'investigar'],
    ['busca informacion nueva', 'investigar'],
    ['dame ideas', 'escribir'],
    ['escribe un guion', 'escribir'],
    ['adapta la ultima imagen a historia', 'adaptar'],
    ['recorta la imagen para tiktok', 'adaptar'],
    ['adaptala a cuadrado', 'adaptar'],
    ['ponle un titular que diga «Abrimos los domingos»', 'rotular'],
    ['pon el titular Rebajas de enero', 'rotular'],
    ['rotula la imagen con el texto «Menu del dia»', 'rotular'],
    ['hazme un collage con las ultimas fotos y el titular «Verano»', 'rotular'],
    ['haz el plan del mes', 'planificar'],
    ['gestiona el contenido de este proyecto', 'planificar'],
    // «adapta» señala el recorte y «el plan» la planificación: gana la frase
    // larga, que es la que dice de qué se está hablando.
    ['adapta el plan a lo que funciona', 'planificar'],
    ['encargate de todo', 'encargarse'],
    ['haz el contenido de la semana', 'encargarse'],
    ['publica en las redes', 'encargarse'],
    ['ponlo en piloto automatico', 'encargarse'],
    ['monta el video del guion', 'montar'],
    ['haz el video', 'montar'],
    ['pasa el guion a video', 'montar'],
    ['renderiza el video', 'montar'],
    ['montalo en video', 'montar'],
    ['pausa el proyecto', 'pausar'],
    ['pausa', 'pausar'],
    ['reanuda', 'reanudar'],
    ['sigue trabajando', 'reanudar'],
  ]

  for (const [frase, esperada] of casos) {
    it(`«${frase}» → ${esperada}`, () => {
      expect(resuelve(frase)).toBe(esperada)
    })
  }

  /**
   * Una orden de dos palabras es una orden. Antes de darle un empujón a los
   * verbos iniciales, «dibuja un gato» sacaba 0,33 de confianza y GINO
   * respondía preguntando qué quería — con la frase delante.
   */
  it('una orden corta tiene confianza de sobra para ejecutarse', () => {
    expect(entender('dibuja un gato').confianza).toBeGreaterThanOrEqual(CONFIANZA_MINIMA_ACCION)
  })
})

/**
 * Montar no es escribir, y montar un vídeo no es montar un collage.
 *
 * Las dos confusiones cuestan dinero en direcciones opuestas. Confundir «monta
 * el vídeo» con «escribe un guion» escribe un guion NUEVO —tres llamadas a un
 * modelo— para poder montarlo, que es pagar por deshacer trabajo hecho. Y
 * «monta un collage» ya significaba otra cosa antes de que existiera esta
 * habilidad: si la palabra «monta» se la llevara el vídeo, se rompería algo que
 * funcionaba.
 */
describe('montar el vídeo no se confunde con lo que se le parece', () => {
  /**
   * Se mira la habilidad y no `resuelve`: un collage sin titular acaba en
   * «pregunta» a propósito —falta el texto que va encima— y eso no tiene nada
   * que ver con lo que se comprueba aquí, que es de quién es la palabra.
   */
  const casos: [string, Habilidad][] = [
    ['monta un collage', 'rotular'],
    ['hazme un collage con las ultimas fotos', 'rotular'],
    ['escribe un guion', 'escribir'],
    ['dame ideas para un video', 'escribir'],
    ['que videos hay', 'biblioteca'],
    ['que hay en la biblioteca', 'biblioteca'],
  ]

  for (const [frase, esperada] of casos) {
    it(`«${frase}» sigue siendo ${esperada}`, () => {
      expect(h(frase)).toBe(esperada)
    })
  }

  /** Y al revés: la frase que sí pide el vídeo no puede acabar escribiendo. */
  it('«monta el video del guion» no escribe un guion nuevo', () => {
    expect(resuelve('monta el video del guion')).not.toBe('escribir')
  })
})

describe('preguntar no dispara trabajo', () => {
  /**
   * El error más caro de esta capa. «qué imágenes tengo» lleva la palabra
   * «imagen» dentro; si eso generase una imagen, preguntar por la biblioteca
   * gastaría la bolsa diaria del proveedor.
   */
  const preguntas = [
    'que imagenes tengo',
    'que imagenes hay',
    'cuantas imagenes hay en la biblioteca',
    'que ideas hay',
    'que has escrito',
    'que plan hay',
  ]

  for (const frase of preguntas) {
    it(`«${frase}» no acaba en una acción`, () => {
      const salida = resuelve(frase)
      expect(salida === 'pregunta' || !esAccion(salida as Habilidad)).toBe(true)
    })
  }

  it('una pregunta sobre imágenes va a la biblioteca, no al generador', () => {
    expect(resuelve('que imagenes tengo')).toBe('biblioteca')
  })
})

describe('una orden sin objeto se pregunta, no se rellena', () => {
  it('«genera una imagen» a secas no se ejecuta', () => {
    const i = entender('genera una imagen')
    expect(i.habilidad).toBe('imagen')
    expect(i.argumento).toBeNull()
    expect(suficiente(i)).toBe(false)
  })

  it('«dibuja» a secas tampoco', () => {
    expect(suficiente(entender('dibuja'))).toBe(false)
  })

  /** Dos caracteres no son un prompt; es un dedo resbalado. */
  it('un objeto demasiado corto no cuenta como objeto', () => {
    expect(entender('genera una imagen de ab').argumento).toBeNull()
  })
})

describe('el prompt sale con sus tildes', () => {
  /**
   * Esto va a un modelo de imagen: «un niño en el césped» y «un nino en el
   * cesped» no dibujan lo mismo. Por eso el recorte se hace sobre el texto
   * original y no sobre el normalizado.
   */
  it('conserva tildes, eñes y mayúsculas', () => {
    expect(extraerPrompt('Genera una imagen de un niño en el césped')).toBe('un niño en el césped')
  })

  it('corta por el prefijo más largo que encaje', () => {
    expect(extraerPrompt('hazme una imagen de una pizza')).toBe('una pizza')
    expect(extraerPrompt('dibujame un plato de arroz')).toBe('plato de arroz')
  })

  it('se salta los dos puntos y las comas de después', () => {
    expect(extraerPrompt('genera una imagen: dos tazas de cafe')).toBe('dos tazas de cafe')
  })

  it('encuentra el prefijo aunque no esté al principio', () => {
    expect(extraerPrompt('oye, puedes generarme una imagen de un perro')).toBe('un perro')
  })

  it('sin prefijo no hay prompt', () => {
    expect(extraerPrompt('que imagenes tengo')).toBeNull()
  })
})

describe('a qué lienzo', () => {
  /** Nadie pide «un 9:16». Se pide una historia, un reel, la portada. */
  const casos: [string, string[]][] = [
    ['adapta la imagen a historia', ['9:16']],
    ['adapta la foto para reels', ['9:16']],
    ['recorta la imagen para tiktok', ['9:16']],
    ['ponla en formato vertical', ['9:16']],
    ['adapta la imagen al muro', ['4:5']],
    ['adaptala a cuadrado', ['1:1']],
    ['adapta la imagen a miniatura de youtube', ['16:9']],
    ['adapta la imagen a 9:16', ['9:16']],
    ['adapta la imagen a 1:1', ['1:1']],
  ]

  for (const [frase, esperados] of casos) {
    it(`«${frase}» → ${esperados.join(', ')}`, () => {
      expect(extraerLienzos(frase)).toEqual(esperados)
    })
  }

  it('dos lienzos en la misma frase son dos', () => {
    expect(extraerLienzos('adapta la imagen a historia y a cuadrado')).toEqual(['9:16', '1:1'])
  })

  it('«todos los formatos» son los cuatro', () => {
    expect(extraerLienzos('adapta la imagen a todos los formatos')).toHaveLength(4)
  })

  /**
   * Sin lienzo nombrado, lista vacía. Es la diferencia entre «no lo dijo» y «lo
   * dijo»: quien ejecuta pone el que falta y lo cuenta en la respuesta, así que
   * rellenarlo aquí escondería la decisión.
   */
  it('sin nombrar ninguno, ninguno', () => {
    expect(extraerLienzos('adapta la ultima imagen')).toEqual([])
    expect(entender('adapta la ultima imagen').argumento).toBeNull()
  })

  it('los lienzos pedidos viajan en el argumento', () => {
    expect(entender('adapta la ultima imagen a historia').argumento).toBe('9:16')
  })

  /** Falta un dato con valor razonable, no el objeto de la orden: se ejecuta. */
  it('una orden de adaptar sin lienzo se ejecuta igual', () => {
    expect(suficiente(entender('adapta la ultima imagen'))).toBe(true)
  })
})

describe('el titular del rótulo', () => {
  /**
   * Lo entrecomillado gana a todo porque un titular es texto literal: se pinta
   * tal cual, con sus tildes y sus mayúsculas. Cortarlo por el verbo funciona,
   * pero adivina dónde acaba; las comillas lo dicen.
   */
  it('lo entrecomillado sale tal cual, con tildes y mayúsculas', () => {
    expect(extraerTitular('ponle un titular que diga «Abrimos los DOMINGOS ☀»')).toBe(
      'Abrimos los DOMINGOS ☀',
    )
    expect(extraerTitular('rotula la foto con el texto "Menú del día"')).toBe('Menú del día')
  })

  it('sin comillas se corta por el prefijo', () => {
    expect(extraerTitular('pon el titular Rebajas de enero')).toBe('Rebajas de enero')
    expect(extraerTitular('hazme una tarjeta que diga Volvemos el lunes')).toBe('Volvemos el lunes')
  })

  /**
   * «pon el titular X en historia» acaba diciendo el formato, no el titular. Sin
   * este recorte, «en historia» se pintaría encima de la foto.
   */
  it('el formato del final no entra en el titular', () => {
    expect(extraerTitular('pon el titular Las vacas dan mas leche en historia')).toBe(
      'Las vacas dan mas leche',
    )
    expect(extraerTitular('pon el titular Rebajas para cuadrado')).toBe('Rebajas')
  })

  it('sin nada que poner, no hay titular', () => {
    expect(extraerTitular('hazme una tarjeta')).toBeNull()
    expect(extraerTitular('que imagenes tengo')).toBeNull()
  })

  /** Misma regla que en `imagen`: sin objeto no se ejecuta, se pregunta. */
  it('un rótulo sin texto se pregunta en vez de componerse', () => {
    const i = entender('hazme una tarjeta')
    expect(i.habilidad).toBe('rotular')
    expect(i.argumento).toBeNull()
    expect(suficiente(i)).toBe(false)
  })

  it('el titular viaja en el argumento y la orden se ejecuta', () => {
    const i = entender('ponle un titular que diga «Abrimos los domingos»')
    expect(i.argumento).toBe('Abrimos los domingos')
    expect(suficiente(i)).toBe(true)
  })

  /**
   * El caso que justifica que el lienzo no se lea de la frase entera: la palabra
   * «historia» está dentro del texto que va PINTADO, no es el formato pedido.
   * Sin quitar el titular antes, el rótulo saldría en vertical sin que nadie lo
   * hubiera pedido — y nadie lo vería hasta ver la imagen.
   */
  it('una palabra de formato dentro del titular no cambia el formato', () => {
    const texto = 'ponle un titular que diga «Historia de una vaca»'
    expect(extraerLienzos(texto)).toEqual(['9:16'])
    expect(lienzosDelRotulo(texto, entender(texto).argumento)).toEqual([])
  })

  it('el formato pedido fuera del titular sí cuenta', () => {
    const texto = 'ponle un titular que diga «Historia de una vaca» en cuadrado'
    expect(lienzosDelRotulo(texto, entender(texto).argumento)).toEqual(['1:1'])
  })
})

describe('ventanas de tiempo', () => {
  const casos: [string, number | null][] = [
    ['en la ultima hora', 1],
    ['ahora mismo', 1],
    ['hoy', 24],
    ['ayer', 48],
    ['esta semana', 24 * 7],
    ['este mes', 24 * 30],
    ['en las ultimas 3 horas', 3],
    ['en los ultimos 7 dias', 24 * 7],
    ['en las ultimas 2 semanas', 24 * 14],
    ['en total', null],
  ]

  for (const [frase, horas] of casos) {
    it(`«${frase}» → ${horas === null ? 'sin límite' : `${horas} h`}`, () => {
      expect(leerVentana(normalizarFrase(frase)).horas).toBe(horas)
    })
  }

  it('sin pista de tiempo, un día', () => {
    expect(leerVentana(normalizarFrase('que se ha publicado')).horas).toBe(24)
  })

  /**
   * «última hora» no lleva número, así que tiene que ganar a cualquier regla
   * numérica que pueda aparecer en la misma frase.
   */
  it('«la ultima hora» gana a un numero suelto de la frase', () => {
    expect(
      leerVentana(normalizarFrase('que se publico en la ultima hora en las 3 cuentas')).horas,
    ).toBe(1)
  })

  /** La etiqueta se lee tal cual en la respuesta de GINO: tiene que concordar. */
  it('la etiqueta concuerda en género y número', () => {
    expect(leerVentana(normalizarFrase('en las ultimas 3 horas')).etiqueta).toBe(
      'en las últimas 3 horas',
    )
    expect(leerVentana(normalizarFrase('en los ultimos 5 dias')).etiqueta).toBe(
      'en los últimos 5 días',
    )
    expect(leerVentana(normalizarFrase('en el ultimo 1 dia')).etiqueta).toBe('en el último día')
    expect(leerVentana(normalizarFrase('de las ultimas 2 semanas')).etiqueta).toBe(
      'en las últimas 2 semanas',
    )
  })

  it('un numero absurdo se recorta en vez de pedir un año de historial', () => {
    expect(leerVentana(normalizarFrase('en los ultimos 99999 dias')).horas).toBe(365 * 24)
  })
})

describe('el horizonte de un «encárgate»', () => {
  const casos: [string, 1 | 7 | 30 | null][] = [
    ['encargate de hoy', 1],
    ['encargate de manana', 1],
    ['encargate de la semana', 7],
    ['haz el contenido de esta semana y publicalo', 7],
    ['encargate del mes', 30],
    ['organiza el contenido del mes que viene', 30],
    // Sin ninguna de las tres palabras, no se inventa un horizonte: quien
    // llama se queda con el que el proyecto ya tuviera configurado.
    ['encargate de todo', null],
    ['encargate', null],
  ]

  for (const [frase, horizonte] of casos) {
    it(`«${frase}» → ${horizonte === null ? 'sin cambio' : `${horizonte} día(s)`}`, () => {
      expect(horizonteDeEncargo(normalizarFrase(frase))).toBe(horizonte)
    })
  }

  it('mes gana a semana si por lo que sea aparecen las dos', () => {
    expect(horizonteDeEncargo(normalizarFrase('el mes que viene, no esta semana'))).toBe(30)
  })
})

describe('cuando no entiende', () => {
  it('no inventa una acción', () => {
    const i = entender('asdfgh qwerty')
    expect(i.confianza).toBe(0)
    expect(suficiente(i)).toBe(false)
    expect(i.porque).toContain('no reconocí')
  })

  it('una frase ambigua se queda por debajo del umbral', () => {
    // «que toca» y «que falta» señalan dos habilidades distintas con la misma
    // fuerza: eso es una duda de verdad, no un desempate al azar.
    expect(resuelve('que toca y que falta')).toBe('pregunta')
  })

  it('el umbral de actuar es más alto que el de responder', () => {
    expect(CONFIANZA_MINIMA_ACCION).toBeGreaterThan(CONFIANZA_MINIMA)
  })
})

describe('el menú', () => {
  it('cubre todas las habilidades, sin repetir', () => {
    const enMenu = MENU.map((f) => f.habilidad)
    expect(new Set(enMenu).size).toBe(enMenu.length)
    // Cada ejemplo del menú tiene que resolver a su propia habilidad: si un
    // ejemplo no se entiende, la pantalla estaría ofreciendo algo que no sirve.
    for (const ficha of MENU) {
      expect(h(ficha.ejemplo)).toBe(ficha.habilidad)
    }
  })

  it('los ejemplos del menú son ejecutables tal cual', () => {
    for (const ficha of MENU) {
      expect(suficiente(entender(ficha.ejemplo))).toBe(true)
    }
  })
})
