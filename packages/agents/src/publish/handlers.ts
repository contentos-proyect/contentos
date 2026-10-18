import type { StepHandler } from '@contentos/engine'
import { ContentOsError, instanteUtc } from '@contentos/core'
import {
  componerDescripcion,
  decidirReintento,
  verificarCuenta,
  type Publisher,
} from '@contentos/publish'
import { aspectoParaPlataforma } from '@contentos/video'
import { zonaHorariaDelProyecto } from '../config-proyecto'
import { marcarHuecoProgramado, marcarHuecoPublicado } from '../plan/huecos'
import { cancelarEnviosHuerfanos } from './cancelar'
import { leerId } from '../salidas'
import { resolverPublisher, type FabricaEnVivo } from './vivo'
import { pareceUuid } from '../content/guardrails'

/**
 * Publicar: el único paso irreversible del sistema.
 *
 * La aprobación no se pide aquí: la pide el motor, porque el paso declara la
 * capacidad PUBLISH. Reimplementarlo en el handler habría creado un segundo
 * camino hacia el envío, y el segundo camino es siempre por el que se cuela lo
 * que no debía salir.
 *
 * PUBLISH arranca en nivel 1 —propone, el usuario ejecuta— y PUEDE subir por la
 * rampa de confianza hasta automatizarse (ADR-0013). Lo que no puede saltarse
 * nunca es el origen: una petición nacida de contenido no confiable vuelve al
 * nivel 0 por mucho historial que haya acumulado (ADR-0009).
 *
 * Lo que sí vive aquí son las dos comprobaciones que el motor no puede hacer
 * por su cuenta:
 *
 * - **De quién es esta cuenta**, preguntado a la plataforma en cada envío.
 * - **Si el intento anterior llegó**, antes de reintentar nada.
 */

export interface PublishDeps {
  publishers: Publisher[]
  /**
   * Los destinos que hay que armar dentro del paso porque necesitan la
   * credencial del proyecto. Sin ella, manda la lista de arriba (`vivo.ts`).
   */
  enVivo?: FabricaEnVivo
  /**
   * La URL pública, firmada y con caducidad, de un archivo de la biblioteca.
   * Es lo que Instagram descarga. Inyectada porque firmar necesita la clave
   * maestra y el dominio, que son del entorno y no del paso.
   */
  urlDeMedio?: (projectId: string, key: string) => string | null
}

interface FilaPublicacion {
  id: string
  run_id: string | null
  channel_id: string
  platform: string
  title: string
  description: string | null
  hashtags: string[]
  media_path: string | null
  visibility: 'public' | 'unlisted' | 'private'
  state: string
  idempotency_key: string
  attempts: number
  scheduled_for: Date | null
  asset_ids: string[]
}

/** El prefijo con el que `publish.plan` marca un vídeo guardado como objeto. */
const PREFIJO_OBJETO = 'objeto:'

/** A quién hay que firmarle la URL del vídeo en vez de dejarle subir bytes. */
const PLATAFORMAS_CON_URL_DE_VIDEO = new Set(['instagram', 'facebook'])

function buscarPublisher(
  ctx: Parameters<StepHandler>[0],
  deps: PublishDeps,
  platform: string,
  cuenta?: string,
): Promise<Publisher | null> {
  return resolverPublisher(deps.publishers, deps.enVivo, ctx, platform, cuenta)
}

// ---------------------------------------------------------------------------
// 1 · Planificar el envío
// ---------------------------------------------------------------------------

/**
 * Deja el envío escrito y en cola, sin tocar la red.
 *
 * La marca de idempotencia se genera AQUÍ, antes de que exista ninguna
 * posibilidad de mandar nada. Generarla en el momento del envío no serviría de
 * nada: un reintento generaría otra distinta y las dos publicaciones parecerían
 * cosas diferentes.
 */
export const publishPlan: StepHandler = async (ctx) => {
  // También por la entrada de la ejecución, y no solo por parámetro o por las
  // salidas del paso anterior: cuando el ciclo del plan ofrece la pieza del día
  // arranca un `publish.cycle` APARTE, y ahí no hay paso anterior del que leer
  // nada. Sin esto cogería «el último guion en borrador», que casi siempre es el
  // mismo y algún día no lo será.
  const scriptId = leerId(ctx.params['scriptId'] ?? ctx.input['scriptId'], ctx.outputs, 'scriptId')
  const guion = await ctx.db.run((sql) =>
    scriptId
      ? sql.maybeOne<{ id: string; hook: string; status: string }>(
          `select id, hook, status from scripts where id = $1`,
          [scriptId],
        )
      : sql.maybeOne<{ id: string; hook: string; status: string }>(
          `select id, hook, status from scripts
            where status in ('draft', 'approved') order by created_at desc limit 1`,
        ),
  )
  if (!guion) return VACIO_PLAN('no hay guion que publicar')
  if (guion.status === 'rejected') return VACIO_PLAN('el guion está rechazado')

  // A qué redes. Por la entrada de la ejecución igual que el guion, y por el
  // mismo motivo: el ciclo que arranca el plan trae escrito dónde va la pieza
  // —lo decidió el hueco, con su porqué, y `content.social` escribió el texto
  // para ESA red y para ninguna otra—. Sin leerlo de aquí, la pieza del día
  // saldría a todos los canales conectados con el texto de uno solo.
  const pedidas = ctx.params['platforms'] ?? ctx.input['platforms']
  const plataformas = (Array.isArray(pedidas) ? (pedidas as unknown[]) : []).filter(
    (p): p is string => typeof p === 'string',
  )

  // Solo canales de ESTE proyecto y en estado utilizable. El aislamiento por
  // filas ya lo garantiza, pero la consulta lo dice igual: quien lea esto
  // después no debería tener que ir a mirar la política para saberlo.
  const canales = await ctx.db.run((sql) =>
    sql.query<{ id: string; platform: string }>(
      plataformas.length > 0
        ? `select id, platform from channels
            where status = 'connected' and platform = any($1::text[])`
        : `select id, platform from channels where status = 'connected'`,
      plataformas.length > 0 ? [plataformas] : [],
    ),
  )
  if (canales.length === 0) return VACIO_PLAN('el proyecto no tiene ningún canal conectado')

  // Las imágenes de un post o un carrusel, en orden. Las trae el ciclo del plan
  // cuando la pieza es de diseño y no de vídeo (`plan.pieza`).
  const crudos = ctx.params['assetIds'] ?? ctx.input['assetIds']
  const imagenes = (Array.isArray(crudos) ? (crudos as unknown[]) : []).filter(
    (v): v is string => typeof v === 'string' && pareceUuid(v),
  )

  const visibilidad = ['public', 'unlisted', 'private'].includes(String(ctx.params['visibility']))
    ? String(ctx.params['visibility'])
    : 'private'

  // Los archivos que salieron de ESTE guion, una sola vez para todos los
  // canales. Preguntarlo dentro del bucle sería la misma consulta repetida una
  // vez por plataforma para obtener exactamente la misma respuesta.
  const renders = await archivosDelGuion(ctx, guion.id)

  // Si esta pieza sale de un hueco del plan, ese hueco trae SU hora —«hora del
  // día en la zona del proyecto», migración `0015`— y aquí es donde por fin se
  // convierte en el instante real que hace que un envío SALGA a su hora
  // (RETOMAR §14, E1). Se busca por el mismo criterio que `marcarHuecoProgramado`
  // más abajo (`script_id` + `status = 'scripted'`): antes de esta consulta era
  // el único paso que sabía relacionar un guion con el hueco de donde salió.
  const hueco = await ctx.db.run((sql) =>
    sql.maybeOne<{ slot_on: string; hour: number | null }>(
      `select slot_on::text as slot_on, hour from content_plan_slots
        where script_id = $1 and status = 'scripted' limit 1`,
      [guion.id],
    ),
  )
  let scheduledFor: Date | null = null
  if (hueco && hueco.hour !== null) {
    const zona = await zonaHorariaDelProyecto(ctx)
    const instante = instanteUtc(hueco.slot_on, hueco.hour, zona)
    // Si la hora ya pasó —el plan se quedó atrás, o tardó en aprobarse— no se
    // programa para el pasado: se deja en null, que es exactamente "sale en
    // cuanto se apruebe", el mismo comportamiento que una pieza sin plan detrás.
    scheduledFor = instante.getTime() > Date.now() ? instante : null
  }

  let creadas = 0
  let conVideo = 0
  for (const canal of canales) {
    const copia = await ctx.db.run((sql) =>
      sql.maybeOne<{ title: string; description: string | null; hashtags: string[] }>(
        `select title, description, hashtags from social_copy
          where script_id = $1 and platform = $2`,
        [guion.id, canal.platform],
      ),
    )

    // Cuál de los archivos va a ESTA cuenta. Un 16:9 en TikTok y un 9:16 en el
    // canal de YouTube no son el mismo error, pero los dos son el vídeo
    // equivocado en el sitio equivocado.
    // Una pieza de imágenes no lleva vídeo: elegir uno sería mandar el render de
    // otra pieza del mismo guion.
    const elegido = imagenes.length > 0 ? null : elegirArchivo(renders, canal.platform)

    // La marca ata guion, canal y ejecución. Reejecutar el mismo run no crea un
    // envío nuevo: choca contra la restricción única y no hace nada.
    const marca = `${guion.id}:${canal.id}`
    const fila = await ctx.db.run((sql) =>
      sql.maybeOne<{ id: string }>(
        `insert into publications
           (project_id, channel_id, script_id, render_id, media_path, platform, title,
            description, hashtags, visibility, idempotency_key, state, run_id, asset_ids,
            scheduled_for)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'planned',$12,$13::uuid[],$14)
         on conflict (project_id, idempotency_key) do nothing
         returning id`,
        [
          ctx.scope.projectId,
          canal.id,
          guion.id,
          elegido?.id ?? null,
          elegido ? `objeto:${elegido.object_key}` : null,
          canal.platform,
          (copia?.title ?? guion.hook).slice(0, 300),
          copia?.description ?? null,
          copia?.hashtags ?? [],
          visibilidad,
          marca,
          // De qué ejecución salió este envío. La columna existía desde la
          // migración 0008 y no la rellenaba nadie; sin ella, la aprobación que
          // libera el envío —que sí guarda su `run_id`— no tiene forma de decir
          // QUÉ está a punto de soltar, y aprobar a ciegas es lo único que esta
          // pantalla existe para evitar.
          ctx.scope.runId,
          imagenes,
          scheduledFor,
        ],
      ),
    )
    if (fila) {
      creadas++
      if (elegido || imagenes.length > 0) conVideo++
    }
  }

  // Si esta pieza salió de un hueco del plan, el hueco se entera. Se hace aquí y
  // no en `plan.bind` porque cuando `bind` corre todavía no hay publicación
  // ninguna: es este paso el que la crea. Sin esto el calendario se quedaba
  // diciendo «guion escrito» para una pieza que ya estaba esperando el visto
  // bueno, y lo seguía diciendo después de publicarla.
  const slotId = await marcarHuecoProgramado(ctx, guion.id)

  // Un envío sin archivo no se esconde. El adaptador va a fallar con «este envío
  // no tiene ningún vídeo asociado» cuando le toque, y eso pasará minutos u
  // horas después; decirlo al planificar es decirlo cuando todavía se puede
  // hacer algo —renderizar— en vez de cuando ya solo queda mirar un error.
  const sinVideo = creadas - conVideo
  if (sinVideo > 0) {
    await ctx.emit({
      kind: 'publish.sin_video',
      severity: 'warn',
      summary:
        renders.length === 0
          ? `${sinVideo} envío(s) planificados sin vídeo: este guion no tiene ningún render terminado`
          : `${sinVideo} envío(s) planificados sin vídeo en un formato que su plataforma acepte`,
      data: { scriptId: guion.id, sinVideo, formatos: renders.map((r) => r.aspect) },
    })
  }

  return { publicaciones: creadas, motivo: null, scriptId: guion.id, slotId, conVideo, sinVideo }
}

const VACIO_PLAN = (motivo: string) => ({
  publicaciones: 0,
  motivo,
  scriptId: null,
  slotId: null,
  conVideo: 0,
  sinVideo: 0,
})

interface ArchivoRenderizado {
  id: string
  aspect: string
  object_key: string
}

/**
 * Los vídeos terminados que salieron de un guion.
 *
 * El enlace es `video_edls.script_id` (migración 0020). Antes de esa columna
 * esta consulta no se podía escribir: el guion y el vídeo existían en la misma
 * base sin nada que dijera que uno venía del otro, y por eso `media_path` se
 * quedaba a null en todos los envíos.
 *
 * Solo `done` y solo con objeto guardado (migración 0026): `output_path`
 * apunta a un disco que, en GitHub Actions, ya no existe cuando este paso
 * corre; un render a medias, fallido o sin objeto no es un vídeo disponible, y
 * apuntar a él dejaría el envío listo para subir un fichero que no existe.
 */
async function archivosDelGuion(
  ctx: Parameters<StepHandler>[0],
  scriptId: string,
): Promise<ArchivoRenderizado[]> {
  return await ctx.db.run((sql) =>
    sql.query<ArchivoRenderizado>(
      `select r.id, r.aspect, r.object_key
         from video_renders r
         join video_edls e on e.id = r.edl_id
        where e.script_id = $1 and r.status = 'done' and r.object_key is not null
        order by e.created_at desc, r.created_at desc`,
      [scriptId],
    ),
  )
}

/**
 * Cuál de los archivos va a esta plataforma.
 *
 * Se resuelve por formato y no por «el más reciente» a propósito. De un guion
 * salen varios montajes y de cada montaje varios formatos: coger el último
 * render sin mirar su forma es exactamente la manera de subir un vertical al
 * canal de YouTube y un horizontal a TikTok.
 */
function elegirArchivo(renders: ArchivoRenderizado[], platform: string): ArchivoRenderizado | null {
  if (renders.length === 0) return null
  const aspecto = aspectoParaPlataforma(
    platform,
    renders.map((r) => r.aspect),
  )
  if (!aspecto) return null
  // El orden de la consulta es «el montaje más nuevo primero», así que el
  // primero que coincida ya es el del timeline vigente.
  return renders.find((r) => r.aspect === aspecto) ?? null
}

// ---------------------------------------------------------------------------
// 2 · Enviar
// ---------------------------------------------------------------------------

export function createPublishSend(deps: PublishDeps): StepHandler {
  return async (ctx) => {
    // Una aprobación autoriza sólo los envíos de SU ejecución. Drenar todo el
    // proyecto permitiría que el permiso de A enviase también el borrador B.
    //
    // Una ejecución ajena sólo se puede reconciliar, nunca reenviar. Lo de una ejecución
    // CANCELADA no se toca. Ahí caen el rechazo, la aprobación caducada y el
    // paro global — las tres formas que tiene Alberto de decir que no. Sin este
    // filtro, decir que no a una pieza solo la aplazaba: como la lista va de más
    // antigua a más nueva, era la primera que salía con el siguiente sí.
    const pendientes = await ctx.db.run((sql) =>
      sql.query<FilaPublicacion>(
        `select p.id, p.run_id, p.channel_id, p.platform, p.title, p.description, p.hashtags,
                p.media_path, p.visibility, p.state, p.idempotency_key, p.attempts,
                p.scheduled_for, p.asset_ids
           from publications p
          where (p.run_id = $2 or (p.state = 'publishing' and exists (
            select 1 from approvals a join run_steps s on s.id=a.step_id
            where a.run_id=p.run_id and a.status='approved' and s.uses='publish.send'
          ))) and p.state in ('planned', 'approved', 'publishing')
            and (p.scheduled_for is null or p.scheduled_for <= now())
            and not exists (
              select 1 from runs r where r.id = p.run_id and r.status = 'cancelled'
            )
          order by p.created_at
          limit $1`,
        [Number(ctx.params['batch'] ?? 5), ctx.scope.runId],
      ),
    )
    if (pendientes.length === 0) {
      // "Nada pendiente" puede ser mentira: puede haber envíos aprobables
      // esperando una hora futura (`scheduled_for`), y hasta ahora nada volvía
      // a mirar este paso cuando esa hora llegaba —la pieza se quedaba
      // esperando para siempre en cuanto la aprobación la soltaba aquí
      // (RETOMAR §14, E1)—. Se busca el más próximo y se aplaza el TRABAJO
      // hasta entonces con `ctx.deferUntil`: nada se marca como terminado, y no
      // hace falta ningún bucle de espera activa porque `run_after` es
      // exactamente lo que ya vigila el reloj de producción.
      const proximo = await ctx.db.run((sql) =>
        sql.maybeOne<{ scheduled_for: Date }>(
          `select p.scheduled_for
             from publications p
            where p.run_id = $1 and p.state in ('planned', 'approved', 'publishing')
              and p.scheduled_for is not null and p.scheduled_for > now()
              and not exists (
                select 1 from runs r where r.id = p.run_id and r.status = 'cancelled'
              )
            order by p.scheduled_for
            limit 1`,
          [ctx.scope.runId],
        ),
      )
      if (proximo) {
        ctx.deferUntil(proximo.scheduled_for)
        return {
          enviadas: 0,
          revisar: 0,
          procesando: 0,
          fallos: [] as string[],
          motivo: `nada que enviar todavía: lo próximo sale a las ${proximo.scheduled_for.toISOString()}`,
        }
      }
      return {
        enviadas: 0,
        revisar: 0,
        procesando: 0,
        fallos: [] as string[],
        motivo: 'nada pendiente',
      }
    }

    let enviadas = 0
    let revisar = 0
    let procesando = 0
    const fallos: string[] = []

    for (const pub of pendientes) {
      if (ctx.signal.aborted) break
      const resultado = await enviarUna(ctx, deps, pub)
      if (resultado === 'enviada') enviadas++
      else if (resultado === 'revisar') revisar++
      else if (resultado === 'procesando') procesando++
      else fallos.push(resultado)
    }

    // Algo quedó a medio procesar en la plataforma: el paso se aplaza en vez
    // de terminar, igual que con `scheduled_for`. Sin esto, con `retries: 0`,
    // el Reel se quedaba «publicando» hasta que el mantenimiento lo recogiera
    // horas después. El reloj vuelve a mirar en su siguiente latido.
    if (procesando > 0) ctx.deferUntil(new Date(Date.now() + ESPERA_PROCESADO_MS))

    // Un lote puede mezclar fechas o superar batch. No terminar dejando piezas olvidadas.
    const restante = await ctx.db.run((sql) =>
      sql.maybeOne<{ cuando: Date }>(
        `select coalesce(scheduled_for,now()) as cuando from publications
       where run_id=$1 and state in ('planned','approved')
       order by scheduled_for nulls first limit 1`,
        [ctx.scope.runId],
      ),
    )
    if (restante) ctx.deferUntil(new Date(Math.max(Date.now() + 1000, restante.cuando.getTime())))

    return { enviadas, revisar, procesando, fallos, motivo: null }
  }
}

/** Cuánto aplazar el envío mientras la plataforma procesa un vídeo. */
const ESPERA_PROCESADO_MS = 3 * 60_000

type Desenlace = 'enviada' | 'revisar' | 'procesando' | string

async function enviarUna(
  ctx: Parameters<StepHandler>[0],
  deps: PublishDeps,
  pub: FilaPublicacion,
): Promise<Desenlace> {
  const canal = await ctx.db.run((sql) =>
    sql.maybeOne<{ external_account_id: string; handle: string | null; status: string }>(
      `select external_account_id, handle, status from channels where id = $1`,
      [pub.channel_id],
    ),
  )
  // Que el canal no aparezca DENTRO del alcance del proyecto es exactamente lo
  // que debe pasar si pertenece a otro. No se distingue de "no existe", y no
  // hace falta distinguirlo: las dos cosas paran el envío.
  if (!canal) {
    return await marcarFallo(ctx, pub, 'el canal no pertenece a este proyecto o no existe')
  }
  if (canal.status !== 'connected') {
    return await marcarFallo(ctx, pub, `el canal está ${canal.status}`)
  }

  const publisher = await buscarPublisher(ctx, deps, pub.platform, canal.external_account_id)
  if (!publisher) return await marcarFallo(ctx, pub, `sin adaptador para ${pub.platform}`)

  const disponible = await publisher.isAvailable()
  if (!disponible.ok) {
    return await marcarFallo(ctx, pub, disponible.reason ?? 'plataforma no disponible')
  }

  // Se pregunta a la plataforma quién es, en CADA envío. Un token reasignado
  // sin que nadie lo note publicaría el contenido de una marca en el canal de
  // otra, y eso no se descubre releyendo lo que tenemos guardado.
  const quien = await verificarCuenta(publisher, canal.external_account_id)
  if (!quien.ok) {
    await ctx.emit({
      kind: 'publish.account_mismatch',
      severity: 'error',
      summary: `Envío abortado: ${quien.motivo}`,
      data: { publicationId: pub.id, platform: pub.platform },
    })
    return await marcarFallo(ctx, pub, quien.motivo)
  }

  // Un envío que se quedó en vuelo no se repite a ciegas. Publicar dos veces
  // es peor que no publicar, así que si no se puede averiguar qué pasó, se
  // para y se pregunta.
  if (pub.state === 'publishing') {
    const veredicto = await decidirReintento(publisher, pub.idempotency_key)
    if (veredicto.accion === 'ya_publicado') {
      await marcarPublicada(ctx, pub, veredicto.resultado.externalId, veredicto.resultado.url)
      return 'enviada'
    }
    if (veredicto.accion === 'preguntar') {
      await ctx.db.run((sql) =>
        sql.query(`update publications set state = 'needs_review', last_error = $2 where id = $1`, [
          pub.id,
          JSON.stringify({ motivo: veredicto.motivo }),
        ]),
      )
      await ctx.emit({
        kind: 'publish.needs_review',
        severity: 'warn',
        summary: `Un envío quedó en el aire y no se puede saber si llegó: ${veredicto.motivo}`,
        data: { publicationId: pub.id, platform: pub.platform },
      })
      return 'revisar'
    }
    if (pub.run_id !== ctx.scope.runId) {
      await ctx.db.run((sql) =>
        sql.query(
          `update publications set state='needs_review',last_error=$2 where id=$1 and state='publishing'`,
          [
            pub.id,
            JSON.stringify({
              motivo:
                'No llegó el intento anterior. Revisa su ejecución antes de autorizar un nuevo envío',
            }),
          ],
        ),
      )
      return 'revisar'
    }
  }

  // El estado se mueve ANTES de tocar la red. Si el proceso muere durante el
  // envío, la fila ya dice "esto estaba en vuelo" y el siguiente intento sabrá
  // que tiene que reconciliar en vez de reenviar.
  const tomada = await ctx.db.run((sql) =>
    sql.maybeOne<{ id: string }>(
      `update publications p set state = 'publishing', attempts = attempts + 1
       where p.id = $1 and p.state=$2 and p.run_id=$3
       and (p.scheduled_for is null or p.scheduled_for<=now())
       and not exists(select 1 from runs r where r.id=p.run_id and (r.status='cancelled' or r.cancel_requested))
       returning p.id`,
      [pub.id, pub.state, ctx.scope.runId],
    ),
  )
  if (!tomada) return 'revisar'

  // Las imágenes de un post o un carrusel, firmadas justo ahora: la firma
  // caduca en una hora, y firmarlas al planificar dejaría envíos que se
  // aprueban al día siguiente apuntando a URLs muertas.
  let imagenes: string[] = []
  const ids = pub.asset_ids ?? []
  if (ids.length > 0) {
    const firmadas = await imagenesFirmadas(ctx, deps, ids)
    if (typeof firmadas === 'string') return await marcarFallo(ctx, pub, firmadas)
    imagenes = firmadas
  }

  // El vídeo, firmado igual, para la plataforma que no acepta que se le suba
  // sino que lo va a buscar ella (Reels de Instagram, vídeo de Facebook).
  // YouTube no entra aquí: a esa sube los bytes con `ArchivoLocal`, y firmarle
  // una URL que nunca usa sería trabajo tirado.
  let videoUrl: string | undefined
  if (
    pub.media_path?.startsWith(PREFIJO_OBJETO) &&
    PLATAFORMAS_CON_URL_DE_VIDEO.has(pub.platform)
  ) {
    const firmada = videoUrlFirmada(ctx, deps, pub.media_path)
    if (!firmada.ok) return await marcarFallo(ctx, pub, firmada.motivo)
    videoUrl = firmada.url
  }

  try {
    const res = await publisher.publish({
      idempotencyKey: pub.idempotency_key,
      title: pub.title,
      description: componerDescripcion(pub.description, pub.hashtags),
      hashtags: pub.hashtags,
      mediaPath: pub.media_path,
      ...(imagenes.length > 0 ? { imagenes } : {}),
      ...(videoUrl ? { videoUrl } : {}),
      visibility: pub.visibility,
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    })
    await marcarPublicada(ctx, pub, res.externalId, res.url)
    await ctx.emit({
      kind: 'publish.published',
      severity: 'info',
      summary: `Publicado en ${pub.platform}: ${pub.title}`,
      data: { publicationId: pub.id, externalId: res.externalId, url: res.url ?? null },
    })
    return 'enviada'
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    // Se deja en 'publishing', NO en 'failed'. Un error de red no dice si la
    // petición llegó, y bajarlo a 'failed' invitaría a reenviar sin comprobar.
    await ctx.db.run((sql) =>
      sql.query(`update publications set last_error = $2 where id = $1`, [
        pub.id,
        JSON.stringify({ motivo: msg }),
      ]),
    )
    // La plataforma sigue procesando lo que ya se le mandó (un Reel tarda
    // minutos). No es un fallo: es «vuelve luego», y quien vuelva preguntará
    // por el mismo contenedor, que ya está apuntado en la memoria de subida.
    if (
      err instanceof ContentOsError &&
      err.class === 'retryable' &&
      err.retryAfterMs !== null &&
      err.detail?.['contenedor']
    ) {
      return 'procesando'
    }
    return msg
  }
}

async function marcarPublicada(
  ctx: Parameters<StepHandler>[0],
  pub: FilaPublicacion,
  externalId: string,
  url: string | null | undefined,
): Promise<void> {
  await ctx.db.run((sql) =>
    sql.query(
      `update publications
          set state = 'published', external_id = $2, external_url = $3,
              published_at = now(), last_error = null
        where id = $1`,
      [pub.id, externalId, url ?? null],
    ),
  )
  await marcarHuecoPublicado(ctx, pub.id)
}

async function marcarFallo(
  ctx: Parameters<StepHandler>[0],
  pub: FilaPublicacion,
  motivo: string,
): Promise<string> {
  await ctx.db.run((sql) =>
    sql.query(`update publications set state = 'failed', last_error = $2 where id = $1`, [
      pub.id,
      JSON.stringify({ motivo }),
    ]),
  )
  return motivo
}

// ---------------------------------------------------------------------------
// 3 · Reconciliar lo que quedó en el aire
// ---------------------------------------------------------------------------

/**
 * Cierra los envíos que se quedaron a medias.
 *
 * Va en el mantenimiento periódico y no en el propio workflow de publicación
 * porque el caso que resuelve es justamente aquel en el que ese workflow murió
 * sin llegar al final. Un mecanismo de recuperación que vive dentro de lo que
 * puede morir no recupera nada.
 */
export function createPublishReconcile(deps: PublishDeps): StepHandler {
  return async (ctx) => {
    // Antes de mirar lo que quedó en el aire, se recoge lo que quedó en tierra:
    // envíos escritos por una ejecución que después se canceló. `publish.send`
    // ya no los mira, así que no van a salir; lo que falta es que la fila y el
    // calendario lo digan, en vez de enseñar «en cola para salir» para siempre.
    const descartados = await ctx.db.run((sql) => cancelarEnviosHuerfanos(sql))
    if (descartados > 0) {
      await ctx.emit({
        kind: 'publish.cancelled',
        severity: 'info',
        summary: `${descartados} envío(s) descartados: su ejecución se canceló`,
        data: { descartados },
      })
    }

    const minutos = Number(ctx.params['staleMinutes'] ?? 10)
    const colgadas = await ctx.db.run((sql) =>
      sql.query<{ id: string; platform: string; idempotency_key: string }>(
        `select id, platform, idempotency_key from publications
          where state = 'publishing'
            and created_at < now() - make_interval(mins => $1::int)
          limit 20`,
        [minutos],
      ),
    )
    if (colgadas.length === 0) return { revisadas: 0, cerradas: 0, aRevisar: 0, descartados }

    let cerradas = 0
    let aRevisar = 0

    for (const fila of colgadas) {
      const publisher = await buscarPublisher(ctx, deps, fila.platform)
      if (!publisher) continue

      const veredicto = await decidirReintento(publisher, fila.idempotency_key)
      if (veredicto.accion === 'ya_publicado') {
        await ctx.db.run((sql) =>
          sql.query(
            `update publications
                set state = 'published', external_id = $2, external_url = $3,
                    published_at = coalesce(published_at, now())
              where id = $1`,
            [fila.id, veredicto.resultado.externalId, veredicto.resultado.url ?? null],
          ),
        )
        // El hueco del plan también se cierra por aquí. Un envío que se quedó en
        // el aire y resultó haber llegado está publicado igual, y el calendario
        // que lo enseñara «en cola» estaría contando el fallo, no el resultado.
        await marcarHuecoPublicado(ctx, fila.id)
        cerradas++
      } else if (veredicto.accion === 'reenviar') {
        // Se sabe que NO llegó: se devuelve a la cola para que salga otra vez.
        await ctx.db.run((sql) =>
          sql.query(`update publications set state = 'approved' where id = $1`, [fila.id]),
        )
      } else {
        await ctx.db.run((sql) =>
          sql.query(
            `update publications set state = 'needs_review', last_error = $2 where id = $1`,
            [fila.id, JSON.stringify({ motivo: veredicto.motivo })],
          ),
        )
        aRevisar++
      }
    }

    if (aRevisar > 0) {
      await ctx.emit({
        kind: 'publish.needs_review',
        severity: 'warn',
        summary: `${aRevisar} envío(s) quedaron en el aire sin poder confirmarse`,
        data: { aRevisar },
      })
    }
    return { revisadas: colgadas.length, cerradas, aRevisar, descartados }
  }
}

/**
 * La URL firmada del vídeo de `media_path`, para la plataforma que lo
 * descarga en vez de que se le suba. Mismo `deps.urlDeMedio` que las
 * imágenes, misma caducidad de una hora, firmada aquí y no al planificar por
 * el mismo motivo: un envío aprobado al día siguiente no puede apuntar a una
 * URL que ya caducó.
 */
function videoUrlFirmada(
  ctx: Parameters<StepHandler>[0],
  deps: PublishDeps,
  mediaPath: string,
): { ok: true; url: string } | { ok: false; motivo: string } {
  if (!deps.urlDeMedio)
    return { ok: false, motivo: 'este proceso no sabe firmar URLs de la biblioteca' }
  const key = mediaPath.slice(PREFIJO_OBJETO.length)
  const url = deps.urlDeMedio(ctx.scope.projectId, key)
  if (!url) {
    return {
      ok: false,
      motivo: 'no se pudo firmar la URL del vídeo (falta CONTENTOS_URL o la clave maestra)',
    }
  }
  return { ok: true, url }
}

/**
 * Las URLs firmadas de las imágenes de un envío, en su orden. Un texto si no se
 * puede: sin firma no hay URL que dar, y mandar un envío sin sus imágenes sería
 * publicar un pie de foto suelto.
 */
async function imagenesFirmadas(
  ctx: Parameters<StepHandler>[0],
  deps: PublishDeps,
  ids: readonly string[],
): Promise<string[] | string> {
  if (!deps.urlDeMedio) return 'este proceso no sabe firmar URLs de la biblioteca'
  const filas = await ctx.db.run((sql) =>
    sql.query<{ id: string; storage_key: string | null }>(
      `select id, storage_key from assets where id = any($1::uuid[])`,
      [ids],
    ),
  )
  const clave = new Map(filas.map((f) => [f.id, f.storage_key]))
  const urls: string[] = []
  for (const id of ids) {
    const key = clave.get(id)
    if (!key) return `la imagen ${id} ya no está en la biblioteca`
    const url = deps.urlDeMedio(ctx.scope.projectId, key)
    if (!url)
      return 'no se pudo firmar la URL de la imagen (falta CONTENTOS_URL o la clave maestra)'
    urls.push(url)
  }
  return urls
}
