import {
  CONTENT_WORKFLOW,
  AUDIO_WORKFLOW,
  TRENDS_WORKFLOW,
  IMAGE_WORKFLOW,
  MAINTENANCE_WORKFLOW,
  LEARNING_WORKFLOW,
  MEDIA_UNDERSTAND_WORKFLOW,
  PLAN_WORKFLOW,
  PUBLISH_WORKFLOW,
  RESEARCH_WORKFLOW,
  VIDEO_DIGEST_WORKFLOW,
} from '@contentos/agents'
import type { IconName } from './modules'

/**
 * Los agentes, tal y como existen de verdad.
 *
 * Un «agente» en ContentOS no es un proceso con nombre propio: es un workflow
 * que el motor sabe ejecutar. Esta tabla es la traducción entre lo que Alberto
 * ve —«el investigador», «el redactor»— y lo que hay debajo, y es donde se
 * nota si algo existe o no.
 *
 * Los que aún no están construidos aparecen igualmente, con lo que les falta.
 * Esconderlos daría la impresión de que el producto es más pequeño de lo que
 * pretende ser; enseñarlos como si funcionaran sería mentir. Se enseñan
 * apagados y con su motivo.
 */

export type Cadencia =
  /** Se puede programar para que corra solo cada X. */
  | 'programable'
  /** Solo tiene sentido cuando tú lo lanzas (subes un vídeo, mandas publicar). */
  | 'a-demanda'
  /** No construido todavía. */
  | 'pendiente'

export interface Agente {
  clave: string
  nombre: string
  hace: string
  icono: IconName
  cadencia: Cadencia
  /** Workflow del motor. Vacío si todavía no existe. */
  workflowKey: string
  /** Clave del horario en la tabla `schedules`. */
  scheduleKey?: string
  /** Intervalo sugerido si se enciende, en segundos. */
  sugerido?: number
  falta?: string
}

export const AGENTES: Agente[] = [
  {
    clave: 'investigador',
    nombre: 'Investigador',
    hace: 'Consulta las fuentes, destila lo que encuentra y detecta cifras que se contradicen.',
    icono: 'lupa',
    cadencia: 'programable',
    workflowKey: RESEARCH_WORKFLOW.key,
    scheduleKey: 'investigacion',
    sugerido: 900,
  },
  {
    clave: 'redactor',
    nombre: 'Redactor',
    hace: 'Propone ideas apoyadas en lo investigado, escribe el guion y los textos de cada plataforma. Con el Estratega encendido escribe dentro de su ciclo: este horario es solo para ideas fuera del plan.',
    icono: 'crear',
    cadencia: 'programable',
    workflowKey: CONTENT_WORKFLOW.key,
    scheduleKey: 'contenido',
    sugerido: 6 * 3600,
  },
  {
    clave: 'editor-video',
    nombre: 'Editor de vídeo',
    hace: 'Convierte lo investigado en un vídeo resumen, en todos los formatos.',
    icono: 'biblioteca',
    cadencia: 'programable',
    workflowKey: VIDEO_DIGEST_WORKFLOW.key,
    scheduleKey: 'video',
    sugerido: 24 * 3600,
  },
  {
    clave: 'comprension',
    nombre: 'Comprensión de vídeo',
    hace: 'Transcribe tu vídeo, entiende de qué habla, saca los momentos buenos y contrasta lo que dices.',
    icono: 'cerebro',
    cadencia: 'a-demanda',
    workflowKey: MEDIA_UNDERSTAND_WORKFLOW.key,
  },
  {
    clave: 'publicador',
    nombre: 'Publicador',
    hace: 'Prepara el envío, verifica la cuenta y publica. Nunca dos veces. Con el Estratega encendido lo lanza él solo en cuanto la pieza del día está montada: se para en tu visto bueno, no antes.',
    icono: 'enviar',
    // Sigue siendo «a demanda» y no «programable»: no tiene horario ni debería
    // tenerlo. Lo que cambió es quién lo pide —el ciclo del plan, una vez por
    // pieza terminada—, no que corra cada X por si acaso.
    cadencia: 'a-demanda',
    workflowKey: PUBLISH_WORKFLOW.key,
  },
  {
    clave: 'mantenimiento',
    nombre: 'Mantenimiento',
    hace: 'Da señal de vida, poda lo caducado y cierra los envíos que quedaron en el aire.',
    icono: 'ajustes',
    cadencia: 'programable',
    workflowKey: MAINTENANCE_WORKFLOW.key,
    scheduleKey: 'mantenimiento',
    sugerido: 900,
  },
  {
    clave: 'tendencias',
    nombre: 'Tendencias',
    hace: 'Mide vídeos populares de YouTube y su evolución diaria. Incorpora solo los títulos que coinciden con los temas configurados; no inventa tendencias de otras redes ni de sonidos.',
    icono: 'grafico',
    cadencia: 'programable',
    workflowKey: TRENDS_WORKFLOW.key,
    scheduleKey: 'tendencias',
    sugerido: 24 * 3600,
  },
  {
    clave: 'estrategia',
    nombre: 'Estrategia',
    hace: 'Traza el plan de los próximos treinta días con su objetivo, adelanta el hueco que toca, escribe su pieza, la monta y la deja esperando tu visto bueno. Cada hueco lleva escrito por qué está ahí.',
    icono: 'calendario',
    cadencia: 'programable',
    workflowKey: PLAN_WORKFLOW.key,
    scheduleKey: 'plan',
    // Dos veces al día: trece huecos en treinta días significa que la mayoría de
    // las vueltas no tienen nada que hacer, y las que no tienen nada no gastan.
    sugerido: 12 * 3600,
  },
  {
    clave: 'imagen',
    nombre: 'Imagen',
    hace: 'Genera imágenes con el estilo visual de la marca y las deja en la biblioteca. Se le pide desde la biblioteca o en una frase.',
    icono: 'biblioteca',
    // A demanda y no programable a propósito: una imagen se genera para algo.
    // Un horario que dibuje cada seis horas «por si acaso» se come la bolsa
    // diaria de Cloudflare —compartida con la transcripción— para llenar la
    // biblioteca de imágenes que nadie pidió.
    cadencia: 'a-demanda',
    workflowKey: IMAGE_WORKFLOW.key,
  },
  {
    clave: 'audio',
    nombre: 'Audio',
    hace: 'Limpia y nivela una copia de voz con FFmpeg, conservando el original. La música se incorpora en el montaje de vídeo.',
    icono: 'actividad',
    cadencia: 'a-demanda',
    workflowKey: AUDIO_WORKFLOW.key,
  },
  {
    clave: 'analista',
    nombre: 'Analista',
    hace: 'Recoge cómo va lo publicado y busca patrones: qué gancho, qué tema y qué hora funcionan mejor. Si la muestra no da, se calla.',
    icono: 'grafico',
    cadencia: 'programable',
    workflowKey: LEARNING_WORKFLOW.key,
    scheduleKey: 'aprendizaje',
    // Diario y no más: una pieza tarda días en enseñar de qué es capaz, así que
    // preguntar cada hora gastaría cuota para ver el mismo número.
    sugerido: 24 * 3600,
  },
]

export const OPCIONES_INTERVALO: { valor: number; texto: string }[] = [
  { valor: 0, texto: 'Apagado' },
  { valor: 300, texto: 'Cada 5 minutos' },
  { valor: 600, texto: 'Cada 10 minutos' },
  { valor: 900, texto: 'Cada 15 minutos' },
  { valor: 1800, texto: 'Cada 30 minutos' },
  { valor: 3600, texto: 'Cada hora' },
  { valor: 10800, texto: 'Cada 3 horas' },
  { valor: 21600, texto: 'Cada 6 horas' },
  { valor: 43200, texto: 'Dos veces al día' },
  { valor: 86400, texto: 'Una vez al día' },
]
