import { createHash } from 'node:crypto'
import { enmascararSecretos } from '@contentos/agents'

export interface EjemploAtencion {
  conversacion: string
  pregunta: string
  respuesta: string
}
export interface MemoriaAtencion {
  conversaciones: number
  respuestas: number
  palabrasMedianas: number
  palabrasObjetivo: number
  trato: 'tú' | 'usted' | 'sin determinar'
  emojis: boolean
  ejemplos: { pregunta: string; respuesta: string }[]
  conocimiento: { pregunta: string; respuesta: string; veces: number }[]
}
const normal = (t: string) =>
  t
    .normalize('NFKC')
    .toLocaleLowerCase('es')
    .replace(/[¿?¡!.,;:]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
export function anonimizarEjemplo(texto: string, nombres: string[] = []) {
  let t = enmascararSecretos(texto)
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, '[correo]')
    .replace(/\+?\d[\d ().-]{6,}\d/g, '[teléfono]')
    .replace(/https?:\/\/\S+/g, '[enlace]')
  for (const nombre of nombres.filter((n) => n.length >= 3).slice(0, 30))
    t = t.replace(new RegExp(nombre.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu'), '[persona]')
  return t.replace(/[\u200e\u200f\u202a-\u202e]/g, '').trim()
}

/** Lee exportaciones TXT habituales de Android/iOS. No abre ZIP ni ejecuta el contenido. */
export function leerExportacionWhatsApp(
  texto: string,
  negocio: string[],
  conversacion: string,
): EjemploAtencion[] {
  if (texto.length > 4 * 1024 * 1024 || !negocio.length)
    throw new Error('Indica quién respondía por el negocio y usa un TXT de hasta 4 MB')
  const mensajes: { autor: string; texto: string }[] = []
  for (const linea of texto
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .slice(0, 40000)) {
    const limpia = linea.replace(/[\u200e\u200f]/g, '')
    const m =
      /^(?:\[?\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4},?\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[aApP]\.?\s*[mM]\.?)?\]?\s*(?:-\s*)?)([^:]{1,100}):\s?(.*)$/.exec(
        limpia,
      )
    if (m) mensajes.push({ autor: m[1]!.trim(), texto: m[2]! })
    else if (mensajes.length && mensajes[mensajes.length - 1]!.texto.length < 4000)
      mensajes[mensajes.length - 1]!.texto += '\n' + limpia
  }
  const esNegocio = (n: string) => negocio.some((a) => normal(a) === normal(n))
  if (!mensajes.some((m) => esNegocio(m.autor)))
    throw new Error('No se encontró el nombre indicado como quien responde por el negocio')
  const personas = [...new Set(mensajes.filter((m) => !esNegocio(m.autor)).map((m) => m.autor))]
  if (personas.length > 1) throw new Error('Usa conversaciones individuales, no grupos de WhatsApp')
  const nombres = [...negocio, ...personas]
  const ejemplos: EjemploAtencion[] = []
  let pregunta = ''
  for (const m of mensajes) {
    if (!esNegocio(m.autor)) pregunta = (pregunta + ' ' + m.texto).trim().slice(-1200)
    else if (
      pregunta &&
      m.texto.trim() &&
      !/(?:omitido|omitted|deleted|eliminado|cifrad[oa]|encrypted)/i.test(m.texto)
    ) {
      ejemplos.push({
        conversacion,
        pregunta: anonimizarEjemplo(pregunta, nombres).slice(0, 240),
        respuesta: anonimizarEjemplo(m.texto, nombres).slice(0, 600),
      })
      pregunta = ''
    }
  }
  if (!ejemplos.length)
    throw new Error('No se encontraron parejas de pregunta y respuesta en el TXT')
  return ejemplos.slice(-2000)
}

export function analizarConversaciones(entradas: EjemploAtencion[]): MemoriaAtencion {
  const ultimas = [...new Set(entradas.map((e) => e.conversacion))].slice(-500),
    permitidas = new Set(ultimas)
  const vistos = new Set<string>()
  const ejemplos = entradas
    .filter((e) => permitidas.has(e.conversacion))
    .slice(-10000)
    .flatMap((e) => {
      const pregunta = anonimizarEjemplo(e.pregunta).slice(0, 240),
        respuesta = anonimizarEjemplo(e.respuesta).slice(0, 600)
      const digest = e.conversacion + '\n' + pregunta + '\n' + respuesta
      if (!pregunta || !respuesta || vistos.has(digest)) return []
      vistos.add(digest)
      return [{ conversacion: e.conversacion, pregunta, respuesta }]
    })
  if (!ejemplos.length) throw new Error('No hay respuestas humanas válidas para analizar')
  const palabras = ejemplos.map((e) => e.respuesta.split(/\s+/).length).sort((a, b) => a - b),
    mediana = palabras[Math.floor(palabras.length / 2)]!
  const usted = ejemplos.filter((e) =>
    /(?:^|[^\p{L}])(?:usted|su consulta|le podemos|le envío)(?=$|[^\p{L}])/iu.test(e.respuesta),
  ).length
  const tu = ejemplos.filter((e) =>
    /(?:^|[^\p{L}])(?:tú|tu consulta|te podemos|te envío|contigo)(?=$|[^\p{L}])/iu.test(
      e.respuesta,
    ),
  ).length
  const frecuencia = new Map<
    string,
    { pregunta: string; respuesta: string; personas: Set<string> }
  >()
  for (const e of ejemplos) {
    const key = normal(e.pregunta) + '\n' + normal(e.respuesta),
      prev = frecuencia.get(key)
    if (prev) prev.personas.add(e.conversacion)
    else
      frecuencia.set(key, {
        pregunta: e.pregunta,
        respuesta: e.respuesta,
        personas: new Set([e.conversacion]),
      })
  }
  const conocimiento = [...frecuencia.values()]
    .filter((e) => e.personas.size >= 2)
    .sort((a, b) => b.personas.size - a.personas.size)
    .slice(0, 10)
    .map((e) => ({ pregunta: e.pregunta, respuesta: e.respuesta, veces: e.personas.size }))
  const muestras = [
    ...new Map(
      ejemplos.map((e) => [normal(e.respuesta), { pregunta: e.pregunta, respuesta: e.respuesta }]),
    ).values(),
  ]
  // Muestra repartida por el historial, sin copiar las 500 conversaciones a cada prompt.
  const seleccion = Array.from(
    { length: Math.min(8, muestras.length) },
    (_, i) => muestras[Math.floor((i * muestras.length) / Math.min(8, muestras.length))]!,
  )
  return {
    conversaciones: new Set(ejemplos.map((e) => e.conversacion)).size,
    respuestas: ejemplos.length,
    palabrasMedianas: mediana,
    palabrasObjetivo: Math.max(12, Math.min(60, mediana + 8)),
    trato: usted > tu ? 'usted' : tu > usted ? 'tú' : 'sin determinar',
    emojis:
      ejemplos.filter((e) => /\p{Extended_Pictographic}/u.test(e.respuesta)).length /
        ejemplos.length >=
      0.3,
    ejemplos: seleccion,
    conocimiento,
  }
}
export const huellaAprendizaje = (m: MemoriaAtencion) =>
  createHash('sha256').update(JSON.stringify(m)).digest('hex')

/** Formato explícito: sólo parejas humanas autorizadas, sin interpretar instrucciones. */
export function leerEjemplosJson(texto: string, prefijo: string): EjemploAtencion[] {
  let datos: unknown
  try {
    datos = JSON.parse(texto)
  } catch {
    throw new Error('El JSON no es válido')
  }
  if (!Array.isArray(datos) || !datos.length || datos.length > 10000)
    throw new Error('El JSON debe contener entre una y 10 000 parejas')
  return datos.map((v: unknown) => {
    if (!v || typeof v !== 'object')
      throw new Error('El JSON debe indicar conversacion, pregunta y respuesta como textos')
    const e = v as Record<string, unknown>
    if (
      typeof e['conversacion'] !== 'string' ||
      !e['conversacion'].trim() ||
      e['conversacion'].length > 200 ||
      typeof e['pregunta'] !== 'string' ||
      typeof e['respuesta'] !== 'string' ||
      e['pregunta'].length > 4000 ||
      e['respuesta'].length > 4000
    )
      throw new Error(
        'El JSON debe indicar conversacion, pregunta y respuesta como textos de hasta 4000 caracteres',
      )
    return {
      conversacion: `${prefijo}:${e['conversacion']}`,
      pregunta: e['pregunta'],
      respuesta: e['respuesta'],
    }
  })
}
