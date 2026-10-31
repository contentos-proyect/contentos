import { parseWorkflowSpec, type WorkflowSpec } from '@contentos/core'
import { HandlerRegistry, type StepHandler } from '@contentos/engine'
import { HISTORIAL_WORKFLOW, createSyncHistory } from './plan/historial'
import {
  createResearchEnrich,
  createResearchFetch,
  researchDistill,
  type ResearchDeps,
} from './research/handlers'
import { researchClaims } from './research/claims-handler'
import {
  createVideoPlanDigest,
  createVideoPlanFromScript,
  createVideoRender,
  type VideoDeps,
} from './video/handlers'
import {
  createMediaImage,
  createMediaAudio,
  createMediaImageCard,
  createMediaImageFormat,
  createMediaIngest,
  createMediaTranscribe,
  createMediaUnderstand,
  mediaFactcheck,
  type MediaDeps,
} from './media/handlers'
import { createDriveSync, type DriveDeps } from './drive/handlers'
import {
  createContentIdeas,
  createContentScript,
  createContentSocial,
  type ContentDeps,
} from './content/handlers'
import {
  createPublishReconcile,
  createPublishSend,
  publishPlan,
  type PublishDeps,
} from './publish/handlers'
import { createDescubrirCanales } from './publish/canales'
import { prepararManual, PUBLICACION_MANUAL_WORKFLOW } from './publish/manual'
import {
  createComentariosLeer,
  createComentariosProponer,
  createComentariosResponder,
  type ComentariosDeps,
} from './comentarios/handlers'
import { createPlanPieza } from './plan/pieza'
import { createRevisarAvisos } from './avisos/revisar'
import { createMaterialLibre } from './biblioteca/material'
import { createMediaEstilo } from './media/estilo'
import { createVigilarCompetencia } from './competencia/vigilar'
import { createTendencias } from './tendencias/recoger'
import {
  createEstudioGuion,
  createMuestraVoz,
  ESTUDIO_WORKFLOW,
  MUESTRA_VOZ_WORKFLOW,
} from './video/estudio'
import { createRevisionEstudio } from './video/revision'
import { createAnalyticsCollect, learningAnalyze, type LearningDeps } from './learning/handlers'
import {
  createPlanDraft,
  createPlanPropose,
  planAdapt,
  planAdvance,
  planBind,
  type PlanDeps,
} from './plan/handlers'

/**
 * Handlers integrados.
 *
 * El conjunto de acciones que el sistema puede ejecutar es enumerable y
 * auditable a propósito: un spec de workflow no puede invocar código
 * arbitrario por traer una cadena distinta.
 */

/** Comprueba que el sistema respira y deja constancia en el timeline. */
export const systemHeartbeat: StepHandler = async (ctx) => {
  const row = await ctx.db.run((sql) =>
    sql.one<{ runs: string; events: string; jobs: string }>(
      `select (select count(*) from runs)::text   as runs,
              (select count(*) from events)::text as events,
              (select count(*) from jobs where state = 'ready')::text as jobs`,
    ),
  )
  await ctx.emit({
    kind: 'system.heartbeat',
    severity: 'info',
    summary: `Latido: ${row.runs} ejecuciones, ${row.events} eventos, ${row.jobs} trabajos en cola`,
    data: { runs: Number(row.runs), events: Number(row.events), queued: Number(row.jobs) },
  })
  return { runs: Number(row.runs), events: Number(row.events), queued: Number(row.jobs) }
}

/**
 * Las podas, una por una.
 *
 * Cada parte va en su propia transacción. Hasta el 26/09/2026 iban todas en una:
 * el 16/09 la de `objects` falló en producción («relation objects does not
 * exist») y con ella se deshicieron las otras tres, vuelta tras vuelta, sin que
 * nada lo dijera más allá de la cola de fallidos.
 *
 * Todas borran por lotes (`limit 5000`): una base que lleva meses sin podarse
 * no puede comerse de golpe el tiempo de una función de Vercel.
 */
const PODAS: readonly { parte: string; sql: string }[] = [
  {
    parte: 'jobs',
    sql: `delete from jobs where id in (
             select id from jobs
              where state in ('done', 'dead') and finished_at < now() - interval '14 days'
              limit 5000)
           returning id`,
  },
  {
    // Lo que cuenta la historia del proyecto —su configuración, el piloto, las
    // conversaciones con GINO— no caduca: es la memoria con la que se explica
    // qué pasó y cuándo. El resto del registro sí: el detalle a los 30 días, lo
    // informativo a los 90, y avisos y errores a los 180.
    parte: 'eventos',
    sql: `delete from events where id in (
             select id from events
              where kind not like 'project.%' and kind not like 'gino.%'
                and (   (severity = 'debug' and at < now() - interval '30 days')
                     or (severity = 'info' and at < now() - interval '90 days')
                     or (severity in ('warn', 'error') and at < now() - interval '180 days'))
              limit 5000)
           returning id`,
  },
  {
    parte: 'conocimiento',
    sql: `delete from knowledge_items where id in (
             select id from knowledge_items
              where expires_at is not null and expires_at < now() - interval '7 days'
              limit 5000)
           returning id`,
  },
  {
    // Objetos huérfanos: bytes que ya no son de nadie.
    //
    // Es la única poda que libera ESPACIO de verdad, y en el plan gratuito de
    // Supabase el espacio es el primer techo que se toca (500 MB). Solo se van
    // los que ningún activo referencia —un activo borrado deja sus bytes
    // colgando— y solo pasada una semana, para que un fallo a mitad de un paso
    // no se lleve por delante lo que el reintento iba a reutilizar.
    parte: 'objetos',
    sql: `delete from objects where id in (
             select o.id from objects o
              where o.created_at < now() - interval '7 days' and o.external_key is null
                and not exists (select 1 from assets a where a.storage_key = o.key)
                and not exists (select 1 from video_renders r where r.object_key = o.key)
              limit 5000)
           returning id`,
  },
  {
    // Sin R2 cada vídeo pesa hasta 8 MB dentro de Postgres, y el plan gratuito
    // llena sus 500 MB en un par de meses. Se suelta el vídeo a los 30 días o,
    // antes, lo que pase de 200 MB, empezando por lo más viejo. Nunca el que
    // aún está en marcha, esperando permiso o por publicar. Quitar la referencia
    // deja el objeto huérfano y la poda de arriba libera sus bytes.
    parte: 'videos',
    sql: `update video_renders set object_key = null where id in (
             select id from (
               select r.id, r.finished_at,
                      sum(o.bytes) over (order by r.finished_at desc nulls first) as acumulado
                 from video_renders r
                 join objects o on o.key = r.object_key
                 join video_edls e on e.id = r.edl_id
                where r.status = 'done' and o.external_key is null
                  and not exists (
                    select 1 from publications p
                     where p.script_id = e.script_id
                       and p.state in ('planned','awaiting_approval','approved','publishing','needs_review'))
                  and not exists (
                    select 1 from runs x
                     where x.status in ('pending','running','awaiting_approval')
                       and x.trigger->'input'->>'scriptId' = e.script_id::text)
             ) c
             where c.finished_at < now() - interval '30 days' or c.acumulado > 209715200)
           returning id`,
  },
  {
    // La cola de fallidos no se reintenta sola (un ciclo programado vuelve a
    // correr en su siguiente vuelta), así que pasado un mes solo es ruido.
    parte: 'fallidos',
    sql: `delete from dead_letters where id in (
             select id from dead_letters where created_at < now() - interval '30 days' limit 5000)
           returning id`,
  },
  {
    // Lo que ya se avisó al móvil. Sirve para no repetir un aviso el mismo día;
    // a los tres meses no evita ninguna repetición.
    parte: 'avisos',
    sql: `delete from alert_log where id in (
             select id from alert_log where created_at < now() - interval '90 days' limit 5000)
           returning id`,
  },
]

/**
 * Poda datos caducados. Es de las pocas cosas que un sistema autónomo debe
 * hacer sin que nadie se lo pida: sin esto la base crece para siempre y el
 * conocimiento envejece sin que nadie se entere.
 *
 * Una parte que falla no se lleva a las demás: se apunta, se sigue, y al final
 * sale un aviso diciendo cuál fue. `runs` y `run_steps` no se podan todavía:
 * los referencian las tablas de contenido y crecen despacio (~20 al día).
 */
export const systemPrune: StepHandler = async (ctx) => {
  const borrados: Record<string, number> = {}
  const fallos: { parte: string; motivo: string }[] = []
  for (const { parte, sql: consulta } of PODAS) {
    try {
      const filas = await ctx.db.run((sql) => sql.query<{ id: string }>(consulta))
      borrados[parte] = filas.length
    } catch (err) {
      fallos.push({ parte, motivo: err instanceof Error ? err.message.slice(0, 200) : String(err) })
    }
  }
  const total = Object.values(borrados).reduce((a, b) => a + b, 0)
  if (total > 0) {
    await ctx.emit({
      kind: 'system.pruned',
      severity: 'info',
      summary: `Limpieza: ${total} filas antiguas retiradas`,
      data: borrados,
    })
  }
  if (fallos.length > 0) {
    await ctx.emit({
      kind: 'system.prune_failed',
      severity: 'warn',
      summary: `Limpieza incompleta: falló ${fallos.map((f) => f.parte).join(', ')}`,
      data: { fallos },
    })
  }
  return { ...borrados, fallos }
}

/**
 * Capacidades que se le dan al registro.
 *
 * Un objeto y no una lista de parámetros: son cuatro capas hoy y crecerán, y
 * `createRegistry(undefined, undefined, algo)` es la clase de llamada que
 * acaba pasando el argumento en la posición equivocada sin que nada avise.
 */
export interface RegistryDeps {
  research?: ResearchDeps
  video?: VideoDeps
  media?: MediaDeps
  drive?: DriveDeps
  content?: ContentDeps
  publish?: PublishDeps
  learning?: LearningDeps
  plan?: PlanDeps
  comentarios?: ComentariosDeps
}

export function createRegistry({
  research,
  video,
  media,
  drive,
  content,
  publish,
  learning,
  plan,
  comentarios,
}: RegistryDeps = {}): HandlerRegistry {
  const registry = new HandlerRegistry()
    .register('studio.script', {
      handler: createEstudioGuion(content),
      description: 'Prepara el guion del encargo con controles de contenido',
    })
    .register('studio.verify', {
      handler: createRevisionEstudio(),
      description: 'Decodifica el archivo final y comprueba vídeo, audio, formato y duración',
    })
    .register('studio.voice', {
      handler: createMuestraVoz(
        media
          ? {
              voz: media.stack.speech,
              quota: media.quota,
              allowPaid: false,
              allowPaidVoz: media.stack.allowPaidVoice ?? false,
            }
          : {},
      ),
      description: 'Muestra breve de la voz elegida',
    })
    .register('system.heartbeat', {
      handler: systemHeartbeat,
      description: 'Registra que el sistema sigue trabajando',
    })
    .register('system.prune', {
      handler: systemPrune,
      description: 'Poda trabajos, eventos y conocimiento caducado',
    })
    .register('alerts.check', {
      handler: createRevisarAvisos(),
      description: 'Avisa al móvil de lo que se ha roto o está a punto de caducar',
    })
    // Siempre registrado, como los comentarios: va delante del montaje, y sin
    // bancos o sin modelos contesta «no hay material» en vez de faltar.
    .register('library.stock', {
      handler: createMaterialLibre({
        ...(media
          ? {
              bancos: media.stack.bancos,
              multimodal: media.stack.multimodal,
              quota: media.quota,
              allowPaid: media.stack.allowPaid,
            }
          : {}),
        ...(content?.router ? { router: content.router } : {}),
      }),
      description: 'Busca clips y fotos libres que encajen, los mira y guarda lo que sirve',
    })
    // Fuera del bloque de medios a propósito: el mantenimiento lo usa, y sin
    // motor de medios contesta «no puedo» en vez de romper el mantenimiento.
    .register('media.style', {
      handler: createMediaEstilo(media),
      description: 'Aprende el estilo de la marca de sus propias imágenes',
    })
    .register('competencia.vigilar', {
      handler: createVigilarCompetencia(),
      description: 'Pregunta a Meta cómo les va a los competidores y guarda lo que les funciona',
    })
    .register('trends.collect', {
      handler: createTendencias(),
      description: 'Mide tendencias reales de YouTube, sin modelos ni inferencias inventadas',
    })
    // Siempre registrados, con o sin modelo: sin él, leer sigue funcionando y
    // proponer contesta «a mano»; sin `enVivo`, contestar se queda en ensayo.
    .register('comments.collect', {
      handler: createComentariosLeer(comentarios),
      description: 'Lee los comentarios nuevos de las cuentas conectadas',
    })
    .register('comments.triage', {
      handler: createComentariosProponer(comentarios),
      description: 'Clasifica los comentarios y propone una respuesta a cada uno',
    })
    .register('comments.reply', {
      handler: createComentariosResponder(comentarios),
      // Contestar habla en nombre de la marca: la misma puerta que publicar.
      capability: 'PUBLISH',
      description: 'Contesta un comentario, con permiso y una sola vez',
    })

  if (research) {
    registry
      .register('research.fetch', {
        handler: createResearchFetch(research),
        description: 'Consulta las fuentes que tocan y guarda lo nuevo',
      })
      .register('research.distill', {
        handler: researchDistill,
        description: 'Convierte documentos crudos en conocimiento, sin LLM',
      })
      .register('research.claims', {
        handler: researchClaims,
        description: 'Extrae cifras y detecta contradicciones, sin gastar tokens',
      })
      .register('research.enrich', {
        handler: createResearchEnrich(research),
        description: 'Clasifica los hallazgos con un modelo, si hay alguno',
      })
  }

  if (video) {
    registry
      .register('video.plan_digest', {
        handler: createVideoPlanDigest(),
        description: 'Convierte los hallazgos recientes en un timeline',
      })
      .register('video.plan_script', {
        // Con la capa de medios, el vídeo lleva voz en off y subtítulos a
        // tiempo; sin ella, sale como siempre, a ritmo de lectura.
        handler: createVideoPlanFromScript(
          media
            ? {
                voz: media.stack.speech,
                transcripcion: media.stack.transcription,
                quota: media.quota,
                allowPaid: media.stack.allowPaid,
                allowPaidVoz: media.stack.allowPaidVoice ?? false,
              }
            : {},
        ),
        description: 'Convierte un guion escrito en un timeline, sin gastar tokens',
      })
      .register('video.render', {
        handler: createVideoRender(video),
        description: 'Renderiza un timeline a todos sus formatos',
      })
  }

  if (media) {
    registry
      .register('media.audio', {
        handler: createMediaAudio(media),
        description: 'Limpia y normaliza una copia de voz conservando el original',
      })
      .register('media.ingest', {
        handler: createMediaIngest(media),
        description: 'Registra el activo y lo sonda con FFmpeg, sin coste',
      })
      .register('media.transcribe', {
        handler: createMediaTranscribe(media),
        description: 'Extrae audio y transcribe con la capa gratuita de nube',
      })
      .register('media.understand', {
        handler: createMediaUnderstand(media),
        description: 'Comprende el material: temas, entidades, momentos y afirmaciones',
      })
      .register('media.factcheck', {
        handler: mediaFactcheck,
        description: 'Contrasta lo dicho en el vídeo con lo investigado, sin modelo',
      })
      .register('media.image', {
        handler: createMediaImage(media),
        description: 'Genera imágenes con el estilo de la marca y las guarda como activos',
      })
      .register('media.image_format', {
        handler: createMediaImageFormat(media),
        description: 'Lleva una imagen al lienzo de cada sitio con FFmpeg, sin coste',
      })
      .register('media.image_card', {
        handler: createMediaImageCard(media),
        description: 'Compone titular y collage sobre la imagen, por el camino del vídeo',
      })
  }

  if (drive) {
    registry.register('drive.sync', {
      handler: createDriveSync(drive),
      description: 'Revisa las carpetas vigiladas de Drive y trae lo que haya aparecido',
    })
  }

  if (content) {
    registry
      .register('content.ideas', {
        handler: createContentIdeas(content),
        description: 'Propone ideas apoyadas en lo que este proyecto investigó',
      })
      .register('content.script', {
        handler: createContentScript(content),
        description: 'Escribe el guion y comprueba que cada cifra tenga respaldo',
      })
      .register('content.social', {
        handler: createContentSocial(content),
        description: 'Redacta títulos, descripciones y etiquetas por plataforma',
      })
  }

  if (publish) {
    registry
      .register('publish.manual_plan', {
        handler: prepararManual,
        capability: 'WRITE',
        description: 'Prepara un lote manual con sus cuentas y archivos verificados',
      })
      .register('publish.plan', {
        handler: publishPlan,
        description: 'Deja el envío escrito y en cola, sin tocar la red',
      })
      .register('publish.send', {
        handler: createPublishSend(publish),
        // La capacidad va también en el spec del paso; declararla aquí hace que
        // la puerta se cierre aunque alguien escriba un workflow que la olvide.
        capability: 'PUBLISH',
        description: 'Verifica la cuenta y envía, una sola vez',
      })
      .register('publish.reconcile', {
        handler: createPublishReconcile(publish),
        description: 'Cierra los envíos que quedaron en el aire',
      })
      .register('channels.discover', {
        handler: createDescubrirCanales(),
        description: 'Pregunta a Google y a Meta qué canales hay detrás de cada cuenta conectada',
      })
  }

  if (learning) {
    registry
      .register('analytics.collect', {
        handler: createAnalyticsCollect(learning),
        description: 'Pregunta a cada plataforma cómo le va a lo publicado',
      })
      .register('learning.analyze', {
        handler: learningAnalyze,
        description: 'Saca patrones de lo medido, o dice por qué todavía no puede',
      })
  }

  if (plan) {
    registry
      .register('history.sync', {
        handler: createSyncHistory(),
        capability: 'WRITE',
        description:
          'Lee el historial oficial de las cuentas de este proyecto, sin enviar contenido',
      })
      .register('plan.draft', {
        handler: createPlanDraft(plan),
        description: 'Dibuja el calendario del mes con su objetivo y el porqué de cada hueco',
      })
      .register('plan.advance', {
        handler: planAdvance,
        description: 'Convierte el hueco que toca en una idea con respaldo',
      })
      .register('plan.bind', {
        handler: planBind,
        description: 'Devuelve al hueco lo que salió de él: guion y publicación',
      })
      .register('plan.pieza', {
        handler: createPlanPieza({
          ...(plan.router ? { router: plan.router } : {}),
          ...(plan.proponer ? { proponer: plan.proponer } : {}),
          ...(plan.montarVideo ? { montarVideo: plan.montarVideo } : {}),
          ...(plan.disenarAparte ? { disenarAparte: plan.disenarAparte } : {}),
          ...(media
            ? {
                generarImagen: createMediaImage(media),
                componerRotulo: createMediaImageCard(media),
                sabeComponer: async () => (await media.stack.probe.isAvailable()).ok,
              }
            : {}),
        }),
        description: 'Diseña el post o el carrusel del hueco, o arranca el montaje de su vídeo',
      })
      .register('plan.propose', {
        handler: createPlanPropose(plan),
        // Sin capacidad, y no es un descuido: este paso no envía nada. Arranca
        // el ciclo que pedirá permiso, y la puerta sigue estando donde estaba
        // —en `publish.send`—. Declarar PUBLISH aquí habría puesto DOS
        // aprobaciones por pieza para una sola cosa irreversible.
        description: 'Deja la pieza terminada esperando el visto bueno, si hay canal y vídeo',
      })
      .register('plan.adapt', {
        handler: planAdapt,
        description: 'Lleva al plan lo que dicen las métricas, en una versión nueva',
      })
  }

  return registry
}

/** Workflow global de mantenimiento. */
export const MAINTENANCE_WORKFLOW: WorkflowSpec = parseWorkflowSpec({
  key: 'system.maintenance',
  // v2: entra la reconciliación de envíos. Vive en el mantenimiento y no en el
  // workflow de publicación a propósito: el caso que resuelve es justamente
  // aquel en el que ese workflow murió sin llegar al final, y un mecanismo de
  // recuperación que vive dentro de lo que puede morir no recupera nada.
  // v3: entran los canales. Una cuenta conectada antes de que existiera el
  // descubrimiento —o una a la que se le añade una página— se arregla sola en
  // la siguiente vuelta, sin que nadie tenga que reconectar nada.
  // v4: entra el estilo. Mira de pocas en pocas las imágenes propias que nadie
  // ha mirado todavía: las de antes de que existiera, y las que un disparo
  // perdió por el camino.
  version: 4,
  description: 'Latido, limpieza periódica y cierre de envíos en el aire',
  concurrency: { key: 'project', limit: 1 },
  steps: [
    { key: 'heartbeat', uses: 'system.heartbeat', priority: 0, timeoutS: 30 },
    { key: 'prune', uses: 'system.prune', needs: ['heartbeat'], priority: 8, timeoutS: 120 },
    {
      key: 'reconcile',
      uses: 'publish.reconcile',
      needs: ['heartbeat'],
      priority: 3,
      timeoutS: 180,
      with: { staleMinutes: 10 },
    },
    {
      key: 'canales',
      uses: 'channels.discover',
      needs: ['heartbeat'],
      priority: 4,
      timeoutS: 60,
    },
    {
      key: 'estilo',
      uses: 'media.style',
      needs: ['heartbeat'],
      priority: 7,
      timeoutS: 180,
      with: { limite: 4 },
    },
  ],
})

/**
 * La competencia, una vez al día: una foto por cuenta y, cada semana, lo que
 * mejor les funciona como hallazgo para el plan.
 */
export const COMPETITORS_WORKFLOW: WorkflowSpec = parseWorkflowSpec({
  key: 'competencia.vigilar',
  version: 1,
  description: 'Mira a los competidores en Instagram y guarda lo que les funciona',
  concurrency: { key: 'project', limit: 1 },
  steps: [{ key: 'vigilar', uses: 'competencia.vigilar', priority: 7, timeoutS: 120, retries: 1 }],
})

/**
 * Mirar una imagen propia y rehacer el estilo aprendido de la marca. Lo lanzan
 * la subida a la Biblioteca y las imágenes nuevas de Drive.
 */
export const MEDIA_STYLE_WORKFLOW: WorkflowSpec = parseWorkflowSpec({
  key: 'media.style',
  version: 1,
  description: 'Mira una imagen propia y actualiza el estilo aprendido de la marca',
  concurrency: { key: 'project', limit: 1 },
  steps: [{ key: 'estilo', uses: 'media.style', priority: 5, timeoutS: 120, retries: 1 }],
})

/**
 * Qué canales hay detrás de las cuentas conectadas.
 *
 * Un solo paso, lanzado al volver de conectar una cuenta y cuando GINO recibe
 * el encargo de la semana: son los dos momentos en que esperar seis horas al
 * mantenimiento dejaría al plan creyendo que no hay a dónde publicar.
 */
export const CHANNELS_WORKFLOW: WorkflowSpec = parseWorkflowSpec({
  key: 'channels.discover',
  version: 1,
  description: 'Da de alta los canales de YouTube e Instagram de las cuentas conectadas',
  concurrency: { key: 'project', limit: 1 },
  steps: [{ key: 'canales', uses: 'channels.discover', priority: 1, timeoutS: 60 }],
})

/**
 * Los avisos al móvil. Cada dos horas y aparte del mantenimiento: el
 * mantenimiento pasa cada seis, y un permiso que caduca en cinco no puede
 * esperarlo. Más a menudo no: el reloj despierta al servidor 48 veces al día. Es un
 * paso barato —unas pocas consultas y, si hay algo nuevo, una petición a ntfy—.
 */
export const ALERTS_WORKFLOW: WorkflowSpec = parseWorkflowSpec({
  key: 'system.alerts',
  version: 1,
  description: 'Revisa lo que se ha roto o está a punto de caducar y te avisa',
  concurrency: { key: 'project', limit: 1 },
  steps: [{ key: 'revisar', uses: 'alerts.check', priority: 2, timeoutS: 60 }],
})

/**
 * Ciclo de investigación autónoma.
 *
 * Los pasos están separados a propósito por lo que cuestan: `fetch` hace red,
 * `distill` y `claims` no gastan un token, y `enrich` es el ÚNICO que puede
 * costar dinero. Si el último falla o no hay proveedor, los anteriores ya
 * dejaron valor utilizable en la base.
 */
export const RESEARCH_WORKFLOW: WorkflowSpec = parseWorkflowSpec({
  key: 'research.cycle',
  // v2: se añadió el paso de afirmaciones y contradicciones. Se sube la
  // versión en vez de sobrescribir la 1: las ejecuciones en vuelo llevan su
  // propia copia del grafo y no deben cambiar a mitad de camino.
  version: 2,
  description: 'Consulta fuentes, destila conocimiento, contrasta cifras y clasifica',
  concurrency: { key: 'project', limit: 1 },
  steps: [
    {
      key: 'fetch',
      uses: 'research.fetch',
      priority: 5,
      timeoutS: 240,
      retries: 2,
      with: { maxSources: 12 },
    },
    { key: 'distill', uses: 'research.distill', needs: ['fetch'], priority: 5, timeoutS: 120 },
    {
      key: 'claims',
      uses: 'research.claims',
      needs: ['distill'],
      priority: 5,
      timeoutS: 120,
      with: { batchSize: 40 },
    },
    {
      key: 'enrich',
      uses: 'research.enrich',
      needs: ['claims'],
      priority: 6,
      timeoutS: 180,
      retries: 1,
      with: { batchSize: 8 },
      costEstimateCents: 2,
    },
  ],
})

/**
 * Resumen en vídeo de lo investigado.
 *
 * Cierra el bucle de la fase 2: lo que el agente encontró mientras nadie
 * miraba se convierte en una pieza publicable. El paso de planificación no
 * gasta ni un token — es una plantilla aplicada a datos que ya están.
 *
 * El render va en el carril `heavy`: codificar vídeo dura minutos y no cabe en
 * el presupuesto de una función serverless. Lo drena quien tenga CPU de verdad
 * —GitHub Actions, un contenedor o una máquina propia— sin que el workflow
 * tenga que saber cuál.
 */
export const VIDEO_DIGEST_WORKFLOW: WorkflowSpec = parseWorkflowSpec({
  key: 'video.digest',
  version: 1,
  description: 'Convierte los hallazgos recientes en un vídeo multiformato',
  concurrency: { key: 'project', limit: 1 },
  steps: [
    {
      key: 'plan',
      uses: 'video.plan_digest',
      priority: 5,
      timeoutS: 60,
      with: { hours: 24, maxItems: 5, formats: ['9:16'] },
    },
    {
      key: 'render',
      uses: 'video.render',
      needs: ['plan'],
      lane: 'heavy',
      priority: 6,
      timeoutS: 900,
      retries: 1,
    },
  ],
})

/**
 * Comprensión de un vídeo propio.
 *
 * Los pasos van ordenados por COSTE, no por importancia: la sonda no cuesta
 * nada, la transcripción va contra capa gratuita, y solo el tercero consume
 * cuota de modelo. Si el tercero falla o no hay clave, los dos primeros ya
 * dejaron valor utilizable en la base.
 *
 * `ingest` y `transcribe` van en el carril `heavy` porque leer, sondar y
 * extraer el audio de un vídeo largo dura minutos y no cabe en el presupuesto
 * de una función serverless. `understand` sí: para entonces el vídeo ya se ha
 * reducido a texto y un puñado de imágenes.
 */
export const MEDIA_UNDERSTAND_WORKFLOW: WorkflowSpec = parseWorkflowSpec({
  key: 'media.understand',
  version: 1,
  description: 'Sonda, transcribe, comprende y contrasta un vídeo propio',
  concurrency: { key: 'project', limit: 1 },
  steps: [
    { key: 'ingest', uses: 'media.ingest', lane: 'heavy', priority: 5, timeoutS: 900, retries: 1 },
    {
      key: 'transcribe',
      uses: 'media.transcribe',
      needs: ['ingest'],
      lane: 'heavy',
      priority: 5,
      timeoutS: 900,
      retries: 2,
    },
    {
      key: 'understand',
      uses: 'media.understand',
      needs: ['ingest', 'transcribe'],
      priority: 6,
      timeoutS: 300,
      retries: 1,
      costEstimateCents: 1,
    },
    {
      key: 'factcheck',
      uses: 'media.factcheck',
      needs: ['ingest', 'understand'],
      priority: 6,
      timeoutS: 120,
    },
  ],
})

/**
 * Una imagen, a partir de una frase.
 *
 * Un solo paso, y eso es el diseño entero: es el workflow que se lanza cuando
 * alguien —o GINO— dice «genera una imagen de esto». Prioridad 2 porque
 * detrás hay una persona esperando, no un ciclo nocturno, y el carril es el
 * normal: generar una imagen son segundos, no los minutos que obligan a pasar
 * al carril pesado.
 *
 * No lleva paso de revisión a propósito. Revisar una imagen es mirarla, y eso
 * lo hace quien la pidió en la pantalla de la biblioteca; un paso de modelo
 * «valorando» su propia imagen gastaría cuota para producir una opinión que
 * nadie necesita.
 */
export const IMAGE_WORKFLOW: WorkflowSpec = parseWorkflowSpec({
  key: 'image.generate',
  version: 1,
  description: 'Genera una imagen con el estilo de la marca y la deja en la biblioteca',
  concurrency: { key: 'project', limit: 1 },
  steps: [{ key: 'image', uses: 'media.image', priority: 2, timeoutS: 180, retries: 1 }],
})

/**
 * La misma imagen, en el lienzo de cada sitio.
 *
 * Va aparte de `image.generate` y no colgando de él, por dos razones:
 *
 * - La imagen que hay que adaptar muchas veces **no se acaba de generar**: se
 *   subió desde el móvil, o lleva semanas en la biblioteca. Encadenarlo a la
 *   generación dejaría fuera justo ese caso.
 * - Los formatos que hacen falta dependen de dónde se va a publicar, y eso se
 *   sabe al montar el calendario, no al pedir la imagen. Derivar los cuatro
 *   «por si acaso» son cuatro filas que nadie mirará.
 *
 * Carril pesado porque hace falta el binario de FFmpeg, que en una función
 * serverless no existe. Cuesta cero euros igualmente: es aritmética y un
 * codificador, no una llamada a nadie.
 */
export const IMAGE_FORMAT_WORKFLOW: WorkflowSpec = parseWorkflowSpec({
  key: 'image.format',
  version: 1,
  description: 'Adapta una imagen al lienzo de cada plataforma con FFmpeg, sin coste',
  concurrency: { key: 'project', limit: 1 },
  steps: [{ key: 'image', uses: 'media.image_format', lane: 'heavy', priority: 3, timeoutS: 300 }],
})

/**
 * El titular encima de la foto.
 *
 * También un solo paso, y por el mismo motivo que `image.format`: la foto sobre
 * la que se compone casi nunca se acaba de generar. Lo que se rotula es lo que
 * ya está en la biblioteca.
 *
 * La clave del paso es `image` —la misma que en los otros dos— a propósito:
 * así `leerAssetId` encuentra el activo que dejó el paso anterior sin que haya
 * que enseñarle un nombre nuevo, y los tres workflows de imagen se pueden
 * encadenar en cualquier orden.
 *
 * Carril pesado y 300 segundos porque encaja cada foto y luego escribe un
 * fotograma: son varias pasadas de FFmpeg, no una. Cuesta cero euros.
 */
export const IMAGE_CARD_WORKFLOW: WorkflowSpec = parseWorkflowSpec({
  key: 'image.card',
  version: 1,
  description: 'Compone titular y collage sobre una imagen con FFmpeg, sin coste',
  concurrency: { key: 'project', limit: 1 },
  steps: [{ key: 'image', uses: 'media.image_card', lane: 'heavy', priority: 3, timeoutS: 300 }],
})

/**
 * De lo investigado a algo publicable.
 *
 * Los tres primeros pasos gastan modelo, así que el orden importa por otra razón
 * que en los demás workflows: cada uno **estrecha** lo que el siguiente puede
 * decir. `ideas` solo ve hallazgos de este proyecto; `script` solo ve los
 * hallazgos de SU idea; `social` solo ve el guion. Estrechar en cada salto es
 * más barato y más seguro que pedirle al modelo que se limite.
 *
 * Los dos últimos no gastan nada de modelo y son los que convierten el texto en
 * algo que se puede subir: sin ellos el ciclo terminaba en un guion y cualquier
 * envío se quedaba sin archivo.
 */
export const CONTENT_WORKFLOW: WorkflowSpec = parseWorkflowSpec({
  key: 'content.cycle',
  // v2: entran `video` y `render`. Escribir un guion y no montarlo dejaba el
  // ciclo a medias — `publications.media_path` no lo rellenaba nadie porque no
  // había nada que rellenar.
  version: 2,
  description: 'Propone ideas, escribe el guion, redacta los textos y monta el vídeo',
  concurrency: { key: 'project', limit: 1 },
  steps: [
    {
      key: 'ideas',
      uses: 'content.ideas',
      priority: 6,
      timeoutS: 180,
      retries: 1,
      with: { hours: 72, maxIdeas: 5 },
      costEstimateCents: 2,
    },
    {
      key: 'script',
      uses: 'content.script',
      needs: ['ideas'],
      priority: 6,
      timeoutS: 240,
      retries: 1,
      with: { durationS: 60 },
      costEstimateCents: 3,
    },
    {
      key: 'social',
      uses: 'content.social',
      needs: ['script'],
      priority: 7,
      timeoutS: 240,
      retries: 1,
      with: { platforms: ['youtube', 'instagram', 'tiktok'] },
      costEstimateCents: 2,
    },
    // Cuelga de `script` y no de `social`: el vídeo sale del guion, no del texto
    // de la publicación. Colgarlo del último paso caro habría hecho que un fallo
    // de cuota en los textos se llevara por delante el montaje, que no cuesta
    // nada y no depende de ningún modelo.
    {
      key: 'video',
      uses: 'video.plan_script',
      needs: ['script'],
      priority: 6,
      timeoutS: 120,
      with: { formats: ['9:16'] },
    },
    {
      key: 'render',
      uses: 'video.render',
      needs: ['video'],
      lane: 'heavy',
      priority: 6,
      timeoutS: 900,
      retries: 1,
    },
  ],
})

/**
 * Publicación con humano en el bucle.
 *
 * `send` lleva `retries: 0`, y no es un descuido. Reintentar automáticamente
 * una acción irreversible es la forma más rápida de publicar dos veces: un
 * timeout no dice si la petición llegó, solo que no llegó la respuesta. La
 * recuperación existe, pero es deliberada y va por otro sitio —
 * `publish.reconcile` pregunta a la plataforma antes de decidir nada.
 *
 * La aprobación tampoco se pide aquí: la exige el motor al ver la capacidad
 * PUBLISH, que arranca en nivel 1 y solo se automatiza si la rampa de confianza
 * la sube (ADR-0013) — nunca si la petición nace de contenido no confiable.
 */
export const PUBLISH_WORKFLOW: WorkflowSpec = parseWorkflowSpec({
  key: 'publish.cycle',
  version: 1,
  description: 'Prepara el envío, pide permiso y publica una sola vez',
  concurrency: { key: 'project', limit: 1 },
  steps: [
    {
      key: 'plan',
      uses: 'publish.plan',
      priority: 6,
      timeoutS: 60,
      with: { visibility: 'private' },
    },
    {
      key: 'send',
      uses: 'publish.send',
      needs: ['plan'],
      capability: 'PUBLISH',
      // En el carril normal (Vercel), NO en el pesado. Antes iba al pesado
      // «porque subir un vídeo dura minutos», pero el corredor de GitHub
      // Actions no tiene CONTENTOS_KEK (no descifra los tokens de YouTube ni
      // Meta), ni las claves de las apps, ni CONTENTOS_URL, ni el pestillo
      // PUBLISH_LIVE: todo envío habría salido simulado o fallado. Los vídeos
      // caben en 8 MB (tabla `objects`), subirlos a YouTube son segundos dentro
      // de los 300 s del latido, y lo que tarda de verdad —Instagram procesando
      // un Reel— no se espera: el paso se aplaza (`ctx.deferUntil`) y el
      // siguiente latido pregunta por el mismo contenedor.
      priority: 6,
      timeoutS: 240,
      retries: 0,
    },
  ],
})

/**
 * Medir y aprender.
 *
 * Diario por defecto, y no más a menudo: una pieza tarda días en enseñar de qué
 * es capaz, así que recoger cada hora gastaría cuota para ver el mismo número.
 *
 * `analyze` corre siempre, aunque `collect` no haya traído nada nuevo. Es
 * barato —no gasta ni un token— y así el día que se cruce el umbral de muestra
 * el patrón aparece solo, sin esperar a la siguiente publicación.
 */
export const LEARNING_WORKFLOW: WorkflowSpec = parseWorkflowSpec({
  key: 'learning.cycle',
  // v2: entra `adapt`. Aquí es donde el bucle se cierra de verdad: medir y
  // sacar conclusiones sin que nada cambie es un informe, no aprendizaje. El
  // paso vive en este workflow y no en el del plan a propósito — se adapta
  // cuando hay señal nueva, no cuando toca escribir la pieza del día.
  version: 2,
  description: 'Recoge métricas, saca conclusiones y ajusta el plan con ellas',
  concurrency: { key: 'project', limit: 1 },
  steps: [
    {
      key: 'collect',
      uses: 'analytics.collect',
      priority: 7,
      timeoutS: 600,
      retries: 2,
      with: { batch: 40 },
    },
    {
      key: 'analyze',
      uses: 'learning.analyze',
      needs: ['collect'],
      priority: 7,
      timeoutS: 120,
    },
    {
      key: 'adapt',
      uses: 'plan.adapt',
      needs: ['analyze'],
      priority: 7,
      timeoutS: 120,
      // El listón de confianza: por debajo de 0,6 la conclusión no justifica
      // que el proyecto cambie cómo trabaja (ver `analisis.ts`).
      with: { minConfidence: 0.6 },
    },
  ],
})

/**
 * Gestionar el mes, pieza a pieza.
 *
 * Este workflow es la respuesta a «gestiona el contenido de los próximos treinta
 * días»: `draft` escribe el calendario una vez —las siguientes veces dice «ya
 * hay plan» y no gasta nada— y el resto de la cadena saca UNA pieza, la del
 * hueco que toque hoy. Se dispara a diario; lo que cambia cada día es el hueco.
 *
 * `social` depende de `advance` además de `script`, y no es un adorno: de ahí
 * saca el canal del hueco. Sin esa dependencia escribiría el texto de las tres
 * redes para publicar en una sola.
 */
export const PLAN_WORKFLOW: WorkflowSpec = parseWorkflowSpec({
  key: 'plan.cycle',
  // v2: la pieza del día llega hasta el vídeo. Hasta aquí «sacar la pieza»
  // terminaba en un texto, y lo que el plan promete —treinta días gestionados—
  // exige algo que se pueda subir.
  //
  // v3: y llega hasta la bandeja. Hasta aquí el ciclo terminaba con un MP4 en
  // el disco que nadie iba a mirar: para que saliera había que entrar a mano y
  // pulsar «Publicar» por cada pieza, o sea justo lo contrario de «encárgate».
  // Sigue sin publicar nada solo —`propose` arranca el ciclo que PIDE permiso—,
  // pero ahora lo terminado se ve sin que haya que ir a buscarlo.
  version: 5,
  description: 'Mantiene el plan del mes, saca la pieza del hueco que toca y la deja a un clic',
  concurrency: { key: 'project', limit: 1 },
  steps: [
    {
      key: 'history',
      uses: 'history.sync',
      capability: 'WRITE',
      priority: 5,
      timeoutS: 180,
      retries: 0,
    },
    {
      key: 'draft',
      uses: 'plan.draft',
      needs: ['history'],
      priority: 5,
      timeoutS: 240,
      retries: 1,
      with: { days: 30, cadence: { piecesPerWeek: 3 } },
      costEstimateCents: 2,
    },
    {
      key: 'advance',
      uses: 'plan.advance',
      needs: ['draft'],
      priority: 5,
      timeoutS: 60,
      with: { aheadDays: 1 },
    },
    {
      key: 'script',
      uses: 'content.script',
      needs: ['advance'],
      priority: 6,
      timeoutS: 240,
      retries: 1,
      with: { durationS: 60 },
      costEstimateCents: 3,
    },
    {
      key: 'social',
      uses: 'content.social',
      needs: ['script', 'advance'],
      priority: 7,
      timeoutS: 240,
      retries: 1,
      costEstimateCents: 2,
    },
    {
      key: 'bind',
      uses: 'plan.bind',
      needs: ['advance', 'script'],
      priority: 7,
      timeoutS: 60,
    },
    // La pieza: diseños aquí mismo, o el vídeo en su propia ejecución
    // (`plan.video`). v4: antes el montaje y el render iban dentro del ciclo, y
    // un render que nadie drenaba dejaba el plan entero parado para siempre.
    {
      key: 'pieza',
      uses: 'plan.pieza',
      needs: ['bind', 'social'],
      priority: 6,
      timeoutS: 300,
      retries: 1,
    },
  ],
})

/**
 * El post o el carrusel de un hueco, aparte del plan.
 *
 * Mismo paso que en `plan.cycle`, en el carril donde hay FFmpeg. Las diapositivas
 * le llegan escritas por la entrada. Sin esto el paso moría en Vercel y se
 * perdía la pieza del día (18, 19, 25 y 26/10).
 */
export const PLAN_DISENO_WORKFLOW: WorkflowSpec = parseWorkflowSpec({
  key: 'plan.diseno',
  version: 1,
  description: 'Compone el post o el carrusel de un hueco y lo deja en la bandeja',
  concurrency: { key: 'project', limit: 1 },
  steps: [
    { key: 'pieza', uses: 'plan.pieza', lane: 'heavy', priority: 6, timeoutS: 600, retries: 1 },
  ],
})

/**
 * El vídeo de un hueco del plan, aparte del plan.
 *
 * Son los tres pasos que antes cerraban `plan.cycle`: montar, renderizar y
 * dejarlo en la bandeja. Van en su propia ejecución porque el render necesita
 * el carril pesado, y si nadie lo drena esta ejecución espera —ella sola— en
 * vez de dejar esperando al plan y a todas sus vueltas siguientes. El guion y
 * el hueco le llegan por la entrada.
 */
export const PLAN_VIDEO_WORKFLOW: WorkflowSpec = parseWorkflowSpec({
  key: 'plan.video',
  // v2: entra `material`. Antes del montaje se busca un plano por escena en
  // los bancos libres (y se reutiliza lo que ya está en la Biblioteca): los
  // vídeos del 28/09 salieron de texto sobre un color porque no había nada.
  version: 2,
  description: 'Monta, renderiza y deja en la bandeja el vídeo de un hueco del plan',
  concurrency: { key: 'project', limit: 1 },
  steps: [
    {
      key: 'material',
      uses: 'library.stock',
      priority: 6,
      timeoutS: 240,
      retries: 0,
      with: { modo: 'guion' },
    },
    // Montar no gasta cuota: lee el guion y el material que ya existe.
    {
      key: 'video',
      uses: 'video.plan_script',
      needs: ['material'],
      priority: 6,
      timeoutS: 120,
      with: { formats: ['9:16'] },
    },
    {
      key: 'render',
      uses: 'video.render',
      needs: ['video'],
      lane: 'heavy',
      priority: 6,
      timeoutS: 900,
      retries: 1,
    },
    // El último metro: con el vídeo hecho, a la bandeja de aprobación. Si el
    // render falla, este paso se salta solo.
    {
      key: 'propose',
      uses: 'plan.propose',
      needs: ['render'],
      priority: 7,
      timeoutS: 60,
    },
  ],
})

/**
 * Montar el vídeo de un guion que ya está escrito.
 *
 * Son los dos últimos pasos de `content.cycle` sin los tres primeros, y esa
 * resta es justo lo que aporta: escribir cuesta tres llamadas a un modelo y
 * montar no cuesta ninguna. Sin este ciclo, pedir «monta el vídeo» de un guion
 * que ya existe obligaba a lanzar `content.cycle` entero —y a escribir un guion
 * NUEVO para poder montarlo—, que es pagar cuota por deshacer trabajo hecho.
 *
 * No lleva parámetros: `video.plan_script` sin `scriptId` coge el último guion
 * en borrador o aprobado, que es lo que quiere decir quien pide esto. Y si ese
 * guion ya tenía timeline, el paso devuelve el que había en vez de duplicarlo,
 * así que repetir la orden no repite el MP4 (ADR-0028).
 */
export const VIDEO_WORKFLOW: WorkflowSpec = parseWorkflowSpec({
  key: 'video.cycle',
  // v2: busca los planos de cada escena antes de montar, como `plan.video`.
  version: 2,
  description: 'Monta el vídeo del último guion escrito, con planos de la Biblioteca',
  concurrency: { key: 'project', limit: 1 },
  steps: [
    {
      key: 'material',
      uses: 'library.stock',
      priority: 6,
      timeoutS: 240,
      retries: 0,
      with: { modo: 'guion' },
    },
    {
      key: 'video',
      uses: 'video.plan_script',
      needs: ['material'],
      priority: 6,
      timeoutS: 120,
      with: { formats: ['9:16'] },
    },
    {
      key: 'render',
      uses: 'video.render',
      needs: ['video'],
      lane: 'heavy',
      priority: 6,
      timeoutS: 900,
      retries: 1,
    },
  ],
})

/**
 * Ir a buscar lo que apareció en Drive.
 *
 * Un solo paso, en el carril pesado y con quince minutos de plazo, y las tres
 * cosas por la misma razón: este paso DESCARGA. Un vídeo de media hora son
 * cientos de megas por la red y luego un hash sobre todos ellos; eso no cabe en
 * el presupuesto de una función serverless ni debe intentarlo.
 *
 * Se dispara solo desde el reloj —cada pocas horas basta— y también a mano
 * desde la pantalla de conexiones, para cuando alguien acaba de dejar un
 * archivo en la carpeta y no quiere esperar al siguiente barrido.
 *
 * Lo que hace con lo que encuentra NO está aquí: está en cada carpeta, en su
 * columna `on_new`. Es decisión de quien vigila la carpeta, no del workflow, y
 * puede cambiar sin tocar código ni versionar nada.
 */
export const DRIVE_WORKFLOW: WorkflowSpec = parseWorkflowSpec({
  key: 'drive.sync',
  version: 1,
  description: 'Revisa las carpetas vigiladas de Drive y trae el material nuevo',
  concurrency: { key: 'project', limit: 1 },
  steps: [
    {
      key: 'sync',
      uses: 'drive.sync',
      lane: 'heavy',
      priority: 5,
      timeoutS: 900,
      retries: 1,
      with: { maxFiles: 15, maxMb: 600 },
    },
  ],
})

/**
 * La bandeja de comentarios: leer y proponer, cada pocas horas.
 *
 * Proponer va detrás de leer pero no depende de que leer traiga algo: lo que
 * se quedó «nuevo» de una vuelta anterior (el modelo no respondía, se acabó la
 * cuota) se propone en esta.
 */
export const COMMENTS_WORKFLOW: WorkflowSpec = parseWorkflowSpec({
  key: 'comments.cycle',
  version: 1,
  description: 'Lee los comentarios nuevos y propone una respuesta a cada uno',
  concurrency: { key: 'project', limit: 1 },
  steps: [
    {
      key: 'leer',
      uses: 'comments.collect',
      priority: 5,
      timeoutS: 90,
      retries: 1,
      with: { limite: 50, dias: 7 },
    },
    {
      key: 'proponer',
      uses: 'comments.triage',
      needs: ['leer'],
      priority: 5,
      timeoutS: 120,
      retries: 1,
      with: { lote: 15 },
    },
  ],
})

/**
 * Contestar UN comentario. Una ejecución por comentario, y no una por vuelta,
 * para que cada respuesta tenga su propio «sí» o «no»: aprobar la del cliente
 * que pregunta por tallas no debería arrastrar la del que se queja.
 *
 * Nace con origen `untrusted` (la respuesta se redactó leyendo lo que escribió
 * un desconocido), así que la puerta pide aprobación siempre. `retries: 0`
 * por lo mismo que publicar: un reintento a ciegas puede contestar dos veces.
 */
export const COMMENT_REPLY_WORKFLOW: WorkflowSpec = parseWorkflowSpec({
  key: 'comments.reply',
  version: 1,
  description: 'Contesta un comentario, con permiso y una sola vez',
  concurrency: { key: 'project', limit: 2 },
  steps: [
    {
      key: 'responder',
      uses: 'comments.reply',
      capability: 'PUBLISH',
      priority: 4,
      timeoutS: 60,
      retries: 0,
    },
  ],
})

/**
 * Llenar la Biblioteca con material libre que encaje con la marca: unos
 * cuantos clips y fotos por vuelta, mirados uno a uno, con tope de espacio.
 * Lo lanza el piloto una vez por semana y el botón de la Biblioteca.
 */
export const LIBRARY_WORKFLOW: WorkflowSpec = parseWorkflowSpec({
  key: 'library.stock',
  version: 1,
  description: 'Busca clips y fotos libres para la marca y guarda en la Biblioteca lo que sirve',
  concurrency: { key: 'project', limit: 1 },
  steps: [
    {
      key: 'material',
      uses: 'library.stock',
      priority: 7,
      timeoutS: 240,
      retries: 0,
      with: { modo: 'marca', videos: 4, fotos: 6 },
    },
  ],
})

export const AUDIO_WORKFLOW = parseWorkflowSpec({
  key: 'audio.clean',
  version: 1,
  description: 'Limpia y normaliza voz con FFmpeg; conserva el original',
  concurrency: { key: 'project', limit: 1 },
  steps: [{ key: 'audio', uses: 'media.audio', lane: 'heavy', timeoutS: 600, retries: 1 }],
})
export const TRENDS_WORKFLOW = parseWorkflowSpec({
  key: 'trends.cycle',
  version: 1,
  description: 'Mide popularidad real de YouTube; solo añade temas relevantes',
  concurrency: { key: 'project', limit: 1 },
  steps: [{ key: 'trends', uses: 'trends.collect', timeoutS: 90, retries: 1 }],
})

export const BUILTIN_WORKFLOWS = [
  HISTORIAL_WORKFLOW,
  PUBLICACION_MANUAL_WORKFLOW,
  ESTUDIO_WORKFLOW,
  MUESTRA_VOZ_WORKFLOW,
  AUDIO_WORKFLOW,
  TRENDS_WORKFLOW,
  MAINTENANCE_WORKFLOW,
  CHANNELS_WORKFLOW,
  ALERTS_WORKFLOW,
  MEDIA_STYLE_WORKFLOW,
  COMPETITORS_WORKFLOW,
  RESEARCH_WORKFLOW,
  VIDEO_DIGEST_WORKFLOW,
  MEDIA_UNDERSTAND_WORKFLOW,
  DRIVE_WORKFLOW,
  IMAGE_WORKFLOW,
  IMAGE_FORMAT_WORKFLOW,
  IMAGE_CARD_WORKFLOW,
  CONTENT_WORKFLOW,
  VIDEO_WORKFLOW,
  PUBLISH_WORKFLOW,
  LEARNING_WORKFLOW,
  PLAN_WORKFLOW,
  PLAN_VIDEO_WORKFLOW,
  PLAN_DISENO_WORKFLOW,
  COMMENTS_WORKFLOW,
  COMMENT_REPLY_WORKFLOW,
  LIBRARY_WORKFLOW,
]
