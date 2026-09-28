/**
 * GINO · entender la frase.
 *
 * Esta es la capa que decide QUÉ quiere Alberto cuando escribe. Y está hecha
 * sin modelo a propósito, por tres razones que pesan más que la elegancia:
 *
 * 1 · **Funciona sin una sola clave.** El sistema puede estar recién instalado
 *     y GINO ya responde. Un asistente que necesita credenciales para entender
 *     «qué se ha publicado hoy» no es un asistente, es una dependencia.
 *
 * 2 · **El catálogo es cerrado.** GINO no puede hacer nada que no esté en esta
 *     lista, y la lista se lee de un tirón. Eso no es una limitación temporal:
 *     es la misma decisión que [ADR-0003] —orquestación determinista, modelo en
 *     las hojas— aplicada a la entrada. Un asistente que traduce una frase a
 *     una acción arbitraria es una inyección de prompt con interfaz de chat.
 *
 * 3 · **Es comprobable.** Cada frase que debería entender es una prueba; una
 *     que falla se arregla añadiendo una palabra, no reentrenando nada.
 *
 * Cuando haya modelo configurado se usará para UNA cosa: mapear una frase que
 * esto no reconoce al menú cerrado de aquí abajo. Nunca para decidir qué hacer.
 */

import type { Aspect } from '@contentos/video'

export type Habilidad =
  // --- Leer. Siempre seguro: no cambia nada. ---
  /** Qué ha pasado: el resumen de una ventana de tiempo. */
  | 'resumen'
  /** Qué se ha publicado, dónde y cuándo. */
  | 'publicado'
  /** Qué toca ahora según el plan. */
  | 'que_toca'
  /** Qué se ha investigado y qué se ha encontrado. */
  | 'investigacion'
  /** Ideas, guiones y textos escritos. */
  | 'contenido'
  /** Cómo está funcionando lo publicado. */
  | 'analitica'
  /** Qué ha aprendido el sistema de sus propios números. */
  | 'aprendizajes'
  /** Qué está esperando a alguien: aprobaciones, errores, cosas a medias. */
  | 'pendiente'
  /** Cuánto se ha gastado y en qué. */
  | 'costes'
  /** Si el sistema está vivo y si algo va mal. */
  | 'estado'
  /** Qué cuentas están conectadas, desde cuándo, y si responden. */
  | 'conexiones'
  /** Qué hay en la biblioteca: imágenes, vídeos, audio. */
  | 'biblioteca'
  /**
   * Dónde ver el vídeo que ya se generó. Vive separada de `biblioteca` porque
   * es la pregunta que de verdad hace Alberto cuando el carril pesado acaba de
   * montar algo —«¿dónde veo el vídeo?»—, y esa frase no puede caer en el
   * recuento genérico de archivos: tiene que decir cuántos hay, en qué formato
   * y llevar directo a la sección de vídeos.
   */
  | 'videos'
  /** Un saludo suelto: no pide nada, solo dice hola. */
  | 'saludo'
  /**
   * Si ya se puede publicar solo en cada red y qué falta: publicador, claves de
   * la app, cuenta conectada, pestillo `PUBLISH_LIVE` y nivel de autonomía.
   * Es la pregunta que hizo Alberto el 28/09/2026 («¿ya puede publicar
   * directamente en tiktok, fb, instagram?») y no tenía respuesta.
   */
  | 'publicar_estado'
  // --- Hacer. Lanza trabajo de verdad. ---
  /** Generar una imagen. */
  | 'imagen'
  /** Llevar una imagen que ya existe al lienzo que pide cada sitio. */
  | 'adaptar'
  /** Componer un titular —y si hace falta un collage— encima de una imagen. */
  | 'rotular'
  /** Salir a buscar en las fuentes. */
  | 'investigar'
  /** Proponer ideas y escribir. */
  | 'escribir'
  /** Montar en vídeo un guion que ya está escrito. */
  | 'montar'
  /** Trazar o repasar el plan de los próximos treinta días. */
  | 'planificar'
  /** Parar el proyecto. */
  | 'pausar'
  /** Volver a arrancarlo. */
  | 'reanudar'
  /**
   * El encargo entero: «haz el contenido de la semana y publícalo». Enciende el
   * piloto automático y arranca el plan ya, sin esperar al reloj. NO publica:
   * cada pieza sigue pasando por la aprobación que marque el nivel de PUBLISH
   * (ADR-0013). Una frase mal entendida puede, como mucho, dejar piezas
   * esperando un visto bueno.
   */
  | 'encargarse'

/**
 * Las que hacen algo.
 *
 * El `as const` no es decoración: de aquí sale el tipo `Accion`, y de ese tipo
 * sale el error de compilación que avisa cuando se añade una habilidad de hacer
 * y se olvida decir qué ciclo lanza. Sin él, ese olvido no se ve hasta que
 * alguien lo pide y GINO contesta «no sé hacer eso todavía».
 */
const LISTA_ACCIONES = [
  'imagen',
  'adaptar',
  'rotular',
  'investigar',
  'escribir',
  'montar',
  'planificar',
  'pausar',
  'reanudar',
  'encargarse',
] as const

/** Una habilidad de las que cambian algo. */
export type Accion = (typeof LISTA_ACCIONES)[number]

export const ACCIONES: readonly Habilidad[] = LISTA_ACCIONES

/** `true` si ejecutar esta habilidad cambia algo. */
export function esAccion(h: Habilidad): h is Accion {
  return ACCIONES.includes(h)
}

export interface Ventana {
  /** Horas hacia atrás. `null` = sin límite, todo lo que haya. */
  horas: number | null
  /** Cómo nombrarla en la respuesta: «en la última hora», «hoy»… */
  etiqueta: string
}

export const VENTANA_POR_DEFECTO: Ventana = { horas: 24, etiqueta: 'en las últimas 24 horas' }

export interface Intencion {
  habilidad: Habilidad
  /**
   * 0 a 1. Es una medida de cuánto de la frase encajó, no una probabilidad.
   *
   * Por debajo de `CONFIANZA_MINIMA` GINO no actúa: pregunta. Importa sobre
   * todo en las acciones, donde equivocarse gasta cuota de verdad.
   */
  confianza: number
  ventana: Ventana
  /** El texto útil: lo que dibujar, lo que buscar. `null` si no hacía falta. */
  argumento: string | null
  /** Qué palabras lo decidieron. Va en la respuesta cuando hay duda. */
  porque: string
}

/** Por debajo de esto, GINO pregunta en vez de responder. */
export const CONFIANZA_MINIMA = 0.34

/**
 * Para ACTUAR hace falta más.
 *
 * Equivocarse en una lectura cuesta una frase («creo que preguntabas por otra
 * cosa»). Equivocarse en una acción gasta cuota, ensucia la biblioteca o para el
 * proyecto. Los dos errores no valen lo mismo, así que no se piden con el mismo
 * umbral.
 */
export const CONFIANZA_MINIMA_ACCION = 0.5

/** Si GINO puede ejecutar esto tal cual, o tiene que preguntar primero. */
export function suficiente(intencion: Intencion): boolean {
  const minimo = esAccion(intencion.habilidad) ? CONFIANZA_MINIMA_ACCION : CONFIANZA_MINIMA
  return intencion.confianza >= minimo
}

/** Cuánto suma un verbo de orden al principio de la frase. Ver `entender`. */
const EMPUJON_DE_ORDEN = 1.5

// ---------------------------------------------------------------------------
// Normalizar
// ---------------------------------------------------------------------------

/**
 * Todo a minúsculas, sin tildes y con un solo espacio.
 *
 * Sin tildes porque nadie las escribe siempre: «que publicaste» y «qué
 * publicaste» son la misma pregunta, y fallar en eso convierte al asistente en
 * un examen de ortografía.
 *
 * Tiene su propio nombre y no reutiliza el `normalizar` de `research/claims`
 * aunque se parezcan: ese limpia afirmaciones para compararlas entre sí, y si
 * algún día necesita borrar una cifra o un signo más, no puede arrastrar con él
 * lo que GINO entiende.
 */
export function normalizarFrase(texto: string): string {
  return texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replace(/[¿?¡!.,;:()"']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// ---------------------------------------------------------------------------
// Ventanas de tiempo
// ---------------------------------------------------------------------------

interface Unidad {
  patron: RegExp
  horas: (n: number) => number
  singular: string
  plural: string
  /**
   * El género es necesario, no decorativo: sin él la etiqueta sale «en los
   * últimos 3 horas». GINO habla en español y estas etiquetas se leen tal cual
   * en su respuesta.
   */
  femenino: boolean
}

const UNIDADES: Unidad[] = [
  {
    patron: /(\d+)\s*(?:h|horas?)\b/,
    horas: (n) => n,
    singular: 'hora',
    plural: 'horas',
    femenino: true,
  },
  {
    patron: /(\d+)\s*(?:d|dias?)\b/,
    horas: (n) => n * 24,
    singular: 'día',
    plural: 'días',
    femenino: false,
  },
  {
    patron: /(\d+)\s*semanas?\b/,
    horas: (n) => n * 24 * 7,
    singular: 'semana',
    plural: 'semanas',
    femenino: true,
  },
  {
    patron: /(\d+)\s*meses?\b/,
    horas: (n) => n * 24 * 30,
    singular: 'mes',
    plural: 'meses',
    femenino: false,
  },
]

/** «en la última hora», «en los últimos 3 días». */
function etiquetaDe(u: Unidad, n: number): string {
  if (n === 1) return u.femenino ? `en la última ${u.singular}` : `en el último ${u.singular}`
  return u.femenino ? `en las últimas ${n} ${u.plural}` : `en los últimos ${n} ${u.plural}`
}

/**
 * De qué periodo habla la frase.
 *
 * Las expresiones fijas van ANTES de las numéricas: «última hora» tiene que
 * ganar a cualquier regla con número, porque no lleva número. Y el orden entre
 * ellas también importa —«esta semana» contiene «semana»—, así que se comprueban
 * de la más específica a la más general.
 */
export function leerVentana(normalizado: string): Ventana {
  const t = normalizado

  if (/\b(siempre|todo el tiempo|historico|desde el principio|en total)\b/.test(t)) {
    return { horas: null, etiqueta: 'en total' }
  }
  if (/\bultima hora\b|\bhace una hora\b|\ben la ultima hora\b/.test(t)) {
    return { horas: 1, etiqueta: 'en la última hora' }
  }
  if (/\bahora mismo\b|\bjusto ahora\b/.test(t)) {
    return { horas: 1, etiqueta: 'en la última hora' }
  }
  if (/\bhoy\b/.test(t)) return { horas: 24, etiqueta: 'hoy' }
  if (/\bayer\b/.test(t)) return { horas: 48, etiqueta: 'desde ayer' }
  if (/\b(esta semana|ultima semana|ultimos dias)\b/.test(t)) {
    return { horas: 24 * 7, etiqueta: 'esta semana' }
  }
  if (/\b(este mes|ultimo mes|ultimas semanas)\b/.test(t)) {
    return { horas: 24 * 30, etiqueta: 'este mes' }
  }

  for (const u of UNIDADES) {
    const m = u.patron.exec(t)
    if (!m) continue
    const n = Math.max(1, Math.min(365, Number(m[1])))
    return { horas: u.horas(n), etiqueta: etiquetaDe(u, n) }
  }

  return VENTANA_POR_DEFECTO
}

/**
 * El horizonte que pide un «encárgate», en días.
 *
 * Vive aparte de `leerVentana` a propósito: esa lee «cuánto hace falta mirar
 * hacia atrás» para una PREGUNTA, y aquí hace falta lo contrario —cuánto plan
 * trazar hacia delante— con un vocabulario más corto y unos huecos distintos
 * («del mes» no dispara `leerVentana`, que solo reconoce «este mes»). Sigue
 * siendo menú cerrado: no hay modelo de por medio y no se inventa nada, solo
 * se busca una de tres palabras que ya estaban en la frase.
 *
 * `null` cuando no aparece ninguna: quien llama se queda con el horizonte que
 * el proyecto ya tuviera configurado, en vez de forzar uno.
 */
export function horizonteDeEncargo(normalizado: string): number | null {
  if (/\bmes\b/.test(normalizado)) return 30
  if (/\bsemana\b/.test(normalizado)) return 7
  if (/\b(hoy|manana)\b/.test(normalizado)) return 1
  return null
}

// ---------------------------------------------------------------------------
// Reglas
// ---------------------------------------------------------------------------

interface Regla {
  habilidad: Habilidad
  /**
   * Frases que señalan esta habilidad. Pesan por número de palabras: «que se ha
   * publicado» es una señal mucho más firme que «publicado» suelto, y así una
   * frase larga y concreta gana a una coincidencia accidental.
   */
  frases: string[]
}

const REGLAS: Regla[] = [
  {
    habilidad: 'resumen',
    frases: [
      'dame un resumen',
      'hazme un resumen',
      'resumen de lo que ha pasado',
      'que ha pasado',
      'que has hecho',
      'que se ha hecho',
      'como va esto',
      'como va el proyecto',
      'ponme al dia',
      'al dia',
      'resumen',
      'novedades',
    ],
  },
  {
    habilidad: 'publicado',
    frases: [
      // Estas dos existen porque «dame un resumen de las últimas publicaciones»
      // es una de las frases que Alberto puso como ejemplo, y sin ellas ganaba
      // `resumen`: el resumen la contesta de refilón, pero no es lo que pidió.
      'resumen de las ultimas publicaciones',
      'resumen de las publicaciones',
      'en que cuenta se ha publicado',
      'que se ha publicado',
      'que se han publicado',
      'que has publicado',
      'que publicaciones',
      'donde se ha publicado',
      'ultimas publicaciones',
      'se han publicado',
      'que se publico',
      'en que cuenta',
      'en que red',
      'publicaciones',
      'publicado',
      'publicamos',
      'se publico',
    ],
  },
  {
    habilidad: 'que_toca',
    frases: [
      'que tengo pendiente de publicar',
      'plan de publicacion',
      'que viene despues',
      'que hay para hoy',
      'que plan hay',
      'que hay manana',
      'que toca ahora',
      'siguiente pieza',
      'proximo hueco',
      'que toca hoy',
      'calendario',
      'que toca',
      'el plan',
    ],
  },
  {
    habilidad: 'investigacion',
    frases: [
      'que has encontrado',
      'que has investigado',
      'que hallazgos hay',
      'hallazgos',
      'que dicen las fuentes',
      'las fuentes',
      'investigacion',
      'que se sabe de',
    ],
  },
  {
    habilidad: 'contenido',
    frases: [
      'que ideas hay',
      'que ideas tienes',
      'que guiones hay',
      'los guiones',
      'las ideas',
      'que has escrito',
      'textos',
      'copys',
      'contenido escrito',
    ],
  },
  {
    habilidad: 'analitica',
    frases: [
      'como van las publicaciones',
      'como han funcionado',
      'como ha funcionado',
      'como funcionan',
      'que tal funciona',
      'que tal van',
      'cuantas visitas',
      'cuantas vistas',
      'metricas',
      'analitica',
      'rendimiento',
      'views',
      'alcance',
    ],
  },
  {
    habilidad: 'aprendizajes',
    frases: [
      'que has aprendido',
      'que hemos aprendido',
      'aprendizajes',
      'que funciona mejor',
      'que conclusiones hay',
      'conclusiones',
    ],
  },
  {
    habilidad: 'pendiente',
    frases: [
      'que falta',
      'que esta pendiente',
      'que espera aprobacion',
      'aprobaciones',
      'que tengo que aprobar',
      'hay algo esperando',
      'pendiente',
      'bloqueado',
    ],
  },
  {
    habilidad: 'costes',
    frases: [
      'cuanto he gastado',
      'cuanto se ha gastado',
      'cuanto cuesta',
      'cuanto llevamos gastado',
      'coste',
      'costes',
      'gasto',
      'presupuesto',
      'cuanta cuota queda',
    ],
  },
  {
    habilidad: 'estado',
    frases: [
      'como esta el sistema',
      'esta todo bien',
      'va algo mal',
      'hay errores',
      'hay algun error',
      'estado del sistema',
      'sigues vivo',
      'funcionando',
      'salud',
    ],
  },
  {
    habilidad: 'conexiones',
    frases: [
      'esta conectada',
      'esta conectado',
      'estan conectadas',
      'estan conectados',
      'sigue conectada',
      'sigue conectado',
      'cuentas conectadas',
      'que cuentas',
      'conexiones',
      'conexion con',
      'esta desconectada',
      'esta desconectado',
      'permiso de google',
      'permiso de meta',
      'permiso de instagram',
      'funciona google',
      'funciona instagram',
    ],
  },
  {
    habilidad: 'biblioteca',
    frases: [
      'que imagenes hay',
      'que imagenes tengo',
      'que hay en la biblioteca',
      'la biblioteca',
      'que videos hay',
      'mis imagenes',
      'archivos',
      'activos',
    ],
  },
  {
    habilidad: 'videos',
    /**
     * Distinta de `biblioteca` a propósito: «qué vídeos hay» es un recuento
     * genérico de archivos y se queda en `biblioteca` (frase de arriba, y hay
     * una prueba que lo fija). Esto es la pregunta puntual por EL vídeo que se
     * acaba de generar, así que las frases llevan «generado», «hiciste» o
     * «mis vídeos» —nunca «hay» suelto, que es la palabra de `biblioteca`—.
     * Tampoco se confunde con `conexiones`: ahí no aparece la palabra «vídeo».
     */
    frases: [
      'donde puedo ver el video generado',
      'donde puedo ver video generado',
      'donde puedo ver el video',
      'donde puedo ver video',
      'donde ver el video',
      'donde ver video',
      'video generado',
      'el video que hiciste',
      'el video que has hecho',
      'mis videos',
    ],
  },
  {
    habilidad: 'publicar_estado',
    // Preguntas, no órdenes: «publica a las 3pm» es una campaña y no casa con
    // ninguna de estas; «qué se ha publicado» es `publicado`.
    frases: [
      'ya puede publicar',
      'puede publicar',
      'puedes publicar',
      'puedo publicar',
      'publicar directamente',
      'publica solo',
      'publicar solo',
      'publicar de verdad',
      'que falta para publicar',
      'falta para publicar',
      'listo para publicar',
    ],
  },
  {
    habilidad: 'saludo',
    frases: ['buenos dias', 'buenas tardes', 'buenas noches', 'que tal', 'hola', 'buenas', 'hey'],
  },
  {
    habilidad: 'imagen',
    frases: [
      'genera una imagen',
      'generame una imagen',
      'generarme una imagen',
      'crea una imagen',
      'creame una imagen',
      'hazme una imagen',
      'haz una imagen',
      'necesito una imagen',
      'quiero una imagen',
      'una foto de',
      'imagen de',
      'dibujame',
      'dibuja',
      'ilustra',
    ],
  },
  {
    habilidad: 'adaptar',
    /**
     * Ninguna de estas frases dice «imagen» a secas, y es a propósito: la
     * palabra sola ya la reclaman `biblioteca` («qué imágenes hay») e `imagen`
     * («genera una imagen»). Lo que separa a esta habilidad es el verbo —adaptar,
     * recortar, ajustar— o el nombre de un lienzo.
     */
    frases: [
      'adapta la ultima imagen',
      'recorta la ultima imagen',
      'adapta esta imagen',
      'adapta esa imagen',
      'adaptame la imagen',
      'adapta la imagen',
      'adapta la foto',
      'recorta la imagen',
      'recorta la foto',
      'ajusta la imagen',
      'pasa la imagen a',
      'ponla en formato',
      'a formato historia',
      'formato historia',
      'formato vertical',
      'formato cuadrado',
      'cambiale el formato',
      'redimensiona',
      'adaptala',
      'recortala',
      'adapta',
      'recorta',
    ],
  },
  {
    habilidad: 'rotular',
    /**
     * Tres maneras de pedir lo mismo, y las tres están: el titular («pon un
     * titular»), el texto encima («pon texto sobre la foto») y el collage
     * («monta un collage»). Son la misma operación porque salen del mismo paso
     * —`media.image_card`—, y separarlas en dos habilidades obligaría a Alberto
     * a saber qué hace por dentro para elegir el verbo.
     *
     * «collage» va suelto y «titular» no: el primero no lo escribe nadie para
     * preguntar nada, mientras que el segundo aparece dentro de «con el
     * titular…», que ya cuenta como frase larga y gana por sí sola.
     */
    frases: [
      'texto encima de la imagen',
      'texto encima de la foto',
      'texto sobre la imagen',
      'texto sobre la foto',
      'ponle un titular',
      'pon un titular',
      'pon el titular',
      'ponle un texto',
      'pon un texto encima',
      'pon texto encima',
      'anade un titular',
      'anadele un titular',
      'rotula la imagen',
      'rotula la foto',
      'hazme una tarjeta',
      'haz una tarjeta',
      'quiero una tarjeta',
      'necesito una tarjeta',
      'hazme un collage',
      'haz un collage',
      'monta un collage',
      'junta las fotos',
      'junta las imagenes',
      'rotulala',
      'rotula',
      'collage',
    ],
  },
  {
    habilidad: 'investigar',
    frases: [
      'investiga',
      'busca informacion',
      'busca en las fuentes',
      'mira las fuentes',
      'actualiza la investigacion',
      'ponte a investigar',
      'rastrea',
    ],
  },
  {
    habilidad: 'escribir',
    frases: [
      'escribe un guion',
      'escribe algo',
      'dame ideas',
      'proponme ideas',
      'genera ideas',
      'redacta',
      'escribe',
      'necesito ideas',
    ],
  },
  {
    habilidad: 'montar',
    /**
     * Todas llevan «video» encima. No hay ni una frase suelta, y es a propósito:
     * «monta» solo ya significa otra cosa —«monta un collage», que vive en
     * `rotular`— y «renderiza» a secas lo escribiría cualquiera pensando en una
     * imagen. La palabra que desambigua tiene que estar escrita.
     *
     * Nada de esto pisa a `biblioteca`: allí las frases de vídeo son preguntas
     * («qué vídeos hay») y estas son órdenes.
     */
    frases: [
      'monta el video del guion',
      'haz el video del guion',
      'pasa el guion a video',
      'convierte el guion en video',
      'monta el video',
      'montame el video',
      'haz el video',
      'hazme el video',
      'quiero el video',
      'necesito el video',
      'renderiza el video',
      'renderiza el guion',
      'montalo en video',
      'pasalo a video',
    ],
  },
  {
    habilidad: 'planificar',
    frases: [
      'gestiona el contenido',
      'haz el plan',
      'planifica',
      'traza el plan',
      'organiza los proximos dias',
      'organiza el mes',
      'replantea el plan',
      // «adapta el plan» es replanificar, no recortar una imagen. Está aquí para
      // ganar por longitud a «adapta» suelto, que señala la otra habilidad.
      'adapta el plan',
    ],
  },
  {
    habilidad: 'encargarse',
    // Frases largas a propósito: «contenido de la semana» tiene que ganar a
    // «haz el plan» y a «publicado», que son las dos con las que se cruza. La
    // frase con la que Alberto describió lo que quiere está entera en la prueba.
    frases: [
      'contenido de la semana',
      'contenido de esta semana',
      'contenido de la proxima semana',
      'contenido semanal',
      'contenido para la semana',
      'publicalo en las redes',
      'publica en las redes',
      'subelo a las redes',
      'sube a las redes',
      'gestiona las redes',
      'lleva las redes',
      'llevame las redes',
      'disenos de este proyecto',
      'encargate de todo',
      'encargate de las redes',
      'encargate',
      'piloto automatico',
      'modo autonomo',
    ],
  },
  {
    habilidad: 'pausar',
    frases: [
      'para el proyecto',
      'pausa el proyecto',
      'pausa todo',
      'detente',
      'para todo',
      'pausa',
    ],
  },
  {
    habilidad: 'reanudar',
    frases: [
      'reanuda el proyecto',
      'reanuda',
      'continua el proyecto',
      'vuelve a arrancar',
      'sigue trabajando',
      'despierta',
    ],
  },
]

/**
 * Marcas de pregunta.
 *
 * Sirven para una decisión concreta: «¿qué imágenes tengo?» contiene «imagen» y
 * NO es una orden de dibujar. Sin esto, preguntar por la biblioteca gastaría
 * cuota de generación — el error más caro que puede cometer esta capa.
 */
const PREGUNTA =
  /\b(que|cual|cuales|cuanto|cuanta|cuantos|cuantas|como|cuando|donde|quien|hay|tengo|tienes|sabes|dime|muestrame|ensename)\b/

/**
 * Verbos que, al principio, dejan claro que es una orden.
 *
 * `necesito` y `quiero` NO están a propósito, aunque encabecen órdenes: son
 * demasiado frecuentes en frases de lectura («necesito ver las publicaciones») y
 * ahí el descuento que esto aplica a las lecturas hace daño. Las órdenes que
 * empiezan así —«quiero una imagen de…»— ya puntúan alto por sí solas.
 */
const ORDEN_AL_PRINCIPIO =
  /^(genera|generame|generarme|crea|creame|haz|hazme|dibuja|dibujame|investiga|busca|escribe|redacta|planifica|organiza|pausa|para|reanuda|continua|sigue|ilustra|rastrea|mira|actualiza|traza|replantea|ponte|detente|despierta|adapta|adaptame|adaptala|recorta|recortame|recortala|ajusta|redimensiona|convierte|pasa|pon|ponle|ponla|anade|anadele|rotula|rotulame|rotulala|monta|junta|titula|encargate|encargarte|publica|publicalo|gestiona|lleva|llevame|sube|subelo)\b/

const PREFIJOS_IMAGEN = [
  'generarme una imagen de',
  'generarme una imagen',
  'generame una imagen de',
  'generame una imagen',
  'genera una imagen de',
  'genera una imagen',
  'creame una imagen de',
  'creame una imagen',
  'crea una imagen de',
  'crea una imagen',
  'hazme una imagen de',
  'hazme una imagen',
  'haz una imagen de',
  'haz una imagen',
  'necesito una imagen de',
  'quiero una imagen de',
  'una imagen de',
  'una foto de',
  'imagen de',
  'foto de',
  'dibujame un',
  'dibujame una',
  'dibujame',
  'dibuja un',
  'dibuja una',
  'dibuja',
  'ilustra',
]

/**
 * Lo que queda de la frase una vez quitada la orden: eso es lo que hay que dibujar.
 *
 * Se recorta sobre el texto ORIGINAL —con sus tildes, su caja y sus comas— porque
 * esto va a un generador de imagen: «un niño en el césped» no es «un nino en el
 * cesped», y la tilde cambia lo que dibuja el modelo.
 *
 * El recorte va por palabras y no por posición de carácter. Traducir un índice
 * del texto normalizado al original es posible pero frágil —normalizar borra
 * signos y colapsa espacios, así que las longitudes no coinciden—, y un fallo de
 * un carácter se come la primera letra del prompt. Comparando palabra a palabra
 * el punto de corte es exacto por construcción.
 */
function restoTrasPrefijo(original: string, prefijos: readonly string[]): string | null {
  const palabras = original.match(/\S+/g) ?? []
  // Cada palabra del original, normalizada por separado. Conservar la
  // correspondencia uno a uno es lo que permite cortar donde toca.
  const normales = palabras.map((p) => normalizarFrase(p))

  for (const prefijo of prefijos) {
    const objetivo = prefijo.split(' ')
    for (let i = 0; i + objetivo.length <= normales.length; i++) {
      if (!objetivo.every((palabra, j) => normales[i + j] === palabra)) continue
      const resto = palabras
        .slice(i + objetivo.length)
        .join(' ')
        .replace(/^[:,\-–—\s]+/, '')
        .trim()
      // Gana el PRIMER prefijo que encaja, y la lista va de más largo a más
      // corto. Si el largo no deja nada que dibujar, no hay objeto: dejar que lo
      // rescate uno más corto convertiría «genera una imagen de ab» en un prompt
      // que dice «de ab», y eso se lo mandaría al generador tal cual.
      return resto.length >= 3 ? resto : null
    }
  }
  return null
}

export function extraerPrompt(original: string): string | null {
  return restoTrasPrefijo(original, PREFIJOS_IMAGEN)
}

// ---------------------------------------------------------------------------
// Lienzos
// ---------------------------------------------------------------------------

/**
 * Los cuatro lienzos, en el orden en que conviene ofrecerlos.
 *
 * El tipo `Aspect` viene del motor de vídeo, que es donde vive la lista de
 * formatos que el sistema sabe montar: si allí se añade uno, esto deja de
 * compilar en vez de quedarse corto en silencio.
 */
export const TODOS_LOS_LIENZOS: readonly Aspect[] = ['9:16', '4:5', '1:1', '16:9']

/** Cómo se llama cada lienzo cuando hay que enseñarlo. */
export const ETIQUETAS_LIENZO: Record<Aspect, string> = {
  '9:16': 'Historia',
  '4:5': 'Muro',
  '1:1': 'Cuadrado',
  '16:9': 'Miniatura',
}

/**
 * «Historia · 9:16»: el nombre que se pide y el número que sale en la ficha.
 *
 * Una clave desconocida se devuelve tal cual en vez de romper: esto también pinta
 * turnos guardados por versiones anteriores, y un turno viejo con un formato que
 * ya no existe tiene que poder leerse.
 */
export function nombreDeLienzo(clave: string): string {
  const etiqueta = (ETIQUETAS_LIENZO as Record<string, string | undefined>)[clave]
  return etiqueta ? `${etiqueta} · ${clave}` : clave
}

/**
 * Cómo nombra Alberto cada lienzo.
 *
 * A la izquierda lo que se escribe —«historia», «vertical», «portada»—, a la
 * derecha lo que entiende FFmpeg. Nadie pide «un 9:16»: se pide una historia. Y
 * quien sí escribe «9:16» ya sabe lo que quiere, así que también vale: las
 * claves con espacio existen porque `normalizarFrase` convierte los dos puntos
 * en un espacio.
 */
const NOMBRES_DE_LIENZO: Record<string, Aspect> = {
  historia: '9:16',
  historias: '9:16',
  stories: '9:16',
  story: '9:16',
  reel: '9:16',
  reels: '9:16',
  tiktok: '9:16',
  vertical: '9:16',
  '9 16': '9:16',
  muro: '4:5',
  feed: '4:5',
  '4 5': '4:5',
  cuadrado: '1:1',
  cuadrada: '1:1',
  '1 1': '1:1',
  miniatura: '16:9',
  portada: '16:9',
  youtube: '16:9',
  horizontal: '16:9',
  apaisado: '16:9',
  '16 9': '16:9',
}

/** «todos los formatos» y sus variantes, que valen por los cuatro. */
const TODOS = /\btodos los (formatos|tamanos|lienzos)\b|\btodas las redes\b|\ben todos lados\b/

/**
 * A qué lienzos hay que llevar la imagen.
 *
 * Si no se nombra ninguno devuelve la lista vacía **a propósito**. Poner aquí un
 * formato por defecto lo convertiría en una decisión invisible; quien ejecuta
 * elige el que falta y lo dice en la respuesta, que es donde se puede corregir.
 */
export function extraerLienzos(texto: string): Aspect[] {
  const t = normalizarFrase(texto)
  if (TODOS.test(t)) return [...TODOS_LOS_LIENZOS]

  // El recorrido va por el catálogo, no por la frase: el orden del resultado es
  // el de `TODOS_LOS_LIENZOS`, que es el mismo que ve Alberto en la biblioteca.
  const pedidos: Aspect[] = []
  for (const [nombre, aspecto] of Object.entries(NOMBRES_DE_LIENZO)) {
    if (!t.includes(nombre)) continue
    if (!pedidos.includes(aspecto)) pedidos.push(aspecto)
  }
  return [...TODOS_LOS_LIENZOS].filter((a) => pedidos.includes(a))
}

// ---------------------------------------------------------------------------
// Titulares
// ---------------------------------------------------------------------------

/**
 * Los pares de comillas que puede escribir alguien de verdad.
 *
 * Las angulares primero porque son las españolas, y las rectas al final porque
 * el apóstrofo también las escribe sin querer. El mínimo de tres caracteres es
 * lo que impide que un «no» entrecomillado se convierta en un titular.
 */
const ENTRECOMILLADO: readonly RegExp[] = [
  /«([^»]{3,240})»/,
  /“([^”]{3,240})”/,
  /"([^"]{3,240})"/,
  /'([^']{3,240})'/,
]

const PREFIJOS_TITULAR = [
  'que ponga',
  'que diga',
  'con el titular',
  'con el texto',
  'con el titulo',
  'el titular',
  'el titulo',
  'diciendo',
  'titular',
  'titulo',
]

/**
 * Los nombres de lienzo que son una palabra suelta, para poder recortarlos.
 *
 * Sale del mismo catálogo que los reconoce, y no de una lista escrita otra vez:
 * añadir «short» ahí arriba tiene que arreglar esto también.
 */
const COLA_DE_LIENZO = new RegExp(
  `[\\s,]+(?:en|para|a)\\s+(?:${Object.keys(NOMBRES_DE_LIENZO)
    .filter((n) => /^[a-z]+$/.test(n))
    .join('|')})\\s*$`,
  'i',
)

/**
 * Qué texto hay que componer encima de la imagen.
 *
 * Lo entrecomillado gana a todo, y por eso el ejemplo del menú lleva comillas:
 * un titular es texto literal —con sus tildes, su caja y sus comas— y las
 * comillas son la única forma de decir dónde empieza y dónde acaba sin
 * adivinarlo. Sin ellas se corta por el verbo, como en `extraerPrompt`.
 *
 * El lienzo se recorta del final porque es lo que más se escribe: «pon el
 * titular Las vacas dan más leche en historia» acaba en «en historia», y eso es
 * el formato, no parte del titular. Va después del recorte por prefijo para que
 * un titular entrecomillado no lo sufra nunca.
 */
export function extraerTitular(original: string): string | null {
  for (const patron of ENTRECOMILLADO) {
    const m = patron.exec(original)
    const texto = m?.[1]?.trim()
    if (texto && texto.length >= 3) return texto
  }

  const resto = restoTrasPrefijo(original, PREFIJOS_TITULAR)
  if (!resto) return null
  const limpio = resto.replace(COLA_DE_LIENZO, '').trim()
  return limpio.length >= 3 ? limpio : null
}

/**
 * A qué lienzos va un rótulo, sin hacer caso de lo que diga el titular.
 *
 * «ponle un titular que diga «Historia de una vaca»» no pide formato de
 * historia: esa palabra va PINTADA, no es parte del encargo. Quitar el titular
 * antes de buscar el lienzo es lo único que separa una palabra de la orden de
 * una palabra del contenido, y sin ello el formato cambiaría en silencio según
 * lo que se escriba encima de la foto.
 */
export function lienzosDelRotulo(texto: string, titular: string | null): Aspect[] {
  return extraerLienzos(titular ? texto.replace(titular, ' ') : texto)
}

/**
 * Qué quiere decir esta frase.
 *
 * La puntuación es deliberadamente simple: suma de palabras de cada frase que
 * encaja. Lo que la hace funcionar no es la fórmula sino el orden de los
 * desempates, y hay dos que importan:
 *
 * - Una frase con forma de PREGUNTA penaliza a las acciones. Preguntar nunca
 *   debe disparar trabajo.
 * - Una frase que empieza con un verbo de orden penaliza a las lecturas, para
 *   que «genera ideas» no acabe siendo «enséñame las ideas».
 */
export function entender(texto: string): Intencion {
  const t = normalizarFrase(texto)
  const ventana = leerVentana(t)
  const pregunta = PREGUNTA.test(t)
  const orden = ORDEN_AL_PRINCIPIO.test(t)

  let mejor: { habilidad: Habilidad; puntos: number; señal: string } | null = null
  let segundo = 0

  for (const regla of REGLAS) {
    let puntos = 0
    let señal = ''
    for (const frase of regla.frases) {
      if (!t.includes(frase)) continue
      const peso = frase.split(' ').length
      if (peso > puntos) {
        puntos = peso
        señal = frase
      }
    }
    if (puntos === 0) continue

    const accion = esAccion(regla.habilidad)
    if (accion) {
      // Preguntar no dispara trabajo.
      if (pregunta && !orden) puntos *= 0.3
      // Pero un verbo de orden al principio sí: «dibuja un gato» son dos
      // palabras y no tiene nada de ambiguo. Sin este empujón, las órdenes más
      // cortas —las que más se escriben— se quedaban por debajo del umbral.
      else if (orden) puntos += EMPUJON_DE_ORDEN
    } else if (orden && !pregunta) {
      // Y al revés: «genera ideas» no es «enséñame las ideas».
      puntos *= 0.6
    }

    if (!mejor || puntos > mejor.puntos) {
      if (mejor) segundo = Math.max(segundo, mejor.puntos)
      mejor = { habilidad: regla.habilidad, puntos, señal }
    } else {
      segundo = Math.max(segundo, puntos)
    }
  }

  if (!mejor) {
    return {
      habilidad: 'resumen',
      confianza: 0,
      ventana,
      argumento: null,
      porque: 'no reconocí nada en la frase',
    }
  }

  // Confianza: cuánto encajó, y cuánto más que la segunda opción. Dos
  // habilidades empatadas son una duda de verdad, no una elección al azar.
  const fuerza = Math.min(1, mejor.puntos / 3)
  const margen = segundo > 0 ? Math.min(1, (mejor.puntos - segundo) / mejor.puntos + 0.45) : 1
  let confianza = Math.round(fuerza * margen * 100) / 100

  let argumento: string | null = null
  if (mejor.habilidad === 'imagen') {
    argumento = extraerPrompt(texto)
    // Sin nada que dibujar, no hay intención de dibujar todavía: hay que
    // preguntar qué. Se marca bajando la confianza en vez de inventar un prompt.
    if (!argumento) confianza = Math.min(confianza, 0.2)
  } else if (mejor.habilidad === 'adaptar') {
    // Los lienzos pedidos, separados por coma. Que no haya ninguno NO baja la
    // confianza: «adapta la última imagen» es una orden completa. Falta un dato
    // con un valor razonable, no el objeto de la orden —al revés que en `imagen`,
    // donde sin prompt no hay nada que dibujar—.
    const lienzos = extraerLienzos(texto)
    argumento = lienzos.length > 0 ? lienzos.join(',') : null
  } else if (mejor.habilidad === 'rotular') {
    // Misma regla que en `imagen`, y por el mismo motivo: sin texto no hay
    // rótulo que poner, solo la foto que ya estaba. El lienzo, en cambio, sí se
    // puede elegir por defecto —lo hace quien ejecuta, y lo dice—.
    argumento = extraerTitular(texto)
    if (!argumento) confianza = Math.min(confianza, 0.2)
  } else if (mejor.habilidad === 'saludo') {
    // Un saludo casi siempre es una sola palabra («hola», «hey»), así que la
    // fórmula genérica —que puntúa por número de palabras— lo dejaba justo
    // por debajo de `CONFIANZA_MINIMA` y GINO contestaba «no te he pillado» a
    // un simple hola. Es una intención clarísima aunque sea corta: se sube el
    // suelo aquí en vez de tocar la fórmula de todos los demás.
    confianza = Math.max(confianza, 1)
  }

  return { habilidad: mejor.habilidad, confianza, ventana, argumento, porque: `«${mejor.señal}»` }
}

// ---------------------------------------------------------------------------
// El menú, para poder enseñarlo
// ---------------------------------------------------------------------------

export interface FichaHabilidad {
  habilidad: Habilidad
  titulo: string
  ejemplo: string
}

/**
 * Lo que GINO sabe hacer, en el orden en que conviene enseñarlo.
 *
 * Existe para que la interfaz no tenga que repetir esta lista y, sobre todo,
 * para que cuando no entienda algo pueda decir lo que SÍ entiende. Un «no te he
 * entendido» a secas deja al usuario adivinando.
 */
export const MENU: FichaHabilidad[] = [
  { habilidad: 'resumen', titulo: 'Resumen', ejemplo: 'dame un resumen de hoy' },
  {
    habilidad: 'publicado',
    titulo: 'Publicaciones',
    ejemplo: 'qué se ha publicado en la última hora',
  },
  { habilidad: 'que_toca', titulo: 'Qué toca', ejemplo: 'qué toca hoy' },
  {
    habilidad: 'investigacion',
    titulo: 'Investigación',
    ejemplo: 'qué has encontrado esta semana',
  },
  { habilidad: 'contenido', titulo: 'Contenido', ejemplo: 'qué ideas hay' },
  { habilidad: 'analitica', titulo: 'Analítica', ejemplo: 'cómo van las publicaciones' },
  { habilidad: 'aprendizajes', titulo: 'Aprendizajes', ejemplo: 'qué has aprendido' },
  { habilidad: 'pendiente', titulo: 'Pendiente', ejemplo: 'qué falta' },
  { habilidad: 'costes', titulo: 'Costes', ejemplo: 'cuánto se ha gastado este mes' },
  { habilidad: 'estado', titulo: 'Estado', ejemplo: 'va algo mal' },
  { habilidad: 'conexiones', titulo: 'Conexiones', ejemplo: '¿ya está conectada Google?' },
  { habilidad: 'biblioteca', titulo: 'Biblioteca', ejemplo: 'qué imágenes hay' },
  { habilidad: 'videos', titulo: 'Vídeos', ejemplo: 'dónde puedo ver el vídeo generado' },
  {
    habilidad: 'publicar_estado',
    titulo: 'Publicar solo',
    ejemplo: '¿qué falta para publicar en Instagram?',
  },
  {
    habilidad: 'imagen',
    titulo: 'Generar imagen',
    ejemplo: 'genera una imagen de un plato de pasta',
  },
  {
    habilidad: 'adaptar',
    titulo: 'Adaptar imagen',
    ejemplo: 'adapta la última imagen a historia',
  },
  {
    habilidad: 'rotular',
    titulo: 'Poner un titular',
    // Con comillas a propósito: es la forma de que el titular llegue tal cual,
    // y el ejemplo es lo primero que se copia.
    ejemplo: 'ponle un titular que diga «Abrimos los domingos»',
  },
  { habilidad: 'investigar', titulo: 'Investigar', ejemplo: 'investiga' },
  { habilidad: 'escribir', titulo: 'Escribir', ejemplo: 'dame ideas' },
  { habilidad: 'montar', titulo: 'Montar el vídeo', ejemplo: 'monta el vídeo del guion' },
  { habilidad: 'planificar', titulo: 'Planificar', ejemplo: 'haz el plan del mes' },
  { habilidad: 'pausar', titulo: 'Pausar', ejemplo: 'pausa el proyecto' },
  { habilidad: 'reanudar', titulo: 'Reanudar', ejemplo: 'reanuda' },
  {
    habilidad: 'encargarse',
    titulo: 'Encargarse de la semana',
    ejemplo: 'haz el contenido de la semana y publícalo en las redes',
  },
]
