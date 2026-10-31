import { join } from 'node:path'
import { leerKek, urlDeMedio, type Logger } from '@contentos/core'
import type { Db } from '@contentos/db'
import { createRun, registerWorkflow, type EngineDeps } from '@contentos/engine'
import { FetchAdapter, createRouter, type ModelRouter } from '@contentos/adapters'
import {
  FfmpegRenderer,
  RemotionRenderer,
  defaultRemotionPaths,
  type VideoRenderer,
} from '@contentos/video'
import { buildMediaStack, type MediaStack } from '@contentos/media'
import { buildPublishStack, type PublishStack } from '@contentos/publish'
import {
  BUILTIN_WORKFLOWS,
  COMMENT_REPLY_WORKFLOW,
  MEDIA_STYLE_WORKFLOW,
  MEDIA_UNDERSTAND_WORKFLOW,
  PLAN_DISENO_WORKFLOW,
  PLAN_VIDEO_WORKFLOW,
  PUBLISH_WORKFLOW,
} from './builtin'
import { createRegistry } from './builtin'
import { fabricaEnVivo } from './publish/vivo'
import { DbUsageStore } from './usage-store'

/**
 * El cableado del proceso, en un solo sitio.
 *
 * Estaba duplicado entre la aplicación web y los scripts de línea de comandos,
 * y al aparecer un tercer consumidor —el corredor del carril pesado— la copia
 * dejó de ser un detalle: son tres sitios donde olvidarse de registrar una
 * capa nueva, y el síntoma de ese olvido es un "handler no registrado" en
 * producción a las tres de la mañana.
 *
 * Todo lo caro va detrás de un puerto y se resuelve aquí. Si falta una pieza
 * —una clave de modelo, un motor de vídeo, un binario— el sistema arranca
 * igual y lo dice cuando toca, en vez de reventar al importar.
 */

export interface StackOptions {
  db: Db
  logger?: Logger
  worker?: string
  env?: Record<string, string | undefined>
}

export interface Stack {
  deps: EngineDeps
  router: ModelRouter
  usage: DbUsageStore
  renderers: VideoRenderer[]
  media: MediaStack
  publish: PublishStack
  paths: { entryPoint: string; publicDir: string; outDir: string }
}

export async function buildStack(opts: StackOptions): Promise<Stack> {
  const { db } = opts
  const env = opts.env ?? process.env
  const usage = new DbUsageStore(db)
  const router = createRouter({
    usage,
    ...(opts.logger ? { logger: opts.logger } : {}),
    env,
  })

  const fetcher = new FetchAdapter({
    // Sin lista blanca por defecto: la investigación necesita alcanzar
    // dominios que el usuario añade sobre la marcha. La protección que sí
    // aplica siempre es el bloqueo de destinos privados (anti-SSRF).
    timeoutMs: 20_000,
  })

  // Orden = preferencia. Remotion primero por capacidad; FFmpeg detrás como
  // par sin ataduras de licencia (ADR-0018 y LICENSING.md). La elección real
  // la hace `chooseRenderer` según lo que pida cada timeline.
  const paths = await defaultRemotionPaths()
  // El mismo FFmpeg sirve dos cosas: renderiza vídeo y escribe fotogramas
  // sueltos. Se nombra porque los rótulos lo necesitan aparte —Remotion no
  // escribe imágenes fijas, así que eso no cabe en el puerto de vídeo.
  const ffmpeg = new FfmpegRenderer({ publicDir: paths.publicDir })
  const renderers: VideoRenderer[] = [new RemotionRenderer(paths), ffmpeg]

  // Capa multimedia: lo que no tenga credencial no aparece como candidato.
  const media = buildMediaStack(env)

  // Destinos de publicación. Sin ninguna cuenta conectada queda el ensayo, que
  // recorre el circuito entero sin mandar nada: el fallo por defecto es "no se
  // publicó" y no "se publicó donde no tocaba".
  const publish = buildPublishStack(env)
  // Los destinos reales no caben ahí: necesitan la credencial DEL PROYECTO, y
  // eso solo existe dentro del paso. `PUBLISH_LIVE` es el pestillo — tener la
  // cuenta conectada no basta para que el sistema empiece a publicar solo.
  const enVivo = publish.enVivo ? fabricaEnVivo(env) : undefined

  // Catálogo COMPLETO siempre, aunque este proceso solo drene un carril: el
  // tick recoge de la cola global y un registro parcial haría fallar con
  // "handler no registrado" pasos que no tienen nada que ver con él.
  //
  // La cuota diaria de multimedia va al MISMO libro que la de los modelos: es
  // la cuenta la que tiene el límite, no cada adaptador por su lado.
  const registry = createRegistry({
    research: { fetcher, router },
    video: {
      renderers,
      outDir: paths.outDir,
      publicDir: paths.publicDir,
      workDir: join(paths.outDir, 'tmp'),
    },
    media: {
      stack: media,
      workDir: join(paths.outDir, 'media'),
      quota: usage,
      still: ffmpeg,
    },
    drive: {
      // EL MISMO directorio que multimedia, y no es un descuido: lo que el
      // barrido acaba de bajar es exactamente lo que la sonda va a pedir un
      // minuto después. Dos directorios serían el mismo vídeo descargado dos
      // veces.
      workDir: join(paths.outDir, 'media'),
      env,
      // Lo que cierra el circuito: de «apareció un archivo en la carpeta» a
      // «el sistema ya lo entendió», sin que nadie pulse nada.
      //
      // Va inyectado porque un paso solo recibe la transacción acotada de su
      // proyecto, y arrancar una ejecución necesita la conexión entera. Aquí sí
      // la hay. La clave de idempotencia es el activo: si el mismo archivo
      // vuelve a pasar por el barrido —una carpeta movida, un reintento— no se
      // crea una segunda comprensión del mismo vídeo.
      //
      // Una imagen no tiene nada que transcribir: lo que se entiende de ella es
      // cómo se ve, y eso alimenta el estilo de la marca. Un documento no tiene
      // todavía quien lo entienda, y no se lanza nada que vaya a fallar.
      entender: (projectId, assetId, kind) =>
        kind === 'image'
          ? createRun(db, {
              projectId,
              spec: MEDIA_STYLE_WORKFLOW,
              trigger: { type: 'event', detail: { origin: 'system', source: 'drive.sync' } },
              input: { assetId },
              idempotencyKey: `media.style:${assetId}`,
            })
          : kind === 'video' || kind === 'audio'
            ? createRun(db, {
                projectId,
                spec: MEDIA_UNDERSTAND_WORKFLOW,
                trigger: { type: 'event', detail: { origin: 'system', source: 'drive.sync' } },
                input: { assetId },
                idempotencyKey: `media.understand:${assetId}`,
              })
            : Promise.resolve(null),
    },
    content: { router },
    // Los dos reciben la misma fábrica: medir es tan «de la cuenta real» como
    // publicar, y sin ella el aprendizaje seguiría preguntándole al ensayo, que
    // contesta «publicado en ninguna parte, visto por nadie».
    // Firmar URLs de la biblioteca es lo que deja a Instagram descargar las
    // imágenes de un post o un carrusel. Sin dominio o sin clave maestra no se
    // firma, y el envío lo dice en vez de mandar un pie de foto sin foto.
    publish: {
      publishers: publish.publishers,
      ...(enVivo ? { enVivo } : {}),
      urlDeMedio: (projectId, key) => {
        const kek = leerKek(env)
        const base = env['CONTENTOS_URL']
        return kek && base ? urlDeMedio(base, kek, projectId, key, 3600) : null
      },
    },
    learning: { publishers: publish.publishers, ...(enVivo ? { enVivo } : {}) },
    // El planificador funciona sin router: si no hay modelo, el plan sale con
    // los temas repartidos desde los hallazgos más relevantes.
    plan: {
      router,
      // Y lo que cierra el modo autónomo: de «la pieza del día está montada» a
      // «espera tu visto bueno», sin que nadie entre a pulsar «Publicar».
      //
      // Va inyectado por lo mismo que `entender` ahí arriba: crear una ejecución
      // necesita la conexión entera y un paso solo tiene la de su proyecto.
      //
      // Ejecución APARTE y no pasos añadidos al ciclo del plan: el envío se
      // para en la puerta de aprobación, y eso dejaría el ciclo entero aparcado
      // esperando a una persona. La marca es el guion, así que la misma pieza no
      // se ofrece dos veces por mucho que el ciclo se repita.
      proponer: (projectId, scriptId, plataformas, assetIds) =>
        createRun(db, {
          projectId,
          spec: PUBLISH_WORKFLOW,
          trigger: { type: 'event', detail: { origin: 'system', source: 'plan.cycle' } },
          // A dónde va, si el hueco lo dijo y esa cuenta está conectada. Vacío
          // significa «a donde se pueda», igual que el botón de la pantalla.
          input: {
            scriptId,
            ...(plataformas.length > 0 ? { platforms: [...plataformas] } : {}),
            // Las imágenes de un post o un carrusel, en su orden.
            ...(assetIds && assetIds.length > 0 ? { assetIds: [...assetIds] } : {}),
          },
          idempotencyKey: `publish.cycle:${scriptId}`,
        }),
      montarVideo: (projectId, scriptId, slotId, plataformas) =>
        createRun(db, {
          projectId,
          spec: PLAN_VIDEO_WORKFLOW,
          trigger: { type: 'event', detail: { origin: 'system', source: 'plan.cycle' } },
          input: {
            scriptId,
            ...(slotId ? { slotId } : {}),
            ...(plataformas.length > 0 ? { platforms: [...plataformas] } : {}),
          },
          idempotencyKey: `plan.video:${scriptId}`,
        }),
      disenarAparte: (projectId, scriptId, slotId, diapositivas) =>
        createRun(db, {
          projectId,
          spec: PLAN_DISENO_WORKFLOW,
          trigger: { type: 'event', detail: { origin: 'system', source: 'plan.cycle' } },
          input: {
            scriptId,
            ...(slotId ? { slotId } : {}),
            diapositivas: diapositivas.map((d) => ({ ...d })),
          },
          idempotencyKey: `plan.diseno:${scriptId}`,
        }),
    },
    // La bandeja de comentarios. Leer va siempre; contestar de verdad, solo con
    // el mismo pestillo que publicar. Cada respuesta propuesta arranca su
    // propia ejecución con origen `untrusted`: la redactó un modelo leyendo lo
    // que escribió un desconocido, y por eso pide permiso siempre (ADR-0009).
    comentarios: {
      router,
      env,
      enVivo: publish.enVivo,
      proponerRespuesta: (projectId, commentId) =>
        createRun(db, {
          projectId,
          spec: COMMENT_REPLY_WORKFLOW,
          trigger: {
            type: 'event',
            detail: { origin: 'untrusted', source: 'comments.triage' },
          },
          input: { commentId },
          idempotencyKey: `comment-reply:${commentId}`,
        }),
    },
  })

  const deps: EngineDeps = {
    db,
    registry,
    ...(opts.logger ? { logger: opts.logger } : {}),
    worker: opts.worker ?? env['WORKER_NAME'] ?? 'worker',
  }
  return { deps, router, usage, renderers, media, publish, paths }
}

/** Deja los workflows integrados registrados y al día. */
export async function registerBuiltins(db: Db): Promise<void> {
  try {
    for (const wf of BUILTIN_WORKFLOWS) await registerWorkflow(db, wf)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (/relation .* does not exist|no existe la relación/i.test(msg)) {
      throw new Error(
        'La base de datos no está migrada. Ejecuta `npm run db:migrate` y vuelve a arrancar.',
      )
    }
    throw err
  }
}
