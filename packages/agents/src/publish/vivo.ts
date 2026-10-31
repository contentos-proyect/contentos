import type { ScopedDb, StepHandler } from '@contentos/engine'
import { ContentOsError } from '@contentos/core'
import { leerObjeto } from '@contentos/db'
import {
  archivoEnDisco,
  FacebookPagePublisher,
  InstagramPublisher,
  NoConectado,
  YouTubePublisher,
  type ArchivoLocal,
  type MemoriaDeSubida,
  type Publisher,
  type SesionDeSubida,
} from '@contentos/publish'
import { paraNinosDelProyecto } from '../config-proyecto'
import { leerCredencial } from '../credenciales'
import { accesoGoogle } from '../google/acceso'

/** El prefijo con el que `publish.plan` marca un vídeo guardado como objeto. */
const PREFIJO_OBJETO = 'objeto:'

/**
 * Los destinos que no se pueden armar en el arranque.
 *
 * `buildPublishStack` monta los publicadores con lo que hay en el entorno, y
 * eso alcanza para el ensayo y para los declarados-sin-conectar. No alcanza
 * para uno real: la credencial de YouTube es **del proyecto**, vive cifrada en
 * la base y se renueva sobre la marcha. Un publicador construido al arrancar el
 * proceso no tiene ni proyecto ni transacción con la que leerla.
 *
 * De ahí esta fábrica: el publicador real se arma DENTRO del paso, que es el
 * único sitio donde existen las dos cosas. Lo que no cambia es el puerto —desde
 * fuera sigue siendo un `Publisher` y nadie más se entera— ni el orden de
 * preferencia: primero lo vivo, y si no hay, lo declarado, que al menos explica
 * qué le falta.
 */

type Ctx = Parameters<StepHandler>[0]

/**
 * `cuenta` es el id de la cuenta EN la plataforma, el del canal al que va el
 * envío. YouTube no lo necesita —publica en el canal del token—, pero una
 * cuenta de Meta puede tener varias cuentas de Instagram detrás, y elegir una
 * al azar sería publicar en la tienda equivocada.
 */
export type FabricaEnVivo = (
  ctx: Ctx,
  platform: string,
  cuenta?: string,
) => Promise<Publisher | null>

/**
 * Las plataformas para las que YA existe un adaptador real.
 *
 * Es la misma lista que decide `fabricaEnVivo`, escrita aparte porque hace
 * falta saberla también cuando la fábrica no existe. Añadir una plataforma sin
 * añadirla aquí no rompe nada, solo devuelve el mensaje de antes; es la única
 * fila de este fichero que hay que tocar dos veces.
 */
const CON_ADAPTADOR = new Set(['youtube', 'instagram', 'facebook'])

/**
 * Lo que se responde cuando hay adaptador pero no hay pestillo.
 *
 * Dice la verdad completa a propósito. La cuenta puede estar perfectamente
 * conectada —acabas de conectarla— y aun así no se publica, porque encender el
 * envío real es una decisión aparte de conectar la cuenta (ADR-0013).
 */
const MOTIVO_ENSAYO =
  'el sistema está en modo ensayo: falta PUBLISH_LIVE=true en el entorno. ' +
  'La cuenta puede estar conectada y aun así no se envía nada'

/**
 * Quién atiende esta plataforma: el adaptador real si lo hay, el declarado si no.
 *
 * Un fallo al construir el vivo NO deja el envío sin destino: cae en el
 * declarado, que responde «no disponible» con su motivo. Publicar de menos es
 * recuperable; publicar por un camino a medio construir, no.
 *
 * El caso raro que justifica la rama del medio: sin pestillo, una plataforma que
 * SÍ tiene adaptador no puede contestar «falta conectar la cuenta». Puede estar
 * conectada. Antes contestaba eso —el motivo salía de la tabla del arranque, que
 * no ve credenciales—, y quien acabara de conectar YouTube leería que no lo ha
 * conectado, se iría a conectarlo otra vez, y volvería a leer lo mismo. Un
 * diagnóstico que manda a arreglar lo que no está roto cuesta más que no decir
 * nada.
 */
export async function resolverPublisher(
  publishers: readonly Publisher[],
  enVivo: FabricaEnVivo | undefined,
  ctx: Ctx,
  platform: string,
  cuenta?: string,
): Promise<Publisher | null> {
  if (enVivo) {
    const vivo = await enVivo(ctx, platform, cuenta).catch(() => null)
    if (vivo) return vivo
  } else if (CON_ADAPTADOR.has(platform)) {
    return new NoConectado(platform, MOTIVO_ENSAYO)
  }
  return publishers.find((p) => p.platform === platform) ?? null
}

/**
 * Dónde se apunta la sesión de subida: en la propia fila del envío.
 *
 * No hace falta una tabla aparte. La marca de idempotencia ya es única por
 * proyecto y ya identifica la fila, así que la prueba de la subida vive pegada
 * a lo que prueba y desaparece con ella si el envío se borra.
 */
export function memoriaEnPublicaciones(db: ScopedDb): MemoriaDeSubida {
  return {
    async recordar(key, sesion) {
      await db.run((sql) =>
        sql.query(`update publications set upload_session = $2::jsonb where idempotency_key = $1`, [
          key,
          JSON.stringify(sesion),
        ]),
      )
    },
    async recuperar(key) {
      const fila = await db.run((sql) =>
        sql.maybeOne<{ upload_session: unknown }>(
          `select upload_session from publications where idempotency_key = $1`,
          [key],
        ),
      )
      return comoSesion(fila?.upload_session)
    },
  }
}

/**
 * El vídeo a subir puede vivir en dos sitios, y `req.mediaPath` no dice cuál
 * sin mirarlo: `objeto:<key>` es un vídeo guardado en la tabla `objects` de
 * este proyecto (migración 0026, la única forma de que sobreviva a un runner
 * de GitHub Actions que borra su disco); cualquier otra ruta sigue siendo un
 * fichero de verdad —el caso de quien corre el worker en su máquina, con
 * disco propio que no desaparece—. `YouTubePublisher` solo sabe de rutas; esta
 * es la puerta que traduce una de esas dos cosas a la otra.
 */
export function archivoDeObjetos(db: ScopedDb): ArchivoLocal {
  async function leer(ruta: string) {
    const key = ruta.slice(PREFIJO_OBJETO.length)
    const objeto = await db.run((sql) => leerObjeto(sql, key))
    if (!objeto) {
      throw new ContentOsError(`El objeto ${key} no existe: no hay nada que subir`, {
        class: 'terminal',
      })
    }
    return objeto
  }

  return {
    async bytes(ruta) {
      if (!ruta.startsWith(PREFIJO_OBJETO)) return await archivoEnDisco.bytes(ruta)
      return (await leer(ruta)).bytes
    },
    async cuerpo(ruta) {
      if (!ruta.startsWith(PREFIJO_OBJETO)) return await archivoEnDisco.cuerpo(ruta)
      const objeto = await leer(ruta)
      // A diferencia del disco, el objeto ya está entero en memoria —por
      // definición cabe en 8 MB (migración 0016)— así que no hace falta
      // ningún truco de streaming para mandarlo.
      // Copia a un `Uint8Array` con su propio `ArrayBuffer`: un `Buffer` puede
      // apoyarse en memoria compartida y, con los tipos DOM de apps/web, no
      // cuenta como cuerpo de `fetch` válido.
      const copia = new Uint8Array(objeto.body.byteLength)
      copia.set(objeto.body)
      return copia
    },
  }
}

/** `jsonb` llega como objeto o como texto según el conductor; se aceptan los dos. */
function comoSesion(valor: unknown): SesionDeSubida | null {
  let dato = valor
  if (typeof dato === 'string') {
    try {
      dato = JSON.parse(dato)
    } catch {
      return null
    }
  }
  if (!dato || typeof dato !== 'object') return null
  const { uri, bytes } = dato as { uri?: unknown; bytes?: unknown }
  return typeof uri === 'string' && typeof bytes === 'number' ? { uri, bytes } : null
}

/**
 * La fábrica de publicadores reales.
 *
 * Solo se llama si `PUBLISH_LIVE` está puesto: el pestillo es el mismo patrón
 * de siempre —tener la credencial no basta— porque el estreno de lo único
 * irreversible del sistema no debería depender de que alguien recuerde que
 * conectó una cuenta hace tres semanas.
 */
export function fabricaEnVivo(env: Record<string, string | undefined>): FabricaEnVivo {
  const categoryId = env['YOUTUBE_CATEGORY_ID']
  const declarado = env['YOUTUBE_CONTENIDO_SINTETICO']
  const sintetico = declarado === 'true' ? true : declarado === 'false' ? false : undefined

  return async (ctx, platform, cuenta) => {
    if (platform === 'instagram') return await instagramEnVivo(ctx, cuenta)
    if (platform === 'facebook') return await facebookEnVivo(ctx, cuenta)
    if (platform !== 'youtube') return null
    const paraNinos = await paraNinosDelProyecto(ctx)
    return new YouTubePublisher({
      // Perezoso a propósito: construir el publicador no debe costar una
      // renovación de token, y `isAvailable` es quien pregunta si se puede.
      acceso: () => accesoGoogle(ctx.db, ctx.scope.projectId, env, ctx.signal),
      memoria: memoriaEnPublicaciones(ctx.db),
      archivo: archivoDeObjetos(ctx.db),
      ...(categoryId ? { categoryId } : {}),
      ...(sintetico === undefined ? {} : { sintetico }),
      ...(paraNinos ? { paraNinos } : {}),
    })
  }
}

/**
 * Instagram necesita saber a QUÉ cuenta profesional publica. Si el envío la
 * trae, esa; si no —la medición pregunta por plataforma—, la única conectada.
 * Con varias y sin decir cuál, no se elige: se devuelve `null` y manda el
 * declarado, que explica qué falta.
 */
async function instagramEnVivo(ctx: Ctx, cuenta?: string): Promise<Publisher | null> {
  let igUserId = cuenta ?? null
  if (!igUserId) {
    const canales = await ctx.db.run((sql) =>
      sql.query<{ external_account_id: string }>(
        `select external_account_id from channels
          where platform = 'instagram' and status = 'connected'`,
      ),
    )
    if (canales.length !== 1) return null
    igUserId = canales[0]!.external_account_id
  }
  return new InstagramPublisher({
    igUserId,
    acceso: () => tokenDeMeta(ctx, 'instagram'),
    memoria: memoriaEnPublicaciones(ctx.db),
  })
}

/**
 * Facebook necesita saber a QUÉ página publica igual que Instagram necesita
 * saber a qué cuenta, y por el mismo motivo se resuelve igual: la del envío si
 * la trae, la única conectada si no.
 *
 * La diferencia es el token: la API de páginas no acepta el token DEL USUARIO
 * de Meta que guarda `credentials`, pide el token DE LA PÁGINA. Ese no se
 * guarda en ningún sitio —cambia si la página revoca y volver a pedirlo cuesta
 * una llamada barata—, así que se pide a `/me/accounts` en cada envío con el
 * token de usuario y se busca ahí la página. Es la misma llamada que hace
 * `canalesDeFacebook` al descubrir canales; aquí se repite porque un paso de
 * publicación no tiene forma de reutilizar lo que preguntó otro.
 */
async function facebookEnVivo(ctx: Ctx, cuenta?: string): Promise<Publisher | null> {
  let pageId = cuenta ?? null
  if (!pageId) {
    const canales = await ctx.db.run((sql) =>
      sql.query<{ external_account_id: string }>(
        `select external_account_id from channels
          where platform = 'facebook' and status = 'connected'`,
      ),
    )
    if (canales.length !== 1) return null
    pageId = canales[0]!.external_account_id
  }
  const pagina = pageId
  return new FacebookPagePublisher({
    pageId: pagina,
    acceso: () => tokenDePagina(ctx, pagina),
    memoria: memoriaEnPublicaciones(ctx.db),
  })
}

/**
 * El token de usuario de Meta del proyecto: lo que piden Instagram (publicar,
 * medir, leer y contestar comentarios) y el paso previo al token de página.
 */
export async function tokenDeMeta(ctx: Ctx, provider: 'instagram' | 'facebook'): Promise<string> {
  const cred = await leerCredencial(ctx.db, ctx.scope.projectId, 'meta')
  if (!cred?.accessToken) {
    throw new ContentOsError(
      'No hay ninguna cuenta de Meta conectada en este proyecto. Conéctala en «Conexiones».',
      { class: 'needs_auth', provider },
    )
  }
  return cred.accessToken
}

/**
 * El token DE LA PÁGINA de Facebook, pedido a `/me/accounts` con el de usuario
 * (ver `facebookEnVivo`). Lo usan publicar y contestar comentarios.
 */
export async function tokenDePagina(ctx: Ctx, pageId: string): Promise<string> {
  const token = await tokenDeMeta(ctx, 'facebook')
  const res = await fetch(
    `https://graph.facebook.com/v21.0/me/accounts?fields=id,access_token&limit=50`,
    { headers: { Authorization: `Bearer ${token}` }, signal: ctx.signal },
  )
  const cuerpo = (await res.json().catch(() => ({}))) as {
    data?: { id?: string; access_token?: string }[]
    error?: { message?: string }
  }
  const pagina = cuerpo.data?.find((p) => p.id === pageId)
  if (!res.ok || !pagina?.access_token) {
    throw new ContentOsError(
      `No se pudo conseguir el token de la página de Facebook${
        cuerpo.error?.message ? `: ${cuerpo.error.message}` : ''
      }`,
      { class: 'needs_auth', provider: 'facebook' },
    )
  }
  return pagina.access_token
}
