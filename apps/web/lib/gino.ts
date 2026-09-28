import 'server-only'
import {
  entender,
  esAccion,
  MENU,
  nombreDeLienzo,
  suficiente,
  type Habilidad,
  type Intencion,
  type Ventana,
} from '@contentos/agents'
import { AVISO_HORA, euros, hace, horaDelHueco } from './formato'
import { hrefProyecto } from './modules'
import { leerConfig } from './config'
import {
  absenceDigest,
  analiticaProyecto,
  aprendizajesProyecto,
  aprobacionesPendientes,
  bibliotecaProyecto,
  canalesProyecto,
  conexionesProyecto,
  contenidoProyecto,
  gastoProyecto,
  planProyecto,
  projectRuns,
  publicacionesProyecto,
  pulsoProyecto,
  systemStatus,
  videosDelProyecto,
  type ProjectSummary,
} from './queries'

/**
 * GINO · responder.
 *
 * La regla de esta capa es una sola y no se negocia: **GINO no sabe nada que no
 * haya leído de la base**. Cada número de cada respuesta sale de una consulta de
 * `queries.ts`, y cuando una consulta no puede contestar, GINO dice que no lo
 * sabe en vez de rellenar el hueco. Un asistente que se inventa «se publicaron
 * tres cosas» es peor que no tener asistente: parece una respuesta.
 *
 * De ahí salen dos detalles que parecen quisquillosos y no lo son:
 *
 * - Donde la consulta trae una lista recortada (las últimas 60 publicaciones,
 *   por ejemplo), el total se pide aparte a `pulsoProyecto`. Contar las filas de
 *   una lista con límite y llamarlo «total» es la forma más fácil de mentir sin
 *   darse cuenta.
 * - Las respuestas se guardan **ya redactadas**. Son una foto del momento en que
 *   se preguntó; volver a calcularlas al abrir la pantalla daría otro número
 *   bajo la misma pregunta.
 */

export interface Respuesta {
  intencion: Intencion
  /** Una frase. Lo primero, y muchas veces lo único, que hay que leer. */
  titular: string
  /** El detalle, en líneas cortas. Puede ir vacío. */
  lineas: string[]
  /** Dónde verlo entero. */
  enlace: { href: string; texto: string } | null
}

/** Lo que se guarda de cada turno en `events`, para que la conversación persista. */
export interface TurnoGino {
  pregunta: string
  titular: string
  lineas: string[]
  habilidad: Habilidad
  confianza: number
  ventana: string
  enlace: { href: string; texto: string } | null
}

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

/** Si una fecha cae dentro de la ventana de la pregunta. */
function dentro(iso: string | null | undefined, ventana: Ventana): boolean {
  if (ventana.horas === null) return true
  if (!iso) return false
  const t = new Date(iso).getTime()
  return Number.isFinite(t) && t >= Date.now() - ventana.horas * 3600_000
}

/** `n` cosa / `n` cosas, sin el «(s)» que delata a un programa. */
function plural(n: number, singular: string, plural_: string): string {
  return `${n} ${n === 1 ? singular : plural_}`
}

/**
 * Hoy, en el calendario de quien mira.
 *
 * No vale `toISOString()`: devuelve el día en UTC, así que a partir de las once
 * de la noche en España diría que el hueco de mañana es el de hoy.
 */
function hoyLocal(): string {
  const d = new Date()
  const mes = String(d.getMonth() + 1).padStart(2, '0')
  const dia = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${mes}-${dia}`
}

/**
 * Los tipos de evento, dichos en español.
 *
 * Solo están los que el sistema emite de verdad —se sacaron buscándolos en el
 * código, no de memoria—, y lo que no esté sale con su nombre técnico tal cual.
 * Inventar una traducción para un tipo que no existe, o traducir mal uno nuevo,
 * sería peor que mostrar `plan.slot_failed`: al menos eso se puede buscar.
 */
const NOMBRES: Record<string, string> = {
  'analytics.collected': 'métricas recogidas',
  'channel.connected': 'canal conectado',
  'content.ideas_rejected': 'ideas descartadas',
  'content.script_blocked': 'guion bloqueado',
  'gino.turno': 'algo que me preguntaste',
  'learning.found': 'aprendizajes',
  'link.analyzed': 'enlaces analizados',
  'media.duplicate': 'archivos repetidos',
  'media.factcheck_failed': 'verificación fallida',
  'media.image_generated': 'imágenes generadas',
  'media.ingested': 'archivos incorporados',
  'media.transcribed': 'transcripciones',
  'media.understood': 'archivos analizados',
  'oauth.disconnected': 'cuenta desconectada',
  'plan.adapted': 'plan adaptado',
  'plan.drafted': 'plan trazado',
  'plan.sin_respaldo': 'plan sin respaldo',
  'plan.slot_failed': 'huecos fallidos',
  'plan.slot_sin_respaldo': 'huecos sin respaldo',
  'project.autopilot': 'modo encárgate',
  'project.config_changed': 'ficha cambiada',
  'project.created': 'proyecto creado',
  'project.paused': 'proyecto pausado',
  'project.resumed': 'proyecto reanudado',
  'publish.account_mismatch': 'cuenta que no cuadra',
  'publish.needs_review': 'pide permiso para publicar',
  'publish.published': 'publicaciones',
  'research.claims': 'afirmaciones extraídas',
  'research.contradiction': 'contradicciones',
  'research.enriched': 'hallazgos ampliados',
  'research.fetched': 'fuentes consultadas',
  'research.found': 'hallazgos nuevos',
  'source.added': 'fuentes añadidas',
  'source.deleted': 'fuentes quitadas',
  'step.failed': 'pasos fallidos',
  'step.retry': 'reintentos',
  'video.planned': 'vídeos planificados',
  'video.render_failed': 'vídeos que no salieron',
  'video.rendered': 'vídeos montados',
}

function nombreDe(kind: string): string {
  return NOMBRES[kind] ?? kind
}

const PLATAFORMAS: Record<string, string> = {
  'dry-run': 'canal de ensayo',
  instagram: 'Instagram',
  tiktok: 'TikTok',
  youtube: 'YouTube',
  facebook: 'Facebook',
  x: 'X',
  linkedin: 'LinkedIn',
}

function plataformaDe(p: string): string {
  return PLATAFORMAS[p] ?? p
}

/** «12s», «1:05»: lo mismo que enseña la Biblioteca, para no decir dos cosas distintas del mismo vídeo. */
function duracionDe(ms: number | null): string {
  if (!ms) return ''
  const s = Math.round(ms / 1000)
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

// ---------------------------------------------------------------------------
// A dónde lleva cada respuesta
// ---------------------------------------------------------------------------

/**
 * Los destinos, en una tabla y no escritos a mano en cada rama.
 *
 * Están juntos porque me costó dos errores: GINO enlazaba a `/plan` y a
 * `/aprendizajes`, y las pantallas se llaman `calendario` y `aprendizaje`. Un
 * enlace roto dentro de una respuesta correcta es de los fallos más feos que hay
 * —la respuesta convence, y el clic no lleva a ningún sitio—, así que el destino
 * se declara aquí y `gino.test.ts` comprueba contra el disco que cada uno tiene
 * su página.
 */
export const DESTINOS = {
  proyecto: { sub: '', texto: 'Ver el proyecto' },
  publicaciones: { sub: 'publicaciones', texto: 'Ver publicaciones' },
  calendario: { sub: 'calendario', texto: 'Ver el calendario' },
  investigacion: { sub: 'investigacion', texto: 'Ver la investigación' },
  contenido: { sub: 'contenido', texto: 'Ver el contenido' },
  analitica: { sub: 'analitica', texto: 'Ver la analítica' },
  aprendizaje: { sub: 'aprendizaje', texto: 'Ver los aprendizajes' },
  biblioteca: { sub: 'biblioteca', texto: 'Ver la biblioteca' },
  conexiones: { sub: 'conexiones', texto: 'Ver las conexiones' },
} as const

export type Destino = keyof typeof DESTINOS

function aPantalla(slug: string, destino: Destino): { href: string; texto: string } {
  const d = DESTINOS[destino]
  return { href: hrefProyecto(slug, d.sub), texto: d.texto }
}

/**
 * El enlace a los vídeos, dentro de la Biblioteca.
 *
 * No es un `Destino` de la tabla de arriba a propósito: esa tabla la comprueba
 * `gino.test.ts` contra el disco y contra el catálogo de la barra lateral —una
 * fila por CADA pantalla—, y los vídeos no tienen pantalla propia, viven en el
 * ancla `#videos` de `/biblioteca` (Tarea B). Añadir aquí una fila con un `#`
 * dentro habría roto esa prueba sin que el enlace fuera falso.
 */
function irVideos(slug: string): { href: string; texto: string } {
  return { href: `${hrefProyecto(slug, 'biblioteca')}#videos`, texto: 'Ver los vídeos' }
}

/** Los ajustes del sistema no son de un proyecto, así que no salen de la tabla. */
export const AJUSTES = { href: '/ajustes', texto: 'Ver los ajustes' }

// ---------------------------------------------------------------------------
// Cuando no entiende
// ---------------------------------------------------------------------------

/**
 * Lo que dice GINO cuando no se aclara.
 *
 * Enseña lo que SÍ entiende, con ejemplos copiables. Un «no te he entendido» a
 * secas deja a la otra persona adivinando, y adivinar el vocabulario de un
 * programa es exactamente el trabajo que este programa venía a quitar.
 */
export function noEntiendo(intencion: Intencion, texto: string): Respuesta {
  const faltaObjeto = intencion.habilidad === 'imagen' && intencion.argumento === null
  if (faltaObjeto) {
    return {
      intencion,
      titular: 'Te genero la imagen, pero dime de qué.',
      lineas: [
        'Por ejemplo: «genera una imagen de un plato de pasta recién servido».',
        'Le añado yo el estilo visual de la marca, eso no hace falta que lo escribas.',
      ],
      enlace: null,
    }
  }

  // El rótulo falla por lo mismo que la imagen —falta el objeto— pero se pide de
  // otra manera: aquí el texto es literal, así que hay que enseñar las comillas.
  if (intencion.habilidad === 'rotular' && intencion.argumento === null) {
    return {
      intencion,
      titular: 'Te la compongo, pero dime qué tiene que poner.',
      lineas: [
        'Entre comillas y lo copio tal cual: «ponle un titular que diga «Abrimos los domingos»».',
        'Si añades «en cuadrado» o «en historia», la dejo en ese formato; si no, va a Historia · 9:16.',
      ],
      enlace: null,
    }
  }

  const ejemplos = MENU.slice(0, 6).map((f) => `«${f.ejemplo}»`)
  return {
    intencion,
    titular:
      intencion.confianza === 0
        ? 'No te he pillado.'
        : 'No me queda claro si me preguntas o me lo pides.',
    lineas: [
      texto.trim().length > 0 ? `Lo que leí: «${texto.trim()}».` : 'No escribiste nada.',
      `Prueba así: ${ejemplos.join(', ')}.`,
      'Y si quieres que haga algo, empieza por el verbo: «genera», «investiga», «pausa».',
    ],
    enlace: null,
  }
}

/** «Historia · 9:16 y Cuadrado · 1:1», o vacío si no se pidió ninguno. */
function lienzosDe(argumento: string | null): string {
  const lista = (argumento ?? '').split(',').filter(Boolean).map(nombreDeLienzo)
  if (lista.length <= 1) return lista.join('')
  return `${lista.slice(0, -1).join(', ')} y ${lista[lista.length - 1]}`
}

/** Lo que GINO va a hacer, dicho antes de hacerlo. */
export function describirAccion(intencion: Intencion): string {
  switch (intencion.habilidad) {
    case 'imagen':
      return `Generando una imagen: «${intencion.argumento ?? ''}».`
    case 'adaptar': {
      const lienzos = lienzosDe(intencion.argumento)
      // Sin lienzo pedido no se nombra ninguno aquí: el que se acabe usando lo
      // dice `ejecutarGino`, que es quien lo elige. Adelantarlo desde dos sitios
      // es la forma de que un día digan cosas distintas.
      return lienzos
        ? `Adaptando la última imagen a ${lienzos}.`
        : 'Adaptando la última imagen de la biblioteca.'
    }
    case 'rotular':
      // El titular se repite entero y entre comillas por la misma razón que el
      // prompt de la imagen: es texto literal que va a acabar pintado, y verlo
      // antes es la única oportunidad de corregir una errata sin rehacerlo.
      return `Componiendo el titular «${intencion.argumento ?? ''}» encima de la imagen.`
    case 'investigar':
      return 'Saliendo a mirar las fuentes.'
    case 'escribir':
      return 'Poniéndome a proponer ideas y escribir.'
    case 'montar':
      // Se dice que NO escribe nada: es la diferencia con «escribe un guion», y
      // es la que le importa a quien mira la cuota. Montar no llama a ningún
      // modelo.
      return 'Montando el vídeo del último guion. No escribo nada nuevo, así que no gasta cuota.'
    case 'planificar':
      return 'Trazando el plan y adelantando el hueco que toca.'
    case 'pausar':
      return 'Proyecto en pausa. Lo que estuviera a medias se queda esperando.'
    case 'reanudar':
      return 'Proyecto en marcha otra vez.'
    case 'encargarse':
      return 'Me encargo de la semana.'
    default:
      return 'Hecho.'
  }
}

// ---------------------------------------------------------------------------
// Responder
// ---------------------------------------------------------------------------

/**
 * La respuesta a una pregunta de lectura.
 *
 * Cada rama hace sus propias consultas en vez de cargar un paquete común: una
 * pregunta por las publicaciones no tiene por qué pagar el recuento de la
 * analítica. Son seis u ocho consultas distintas repartidas, no una gorda.
 */
export async function responderLectura(
  proyecto: ProjectSummary,
  intencion: Intencion,
): Promise<Respuesta> {
  const ir = (destino: Destino) => aPantalla(proyecto.slug, destino)
  const { ventana } = intencion
  const horas = ventana.horas
  const con = (
    titular: string,
    lineas: string[],
    enlace: Respuesta['enlace'] = null,
  ): Respuesta => ({
    intencion,
    titular,
    lineas,
    enlace,
  })

  switch (intencion.habilidad) {
    case 'resumen': {
      // `absenceDigest` cuenta en SQL sobre `events`, así que el total es el
      // total aunque sean miles. Para «en total» se pide un año, que es más de
      // lo que este proyecto lleva vivo.
      const digest = await absenceDigest(proyecto.id, horas ?? 24 * 365)
      const pulso = await pulsoProyecto(proyecto.id)
      if (digest.total === 0) {
        return con(`Nada nuevo ${ventana.etiqueta}.`, [
          `Lo que hay guardado: ${plural(pulso.ideas, 'idea', 'ideas')}, ${plural(pulso.guiones, 'guion', 'guiones')}, ${plural(pulso.publicaciones, 'publicación', 'publicaciones')} y ${plural(pulso.activos, 'archivo', 'archivos')}.`,
          pulso.fuentesActivas === 0
            ? 'No hay ninguna fuente activa, así que no tengo de dónde sacar nada nuevo.'
            : `${plural(pulso.fuentesActivas, 'fuente activa', 'fuentes activas')} vigilando.`,
        ])
      }
      const top = digest.byKind.slice(0, 5).map((k) => `${k.n} ${nombreDe(k.kind)}`)
      return con(
        `${plural(digest.total, 'movimiento', 'movimientos')} ${ventana.etiqueta}.`,
        [
          top.join(' · '),
          digest.errors > 0
            ? `${plural(digest.errors, 'error', 'errores')} en el registro. Eso sí conviene mirarlo.`
            : 'Ningún error.',
          `Ahora mismo tienes ${plural(pulso.ideas, 'idea', 'ideas')}, ${plural(pulso.guiones, 'guion', 'guiones')} y ${plural(pulso.publicaciones, 'publicación', 'publicaciones')}.`,
        ],
        ir('proyecto'),
      )
    }

    case 'publicado': {
      const { publicaciones, canales } = await publicacionesProyecto(proyecto.id)
      const publicadas = publicaciones.filter(
        (p) => p.state === 'published' && dentro(p.published_at ?? p.created_at, ventana),
      )
      if (publicadas.length === 0) {
        // Los estados son los de la tabla, no los que sonarían bien: no existe
        // «scheduled». Una pieza lista para salir está en `planned` o `approved`,
        // y una que espera a Alberto en `needs_review` o `awaiting_approval`.
        const programadas = publicaciones.filter(
          (p) => p.state === 'planned' || p.state === 'approved',
        )
        const esperando = publicaciones.filter(
          (p) => p.state === 'needs_review' || p.state === 'awaiting_approval',
        )
        return con(
          `No se ha publicado nada ${ventana.etiqueta}.`,
          [
            canales === 0
              ? 'Tampoco hay ningún canal conectado todavía, así que no había dónde publicar.'
              : `${plural(canales, 'canal conectado', 'canales conectados')}.`,
            programadas.length > 0
              ? `${plural(programadas.length, 'pieza', 'piezas')} programadas.`
              : '',
            esperando.length > 0
              ? `${plural(esperando.length, 'pieza', 'piezas')} esperando tu permiso para salir.`
              : '',
          ].filter(Boolean),
          ir('publicaciones'),
        )
      }

      // Por cuenta, que es la mitad de la pregunta que hace Alberto.
      const porCuenta = new Map<string, number>()
      for (const p of publicadas) porCuenta.set(p.platform, (porCuenta.get(p.platform) ?? 0) + 1)
      const cuentas = [...porCuenta.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([plataforma, n]) => `${plataformaDe(plataforma)}: ${n}`)

      return con(
        `${plural(publicadas.length, 'publicación', 'publicaciones')} ${ventana.etiqueta}.`,
        [
          cuentas.join(' · '),
          ...publicadas
            .slice(0, 5)
            .map(
              (p) =>
                `${plataformaDe(p.platform)} · ${p.title} · ${hace(p.published_at ?? p.created_at)}`,
            ),
          publicadas.length > 5 ? `Y ${publicadas.length - 5} más.` : '',
        ].filter(Boolean),
        ir('publicaciones'),
      )
    }

    case 'que_toca': {
      const { plan, huecos } = await planProyecto(proyecto.id)
      if (!plan) {
        return con('Todavía no hay plan.', [
          'Dime «haz el plan del mes» y lo trazo con lo que haya investigado.',
        ])
      }
      const hoy = hoyLocal()
      const deHoy = huecos.filter((hu) => hu.slot_on === hoy)
      const porVenir = huecos.filter((hu) => hu.slot_on > hoy)
      const hechos = huecos.filter((hu) => hu.publication_id !== null).length

      const lineas = deHoy.map(
        (hu) =>
          `${horaDelHueco(hu.hour)} · ${plataformaDe(hu.platform)} · ${hu.theme}${hu.publication_id ? ' · ya está' : ''}`,
      )
      const siguiente = porVenir[0]
      if (siguiente) {
        lineas.push(
          `Lo siguiente: ${siguiente.slot_on} · ${plataformaDe(siguiente.platform)} · ${siguiente.theme}.`,
        )
      }
      lineas.push(`Del plan entero llevas ${hechos} de ${huecos.length} huecos con pieza.`)
      // Solo cuando hay hora que aclarar. Repetir la advertencia en un día sin
      // horas sería ruido, y una advertencia que sale siempre se deja de leer.
      if (deHoy.some((hu) => hu.hour !== null)) lineas.push(AVISO_HORA)

      return con(
        deHoy.length === 0
          ? 'Hoy no toca nada.'
          : `Hoy toca ${plural(deHoy.length, 'pieza', 'piezas')}.`,
        lineas,
        ir('calendario'),
      )
    }

    case 'investigacion': {
      const digest = await absenceDigest(proyecto.id, horas ?? 24 * 365)
      const pulso = await pulsoProyecto(proyecto.id)
      const nuevos = digest.byKind.find((k) => k.kind === 'research.found')?.n ?? 0
      const fuentes = digest.byKind.find((k) => k.kind === 'research.fetched')?.n ?? 0
      return con(
        nuevos === 0
          ? `Ningún hallazgo nuevo ${ventana.etiqueta}.`
          : `${plural(nuevos, 'hallazgo', 'hallazgos')} ${ventana.etiqueta}.`,
        [
          `${plural(fuentes, 'consulta', 'consultas')} a las fuentes en ese rato.`,
          pulso.fuentesActivas === 0
            ? 'No hay fuentes activas: sin eso no puedo encontrar nada. Añádelas en el proyecto.'
            : `${pulso.fuentesActivas} de ${pulso.fuentes} fuentes están activas.`,
          pulso.contradicciones > 0
            ? `${plural(pulso.contradicciones, 'contradicción', 'contradicciones')} sin resolver entre fuentes.`
            : '',
        ].filter(Boolean),
        ir('investigacion'),
      )
    }

    case 'contenido': {
      const { ideas, guiones, copias } = await contenidoProyecto(proyecto.id)
      const ideasV = ideas.filter((i) => dentro(i.created_at, ventana))
      const guionesV = guiones.filter((g) => dentro(g.created_at, ventana))
      const copiasV = copias.filter((c) => dentro(c.created_at, ventana))
      if (ideasV.length + guionesV.length + copiasV.length === 0) {
        return con(`No se escribió nada ${ventana.etiqueta}.`, [
          `Guardado de antes: ${plural(ideas.length, 'idea', 'ideas')} y ${plural(guiones.length, 'guion', 'guiones')}.`,
          'Dime «dame ideas» y me pongo.',
        ])
      }
      return con(
        `${plural(ideasV.length, 'idea', 'ideas')}, ${plural(guionesV.length, 'guion', 'guiones')} y ${plural(copiasV.length, 'texto', 'textos')} ${ventana.etiqueta}.`,
        [
          ...ideasV.slice(0, 4).map((i) => `Idea · ${i.title} · ${i.status}`),
          ...guionesV.slice(0, 3).map((g) => `Guion · ${g.hook} · ${g.citations} citas`),
        ],
        ir('contenido'),
      )
    }

    case 'analitica': {
      const a = await analiticaProyecto(proyecto.id)
      if (a.publicadas === 0) {
        return con('Todavía no hay nada publicado que medir.', [
          'En cuanto salga la primera pieza empiezo a recoger números.',
        ])
      }
      if (a.medidas === 0) {
        return con(
          `${plural(a.publicadas, 'pieza publicada', 'piezas publicadas')}, ninguna medida.`,
          [
            'Las métricas las da la plataforma, y para eso hace falta la cuenta conectada con permiso de lectura.',
            'Mientras no lo esté, no me invento los números.',
          ],
          ir('analitica'),
        )
      }
      const mejor = [...a.filas].sort((x, y) => (y.views ?? 0) - (x.views ?? 0))[0]
      return con(
        `${a.medidas} de ${a.publicadas} piezas medidas: ${a.totales.views} visualizaciones.`,
        [
          `${a.totales.reach} de alcance y ${a.totales.interacciones} interacciones en total.`,
          mejor
            ? `La que mejor va: «${mejor.title}» en ${plataformaDe(mejor.platform)}, ${mejor.views ?? 0} visualizaciones.`
            : '',
        ].filter(Boolean),
        ir('analitica'),
      )
    }

    case 'aprendizajes': {
      const lista = await aprendizajesProyecto(proyecto.id)
      if (lista.length === 0) {
        return con('Todavía no he aprendido nada con fundamento.', [
          'Para afirmar algo necesito publicaciones medidas suficientes; con dos o tres datos sería adivinar.',
        ])
      }
      const aplicados = lista.filter((l) => l.applied).length
      return con(
        `${plural(lista.length, 'aprendizaje', 'aprendizajes')}, ${aplicados} ya metidos en el plan.`,
        lista.slice(0, 4).map((l) => `${l.statement} (${l.sample_size} casos, ${l.confidence})`),
        ir('aprendizaje'),
      )
    }

    case 'pendiente': {
      const todas = await aprobacionesPendientes()
      const mias = todas.filter((a) => a.slug === proyecto.slug)
      const runs = await projectRuns(proyecto.id, 20)
      const fallidos = runs.filter((r) => r.status === 'failed')
      const esperando = runs.filter((r) => r.status === 'awaiting_approval')
      if (mias.length === 0 && fallidos.length === 0 && esperando.length === 0) {
        return con('No hay nada esperándote.', [
          `${plural(runs.filter((r) => r.status === 'running' || r.status === 'pending').length, 'trabajo', 'trabajos')} en marcha.`,
        ])
      }
      return con(
        mias.length > 0
          ? `${plural(mias.length, 'cosa', 'cosas')} esperando tu permiso.`
          : `${plural(fallidos.length, 'trabajo fallido', 'trabajos fallidos')}.`,
        [
          ...mias.map((a) => `Permiso · ${a.action} · ${a.reason ?? a.capability}`),
          ...fallidos.slice(0, 4).map((r) => `Falló · ${r.workflow_key} · ${hace(r.created_at)}`),
          esperando.length > 0 ? `${esperando.length} ejecuciones paradas a mitad.` : '',
        ].filter(Boolean),
        ir('proyecto'),
      )
    }

    case 'costes': {
      const g = await gastoProyecto(proyecto.id, horas)
      const dePago = g.llamadas - g.gratis
      if (g.llamadas === 0) {
        return con(`Ni una llamada ${ventana.etiqueta}.`, [
          `Este mes llevas ${euros(g.mesCents)}${g.limiteCents > 0 ? ` de ${euros(g.limiteCents)}` : ''}.`,
        ])
      }
      return con(
        g.totalCents === 0
          ? `${plural(g.llamadas, 'llamada', 'llamadas')} ${ventana.etiqueta} y cero euros.`
          : `${euros(g.totalCents)} ${ventana.etiqueta}, en ${plural(g.llamadas, 'llamada', 'llamadas')}.`,
        [
          `${g.gratis} gratis, ${dePago} de pago.`,
          g.porCategoria
            .slice(0, 5)
            .map(
              (c) => `${c.category}: ${c.cents === 0 ? 'gratis' : euros(c.cents)} (${c.llamadas})`,
            )
            .join(' · '),
          `Este mes: ${euros(g.mesCents)}${g.limiteCents > 0 ? ` de ${euros(g.limiteCents)}` : ' (sin tope configurado)'}.`,
        ],
        // Sin enlace porque no hay pantalla de costes: esta respuesta es, hoy, el
        // único sitio del producto donde el gasto se puede ver.
        null,
      )
    }

    case 'conexiones': {
      // «¿Ya está conectada Google?» caía en el resumen de 24 h (27/09/2026):
      // se contestaba otra cosa. Aquí se dice cuenta por cuenta si está, desde
      // cuándo, cuándo caduca, y si al preguntarle a la plataforma respondió.
      const { credenciales, fallo } = await conexionesProyecto(proyecto.id)
      const canales = await canalesProyecto(proyecto.id)
      const falloTexto = fallo?.texto ?? ''
      const NOMBRES: Record<string, string> = {
        google: 'Google (YouTube y Drive)',
        meta: 'Meta (Instagram y Facebook)',
      }
      const lineas: string[] = []
      const rotas: string[] = []
      for (const c of credenciales) {
        const nombre = NOMBRES[c.provider] ?? c.provider
        let linea = `${nombre}: conectada ${hace(c.desde)}.`
        // Google renueva su acceso solo cada hora: su caducidad no es noticia.
        // La de Meta sí, porque no se renueva sola.
        if (c.provider !== 'google' && c.expires_at) {
          const dias = Math.round((new Date(c.expires_at).getTime() - Date.now()) / 86_400_000)
          linea +=
            dias >= 0
              ? ` El permiso caduca en ${plural(dias, 'día', 'días')}.`
              : ' El permiso ya caducó: hay que volver a conectarla.'
          if (dias < 0) rotas.push(nombre)
        }
        if (
          c.provider === 'google' &&
          /invalid_grant|expired or revoked|renovar el acceso a Google/i.test(falloTexto)
        ) {
          linea += ' Pero Google ha retirado el permiso: hay que volver a conectarla.'
          rotas.push(nombre)
        }
        if (c.provider === 'meta' && /API access blocked/i.test(falloTexto)) {
          linea +=
            ' Pero Meta tiene la API bloqueada para la app o la cuenta de Facebook: eso se desbloquea en Meta, no aquí.'
          rotas.push(nombre)
        }
        lineas.push(linea)
      }
      if (credenciales.length === 0) lineas.push('No hay ninguna cuenta conectada todavía.')
      const vivos = canales.filter((c) => c.status === 'connected' && c.platform !== 'dry-run')
      lineas.push(
        vivos.length > 0
          ? `Canales dados de alta: ${vivos.map((c) => `${c.platform}${c.handle ? ` ${c.handle}` : ''}`).join(', ')}.`
          : 'Ningún canal de publicación dado de alta todavía.',
      )
      const titular =
        credenciales.length === 0
          ? 'No hay cuentas conectadas.'
          : rotas.length === 0
            ? `Todo conectado: ${credenciales.map((c) => NOMBRES[c.provider]?.split(' ')[0] ?? c.provider).join(' y ')}.`
            : `Conectado, pero ${rotas.join(' y ')} no responde.`
      return con(titular, lineas, ir('conexiones'))
    }

    case 'estado': {
      const s = await systemStatus()
      const canales = await canalesProyecto(proyecto.id)
      const conectados = canales.filter((c) => c.status === 'connected').length
      const reales = canales.filter(
        (c) => c.status === 'connected' && c.platform !== 'dry-run',
      ).length
      const lineas = [
        s.secondsSinceTick === null
          ? 'El latido nunca ha sonado: el reloj no está activo todavía.'
          : `Último latido ${hace(s.lastTickAt)}.`,
        `Cola: ${s.queue.ready} por hacer, ${s.queue.running} en marcha, ${s.queue.dead} muertos.`,
        proyecto.errorsToday > 0
          ? `${plural(proyecto.errorsToday, 'error', 'errores')} en las últimas 24 horas.`
          : 'Ningún error en las últimas 24 horas.',
        `${plural(conectados, 'canal conectado', 'canales conectados')}.`,
        // Y si alguno es real, si puede soltar algo. «1 canal conectado» junto a
        // «todo en orden» es verdad y aun así deja creer que se está publicando;
        // quien decide eso es el pestillo, no la cuenta. El canal de ensayo no
        // cuenta: ese no envía por diseño y decirlo ahí sobraría.
        reales > 0 && process.env['PUBLISH_LIVE'] !== 'true'
          ? 'Ojo: el envío real está apagado, así que de momento no sale nada de verdad.'
          : '',
        s.usingLocalDb ? 'Estás sobre la base local, no la de producción.' : '',
      ].filter(Boolean)
      return con(
        s.healthy ? 'Todo en orden.' : 'Algo no va: hay trabajo vencido que nadie ha hecho.',
        lineas,
        AJUSTES,
      )
    }

    case 'biblioteca': {
      const activos = await bibliotecaProyecto(proyecto.id)
      const pulso = await pulsoProyecto(proyecto.id)
      const enVentana = activos.filter((a) => dentro(a.created_at, ventana))
      const imagenes = activos.filter((a) => a.kind === 'image')
      if (activos.length === 0) {
        // `bibliotecaProyecto` es la tabla de assets: no ve `video_renders`, así
        // que un proyecto puede tener el vídeo montado y esto seguir devolviendo
        // vacío. Decir «vacía» ahí sería mentir —hay algo que ver, solo que en
        // otro sitio— y es justo el fallo real del 27/09/2026 (~línea 693 antes
        // de esta Tarea C).
        const videos = await videosDelProyecto(proyecto.id, 1)
        if (videos.length > 0) {
          return con(
            'No hay imágenes ni audios, pero sí tienes vídeo.',
            ['Pregúntame «dónde puedo ver el vídeo generado» y te digo cuáles hay.'],
            irVideos(proyecto.slug),
          )
        }
        return con('La biblioteca está vacía.', ['Dime «genera una imagen de…» y la lleno yo.'])
      }
      return con(
        `${plural(pulso.activos, 'archivo', 'archivos')} en la biblioteca, ${imagenes.length} imágenes.`,
        [
          horas === null
            ? ''
            : `${plural(enVentana.length, 'archivo nuevo', 'archivos nuevos')} ${ventana.etiqueta}.`,
          ...activos.slice(0, 5).map((a) => {
            const medida = a.width && a.height ? ` · ${a.width}×${a.height}` : ''
            return `${a.kind} · ${a.filename ?? 'sin nombre'}${medida} · ${hace(a.created_at)}`
          }),
        ].filter(Boolean),
        ir('biblioteca'),
      )
    }

    case 'publicar_estado': {
      // «¿Ya puede publicar directamente en TikTok, Facebook, Instagram?»
      // (28/09/2026). Red por red, lo que de verdad decide si sale algo:
      // que exista publicador, que la app tenga sus claves, que la cuenta
      // esté conectada y como canal, y encima de todo el pestillo y el nivel.
      const { credenciales, fallo } = await conexionesProyecto(proyecto.id)
      const canales = await canalesProyecto(proyecto.id)
      const config = await leerConfig(proyecto.id)
      const enVivo = process.env['PUBLISH_LIVE'] === 'true'
      const nivel = config.autonomy['PUBLISH'] ?? 1
      const metaBloqueada = /API access blocked/i.test(fallo?.texto ?? '')
      const conectado = (p: string) => credenciales.some((c) => c.provider === p)
      const canal = (p: string) =>
        canales.find((c) => c.platform === p && c.status === 'connected') ?? null

      const REDES = [
        {
          red: 'YouTube',
          platform: 'youtube',
          proveedor: 'google',
          env: 'GOOGLE_CLIENT_ID',
          publicador: true,
        },
        {
          red: 'Instagram',
          platform: 'instagram',
          proveedor: 'meta',
          env: 'META_APP_ID',
          publicador: true,
        },
        {
          red: 'Facebook',
          platform: 'facebook',
          proveedor: 'meta',
          env: 'META_APP_ID',
          publicador: true,
        },
        {
          red: 'TikTok',
          platform: 'tiktok',
          proveedor: 'tiktok',
          env: 'TIKTOK_CLIENT_KEY',
          publicador: false,
        },
      ] as const

      const listas: string[] = []
      const lineas = REDES.map((r) => {
        const falta: string[] = []
        if (!r.publicador) falta.push('que ContentOS sepa publicar ahí (en camino)')
        if (!process.env[r.env]) falta.push('las claves de la app')
        if (!conectado(r.proveedor)) falta.push('conectar la cuenta')
        else if (r.proveedor === 'meta' && metaBloqueada)
          falta.push('que Meta desbloquee la API de la app')
        else if (!canal(r.platform)) falta.push('que aparezca la cuenta como canal')
        if (falta.length === 0) {
          listas.push(r.red)
          const c = canal(r.platform)
          return `${r.red}: lista${c?.handle ? ` (${c.handle})` : ''}.`
        }
        return `${r.red}: necesita ${falta.length > 1 ? `${falta.slice(0, -1).join(', ')} y ${falta.at(-1)}` : falta[0]}.`
      })

      lineas.push(
        enVivo
          ? 'Publicar de verdad está ACTIVADO.'
          : 'Publicar de verdad está APAGADO (PUBLISH_LIVE): todo lo que apruebes se simula.',
      )
      lineas.push(
        nivel >= 3
          ? 'Nivel de publicar 3: publica solo, sin preguntarte.'
          : nivel >= 1
            ? `Nivel de publicar ${nivel}: cada pieza espera tu aprobación.`
            : 'Nivel de publicar 0: no publica nada.',
      )

      const titular =
        listas.length === 0
          ? 'Todavía no puede publicar en ninguna red.'
          : !enVivo
            ? `Listo en ${listas.join(' y ')}, pero en modo ensayo: nada sale de verdad aún.`
            : nivel >= 3
              ? `Publica solo en ${listas.join(' y ')}.`
              : `Publica en ${listas.join(' y ')} cuando apruebas cada pieza.`
      return con(titular, lineas, ir('conexiones'))
    }

    case 'videos': {
      // Pregunta puntual, no el recuento de la biblioteca: «disponible» es la
      // misma condición que usa el publicador (`status = 'done' and object_key
      // is not null`, packages/db/src/objetos.ts), así que lo que se cuenta
      // aquí es exactamente lo que se puede reproducir o publicar.
      const videos = await videosDelProyecto(proyecto.id, 5)
      if (videos.length === 0) {
        return con(
          'Todavía no hay ningún vídeo generado.',
          [
            'El vídeo se monta en el carril pesado en cuanto un guion pasa el control de calidad.',
            'En cuanto acabe, aparece aquí y en la Biblioteca.',
          ],
          irVideos(proyecto.slug),
        )
      }
      return con(
        `${plural(videos.length, 'vídeo disponible', 'vídeos disponibles')}.`,
        videos.map((v) => {
          const dur = duracionDe(v.duration_ms)
          return `${nombreDeLienzo(v.aspect)}${dur ? ` · ${dur}` : ''} · ${v.hook ?? 'sin gancho'} · ${hace(v.created_at)}`
        }),
        irVideos(proyecto.slug),
      )
    }

    case 'saludo': {
      // Cuatro sugerencias copiables, no la lista entera: un saludo es la
      // primera frase de alguien que no sabe qué preguntar, y una lista de
      // veinte habilidades ahí encima intimida más que ayuda.
      const sugerencias = [
        `Prueba: «${MENU.find((m) => m.habilidad === 'resumen')?.ejemplo}».`,
        `O: «${MENU.find((m) => m.habilidad === 'publicar_estado')?.ejemplo}».`,
        `O: «${MENU.find((m) => m.habilidad === 'videos')?.ejemplo}».`,
        `Y si quieres que haga algo: «${MENU.find((m) => m.habilidad === 'imagen')?.ejemplo}».`,
      ]
      // Lo primero que hay que saber al llegar: si algo está parado esperándote.
      // Un saludo que no lo dice deja una pieza lista caducando en la bandeja.
      const esperando = (await aprobacionesPendientes()).filter((a) => a.projectId === proyecto.id)
      if (esperando.length > 0) {
        return con(
          `Hola. Tienes ${plural(esperando.length, 'cosa esperando', 'cosas esperando')} tu aprobación.`,
          [
            `${plural(
              esperando.reduce((n, a) => n + a.envios.length, 0),
              'publicación lista',
              'publicaciones listas',
            )} para salir en cuanto digas que sí.`,
            ...sugerencias.slice(0, 2),
          ],
          { href: '/aprobaciones', texto: 'Ver las aprobaciones' },
        )
      }
      return con('Hola. Dime qué necesitas y te lo cuento con lo que hay en la base.', sugerencias)
    }

    default:
      // Una acción no se contesta leyendo: la ejecuta `ginoAction`. Llegar aquí
      // sería un fallo de reparto, y vale más decirlo que responder algo raro.
      return con('Eso no es una pregunta, es un encargo.', [
        'Si lo ves en pantalla, es un fallo mío: debería haberlo ejecutado en vez de contestarlo.',
      ])
  }
}

/**
 * El punto de entrada de las lecturas: de la frase a la respuesta.
 *
 * No ejecuta nada nunca. Las acciones pasan por `ginoAction`, que es una acción
 * de servidor y puede escribir; esto lo llama también la pantalla al pintar, y
 * una función que se llama al pintar no puede tener efectos.
 */
export async function responder(proyecto: ProjectSummary, texto: string): Promise<Respuesta> {
  const intencion = entender(texto)
  if (!suficiente(intencion)) return noEntiendo(intencion, texto)
  if (esAccion(intencion.habilidad)) {
    return {
      intencion,
      titular: describirAccion(intencion),
      lineas: [],
      enlace: null,
    }
  }
  return responderLectura(proyecto, intencion)
}

/**
 * Lo que se guardó de un turno, para volver a pintarlo.
 *
 * Valida campo a campo en vez de castear: `events` es un registro append-only,
 * así que aquí llegan turnos escritos por versiones anteriores de GINO y llegarán
 * turnos escritos por esta cuando la siguiente cambie la forma. Un `as` confiado
 * convertiría un turno viejo en una pantalla rota; así, como mucho, se queda sin
 * el campo que falta.
 *
 * La habilidad se devuelve como texto suelto y no como `Habilidad` a propósito:
 * en la base puede haber una que ya no exista en el catálogo, y fingir que el
 * tipo se cumple sería mentir al compilador sobre datos que no controla.
 */
export interface TurnoLeido {
  titular: string
  lineas: string[]
  habilidad: string
  confianza: number
  enlace: { href: string; texto: string } | null
}

export function leerTurno(data: Record<string, unknown>): TurnoLeido | null {
  const titular = data['titular']
  if (typeof titular !== 'string' || titular.length === 0) return null

  const brutas = data['lineas']
  const lineas = Array.isArray(brutas)
    ? brutas.filter((l): l is string => typeof l === 'string')
    : []

  const e = data['enlace']
  const enlace =
    e !== null && typeof e === 'object' && typeof (e as { href?: unknown }).href === 'string'
      ? {
          href: (e as { href: string }).href,
          texto: String((e as { texto?: unknown }).texto ?? 'Ver'),
        }
      : null

  return {
    titular,
    lineas,
    habilidad: typeof data['habilidad'] === 'string' ? data['habilidad'] : '',
    confianza: typeof data['confianza'] === 'number' ? data['confianza'] : 0,
    enlace,
  }
}

/** La respuesta, lista para guardarse como evento. */
export function aTurno(pregunta: string, r: Respuesta): TurnoGino {
  return {
    pregunta,
    titular: r.titular,
    lineas: r.lineas,
    habilidad: r.intencion.habilidad,
    confianza: r.intencion.confianza,
    ventana: r.intencion.ventana.etiqueta,
    enlace: r.enlace,
  }
}
