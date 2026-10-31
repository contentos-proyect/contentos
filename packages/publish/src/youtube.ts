import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { ContentOsError } from '@contentos/core'
import type {
  Availability,
  Cuenta,
  Metricas,
  PublishRequest,
  PublishResult,
  Publisher,
} from './ports'

/**
 * YouTube Data API v3, a mano y con lo justo.
 *
 * Sin `googleapis`, por el mismo motivo que el cliente de Drive: de esa API se
 * usan tres llamadas y el paquete oficial son decenas de megas de clientes
 * generados para doscientas.
 *
 * Todo lo que hay aquí está verificado contra la documentación oficial vigente
 * (developers.google.com/youtube/v3, 13/09/2026), no contra la memoria:
 *
 *   · subir     → POST /upload/youtube/v3/videos?uploadType=resumable&part=snippet,status
 *                 y luego PUT a la URI que devuelve en `Location`
 *   · reanudar  → PUT a esa misma URI con `Content-Range: bytes * / total`
 *   · quién soy → GET /youtube/v3/channels?part=id,snippet&mine=true
 *   · métricas  → GET /youtube/v3/videos?part=statistics&id=…
 *
 * **La parte que importa de verdad es `findByIdempotency`** ([ADR-0021]). YouTube
 * no tiene claves de idempotencia, así que la tentación es devolver `null` —"no
 * llegó, reenvía"— y eso es exactamente el bug que aquel ADR existe para
 * impedir. Lo que sí tiene es el protocolo reanudable: una sesión de subida es
 * consultable y responde con certeza «he recibido N bytes de M» o «esto ya está
 * terminado, aquí tienes el vídeo». Esa sesión es la prueba, y por eso se
 * **guarda antes de mandar un solo byte**.
 *
 * De ahí salen las tres respuestas, cada una con su demostración:
 *
 * | Lo que se sabe                        | Se devuelve | Por qué se puede afirmar          |
 * | ------------------------------------- | ----------- | --------------------------------- |
 * | No hay sesión guardada                | `null`      | ver abajo                         |
 * | La sesión dice 308 (incompleta)       | `null`      | lo dice YouTube, no nosotros      |
 * | La sesión dice 200/201 (terminada)    | resultado   | trae el vídeo en el cuerpo        |
 * | La sesión ya no existe (404/410)      | `undefined` | no se puede saber                 |
 *
 * **Por qué «no hay sesión guardada» es `null` y no `undefined`.** El envío se
 * escribe en la base como `publishing` ANTES de tocar la red, y la sesión se
 * guarda ANTES de subir bytes. Si el proceso muere en cualquier punto anterior
 * a ese guardado, lo más que ha pasado es que exista una sesión abierta en
 * Google con cero bytes dentro — y un vídeo solo nace cuando la subida
 * TERMINA. O sea: sin sesión guardada, no hay vídeo. No es una suposición
 * cómoda, es el orden de las escrituras.
 */

const API = 'https://www.googleapis.com/youtube/v3'
const SUBIDA = 'https://www.googleapis.com/upload/youtube/v3/videos'

/** Verificados en support.google.com/youtube/answer/57404 (13/09/2026). */
const MAX_TITULO = 100
const MAX_DESCRIPCION = 5000

/**
 * «Gente y blogs»: la categoría genérica de YouTube.
 *
 * `snippet.categoryId` va en la subida porque sin él la API rechaza el envío, y
 * elegir la categoría de una marca es una decisión de negocio que no me
 * corresponde. La neutral es el punto de partida; se cambia por configuración
 * sin tocar código.
 */
const CATEGORIA_NEUTRA = '22'

/** Lo que hace falta recordar de una subida para poder preguntar por ella. */
export interface SesionDeSubida {
  /** La URI reanudable que devolvió Google en `Location`. */
  uri: string
  /** Tamaño total del archivo: la consulta de estado lo exige. */
  bytes: number
}

/**
 * Dónde se apunta la sesión.
 *
 * Es un puerto y no una tabla porque este paquete no sabe de bases de datos, y
 * porque la prueba de que el mecanismo funciona no debería necesitar una.
 */
export interface MemoriaDeSubida {
  recordar(key: string, sesion: SesionDeSubida): Promise<void>
  recuperar(key: string): Promise<SesionDeSubida | null>
}

/**
 * Lo que `fetch` acepta como cuerpo.
 *
 * Derivado del propio `fetch` en vez de nombrar `BodyInit` a pelo: ese nombre
 * global solo existe si el paquete que compila incluye la librería del
 * navegador, y este se consume desde uno que no la incluye. Derivarlo vale en
 * los dos y no obliga a cambiar la configuración de nadie.
 */
export type CuerpoDeSubida = NonNullable<RequestInit['body']>

/** El archivo a subir. Puerto para poder probar sin tocar el disco. */
export interface ArchivoLocal {
  bytes(ruta: string): Promise<number>
  cuerpo(ruta: string): Promise<CuerpoDeSubida>
}

/**
 * Lee del disco en streaming.
 *
 * Nunca `readFile`: el caso que justifica todo esto es el vídeo largo, y cargar
 * medio giga en memoria para mandarlo es la forma más rápida de tumbar el
 * worker.
 */
export const archivoEnDisco: ArchivoLocal = {
  async bytes(ruta) {
    return (await stat(ruta)).size
  },
  async cuerpo(ruta) {
    return Readable.toWeb(createReadStream(ruta)) as unknown as CuerpoDeSubida
  },
}

export interface OpcionesYouTube {
  /** Devuelve un token válido AHORA. Renovarlo es cosa de quien lo provee. */
  acceso: () => Promise<string>
  memoria: MemoriaDeSubida
  /** Categoría de YouTube. Por defecto, la neutra. */
  categoryId?: string | undefined
  /**
   * Declaración de contenido alterado o sintético (`status.containsSyntheticMedia`).
   *
   * Es opcional en la API y **no se rellena sola**: un vídeo que este sistema
   * compone a partir de imágenes generadas y uno que Alberto grabó con una
   * cámara y solo pasó por aquí para montarse no son la misma declaración, y
   * decidirlo por él sería decidir sobre su canal. Sin valor, el campo no
   * viaja y manda lo que tenga configurado el canal.
   */
  sintetico?: boolean | undefined
  /**
   * Contenido para niños. Declararlo es obligación legal del canal (COPPA), no
   * una opción: cambia anuncios, comentarios y a quién se le recomienda. Sale de
   * la ficha del proyecto; sin valor, el campo no viaja y manda el canal.
   */
  paraNinos?: boolean | undefined
  fetchImpl?: typeof fetch
  archivo?: ArchivoLocal
}

interface RespuestaVideo {
  id?: string
  status?: { privacyStatus?: string; uploadStatus?: string }
  statistics?: Record<string, unknown>
}

export function comoError(
  status: number,
  cuerpo: string,
  retryAfter: string | null,
): ContentOsError {
  const detalle = { muestra: cuerpo.slice(0, 300) }
  if (status === 401) {
    return new ContentOsError(
      'YouTube rechazó el token (401). Vuelve a conectar la cuenta de Google en «Conexiones».',
      { class: 'needs_auth', provider: 'youtube', status, detail: detalle },
    )
  }
  if (status === 403) {
    // Los tres 403 de YouTube se parecen y significan cosas opuestas: uno se
    // arregla reconectando, otro esperando a mañana, y el tercero no se arregla.
    if (/quotaExceeded|uploadLimitExceeded|rateLimitExceeded/i.test(cuerpo)) {
      return new ContentOsError(
        'YouTube agotó la cuota del día (100 subidas por proyecto de Google Cloud). ' +
          'Se reanuda a medianoche, hora del Pacífico.',
        {
          class: 'rate_limited',
          provider: 'youtube',
          status,
          retryAfterMs: 3600_000,
          detail: detalle,
        },
      )
    }
    return new ContentOsError(
      'YouTube no autoriza esta operación (403). Revisa que la cuenta conectada aceptara ' +
        'el permiso de subida y que el canal no esté limitado.',
      { class: 'needs_auth', provider: 'youtube', status, detail: detalle },
    )
  }
  if (status === 429) {
    const segundos = Number(retryAfter)
    return new ContentOsError('YouTube está limitando las peticiones', {
      class: 'rate_limited',
      provider: 'youtube',
      status,
      retryAfterMs: Number.isFinite(segundos) && segundos > 0 ? segundos * 1000 : 60_000,
      detail: detalle,
    })
  }
  return new ContentOsError(`YouTube devolvió ${status}`, {
    class: status >= 500 ? 'retryable' : 'terminal',
    provider: 'youtube',
    status,
    detail: detalle,
  })
}

/** YouTube rechaza `<` y `>` en título y descripción. */
function limpiar(texto: string, tope: number): string {
  return texto.replace(/[<>]/g, ' ').trim().slice(0, tope)
}

/**
 * Tipo del archivo por su extensión.
 *
 * Hace falta porque el tipo declarado al abrir la sesión y el enviado con los
 * bytes tienen que coincidir; si no, Google rechaza la subida a mitad.
 */
function tipoDe(ruta: string): string {
  const ext = ruta.slice(ruta.lastIndexOf('.')).toLowerCase()
  if (ext === '.mp4' || ext === '.m4v') return 'video/mp4'
  if (ext === '.mov') return 'video/quicktime'
  if (ext === '.webm') return 'video/webm'
  if (ext === '.mkv') return 'video/x-matroska'
  return 'application/octet-stream'
}

function numero(v: unknown): number | undefined {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN
  return Number.isFinite(n) ? n : undefined
}

export class YouTubePublisher implements Publisher {
  readonly platform = 'youtube'
  private readonly fetch: typeof fetch
  private readonly archivo: ArchivoLocal
  private readonly categoryId: string

  constructor(private readonly opts: OpcionesYouTube) {
    this.fetch = opts.fetchImpl ?? fetch
    this.archivo = opts.archivo ?? archivoEnDisco
    this.categoryId = opts.categoryId ?? CATEGORIA_NEUTRA
  }

  private async cabeceras(): Promise<Record<string, string>> {
    return { authorization: `Bearer ${await this.opts.acceso()}` }
  }

  /**
   * ¿Se puede publicar ahora mismo?
   *
   * Se comprueba pidiendo el token, que es justo lo que puede faltar: sin
   * cuenta conectada, sin permiso de larga duración o sin las credenciales de
   * la app, `acceso()` lanza con el motivo exacto y aquí se convierte en un
   * «no» con explicación en vez de en un fallo a mitad de envío.
   */
  async isAvailable(): Promise<Availability> {
    try {
      await this.opts.acceso()
      return { ok: true }
    } catch (err) {
      return { ok: false, reason: err instanceof Error ? err.message : String(err) }
    }
  }

  async whoami(): Promise<Cuenta> {
    const u = new URL(`${API}/channels`)
    u.searchParams.set('part', 'id,snippet')
    u.searchParams.set('mine', 'true')

    const res = await this.fetch(u, { headers: await this.cabeceras() })
    if (!res.ok) {
      throw comoError(res.status, await res.text().catch(() => ''), res.headers.get('retry-after'))
    }
    const cuerpo = (await res.json()) as {
      items?: { id?: string; snippet?: { title?: string; customUrl?: string } }[]
    }
    const canal = cuerpo.items?.[0]
    if (!canal?.id) {
      // Pasa de verdad: una cuenta de Google sin canal de YouTube autoriza el
      // permiso igual y luego no tiene dónde publicar. Dicho así se arregla en
      // un minuto; dicho como «no se encontró nada» se investiga una tarde.
      throw new ContentOsError(
        'La cuenta de Google conectada no tiene ningún canal de YouTube. Crea el canal en ' +
          'youtube.com y vuelve a conectarla.',
        { class: 'needs_auth', provider: 'youtube' },
      )
    }
    return {
      externalAccountId: canal.id,
      ...(canal.snippet?.customUrl ? { handle: canal.snippet.customUrl } : {}),
      ...(canal.snippet?.title ? { displayName: canal.snippet.title } : {}),
    }
  }

  async publish(req: PublishRequest): Promise<PublishResult> {
    if (!req.mediaPath) {
      throw new ContentOsError(
        'YouTube no publica texto: este envío no tiene ningún vídeo asociado.',
        { class: 'terminal', provider: 'youtube' },
      )
    }

    const bytes = await this.archivo.bytes(req.mediaPath)
    const tipo = tipoDe(req.mediaPath)
    const uri = await this.abrirSesion(req, bytes, tipo)

    // Antes de un solo byte. Es lo que convierte un envío interrumpido en una
    // pregunta con respuesta en vez de en una moneda al aire.
    await this.opts.memoria.recordar(req.idempotencyKey, { uri, bytes })

    return await this.enviarBytes(uri, req, bytes, tipo)
  }

  private async abrirSesion(req: PublishRequest, bytes: number, tipo: string): Promise<string> {
    // `publishAt` solo lo acepta YouTube si el vídeo entra en privado. Pedir
    // una programación y `public` a la vez es pedir que salga ya.
    const programado = req.scheduledFor ?? null
    const cuerpo = {
      snippet: {
        title: limpiar(req.title, MAX_TITULO),
        description: limpiar(req.description ?? '', MAX_DESCRIPCION),
        categoryId: this.categoryId,
      },
      status: {
        privacyStatus: programado ? 'private' : (req.visibility ?? 'private'),
        ...(programado ? { publishAt: programado.toISOString() } : {}),
        ...(this.opts.sintetico === undefined
          ? {}
          : { containsSyntheticMedia: this.opts.sintetico }),
        ...(this.opts.paraNinos === undefined
          ? {}
          : { selfDeclaredMadeForKids: this.opts.paraNinos }),
      },
    }

    const u = new URL(SUBIDA)
    u.searchParams.set('uploadType', 'resumable')
    u.searchParams.set('part', 'snippet,status')

    const res = await this.fetch(u, {
      method: 'POST',
      headers: {
        ...(await this.cabeceras()),
        'content-type': 'application/json; charset=UTF-8',
        'x-upload-content-length': String(bytes),
        'x-upload-content-type': tipo,
      },
      body: JSON.stringify(cuerpo),
      ...(req.signal ? { signal: req.signal } : {}),
    })
    if (!res.ok) {
      throw comoError(res.status, await res.text().catch(() => ''), res.headers.get('retry-after'))
    }
    const uri = res.headers.get('location')
    if (!uri) {
      // Sin URI no hay nada que reanudar NI que consultar después, así que no
      // se manda un byte: subir a ciegas es perder la única prueba que existe.
      throw new ContentOsError(
        'YouTube aceptó abrir la subida pero no devolvió la URI de sesión. No se envía nada.',
        { class: 'retryable', provider: 'youtube', status: res.status },
      )
    }
    return uri
  }

  private async enviarBytes(
    uri: string,
    req: PublishRequest,
    bytes: number,
    tipo: string,
  ): Promise<PublishResult> {
    const init: RequestInit & { duplex?: 'half' } = {
      method: 'PUT',
      headers: {
        ...(await this.cabeceras()),
        'content-type': tipo,
        'content-length': String(bytes),
      },
      body: await this.archivo.cuerpo(req.mediaPath as string),
      // Node exige declararlo para mandar un cuerpo en streaming.
      duplex: 'half',
      ...(req.signal ? { signal: req.signal } : {}),
    }

    const res = await this.fetch(uri, init)
    if (res.status === 308) {
      // La subida se cortó a mitad. No es un fallo definitivo y tampoco una
      // publicación: se deja en vuelo y lo resuelve la reconciliación.
      throw new ContentOsError('La subida a YouTube se cortó antes de terminar.', {
        class: 'retryable',
        provider: 'youtube',
        status: 308,
      })
    }
    if (!res.ok) {
      throw comoError(res.status, await res.text().catch(() => ''), res.headers.get('retry-after'))
    }
    const video = (await res.json().catch(() => ({}))) as RespuestaVideo
    if (!video.id) {
      throw new ContentOsError(
        'YouTube dio por buena la subida pero no devolvió el identificador del vídeo.',
        { class: 'retryable', provider: 'youtube', status: res.status },
      )
    }
    return {
      externalId: video.id,
      url: `https://www.youtube.com/watch?v=${video.id}`,
      ...(video.status?.privacyStatus ? { visibility: video.status.privacyStatus } : {}),
    }
  }

  /**
   * ¿Llegó el envío anterior? Las tres respuestas, cada una demostrada.
   *
   * El razonamiento entero está en la cabecera del fichero. Lo único que se
   * añade aquí: un fallo de red al CONSULTAR también es `undefined`. Si la
   * consulta no llega, no se sabe nada, y no saber nada obliga a preguntar.
   */
  async findByIdempotency(key: string): Promise<PublishResult | null | undefined> {
    const sesion = await this.opts.memoria.recuperar(key)
    if (!sesion) return null

    let res: Response
    try {
      res = await this.fetch(sesion.uri, {
        method: 'PUT',
        headers: {
          ...(await this.cabeceras()),
          'content-length': '0',
          'content-range': `bytes */${sesion.bytes}`,
        },
      })
    } catch {
      return undefined
    }

    // 308 «Resume Incomplete» es la respuesta más valiosa del protocolo: YouTube
    // afirma que NO tiene el archivo entero, y un vídeo solo nace cuando la
    // subida termina. Es certeza de que no llegó, no ausencia de noticias.
    if (res.status === 308) return null

    if (res.ok) {
      const video = (await res.json().catch(() => null)) as RespuestaVideo | null
      if (!video?.id) return undefined
      return {
        externalId: video.id,
        url: `https://www.youtube.com/watch?v=${video.id}`,
        ...(video.status?.privacyStatus ? { visibility: video.status.privacyStatus } : {}),
      }
    }

    // 404/410: la sesión caducó. Pudo terminar o pudo no empezar, y desde aquí
    // ya no hay forma de distinguirlo. Cualquier otro código tampoco dice nada.
    return undefined
  }

  /**
   * Lo que YouTube sabe decir de un vídeo ya subido.
   *
   * Solo `statistics`, que es lo que da la Data API: vistas, «me gusta» y
   * comentarios. La retención y el CTR viven en la YouTube Analytics API, que
   * es otra API con otro permiso; inventar aquí un cero por cada una haría que
   * el motor de aprendizaje concluyera que todo se ve fatal.
   */
  async metrics(externalId: string): Promise<Metricas | null | undefined> {
    try {
      const u = new URL(`${API}/videos`)
      u.searchParams.set('part', 'statistics')
      u.searchParams.set('id', externalId)

      const res = await this.fetch(u, { headers: await this.cabeceras() })
      if (!res.ok) return undefined

      const cuerpo = (await res.json()) as { items?: RespuestaVideo[] }
      const item = cuerpo.items?.[0]
      // Sin fila no es «cero visitas»: es un vídeo borrado, privado o de otra
      // cuenta. Devolver `null` metería ese cero en todas las medias.
      if (!item) return undefined
      const s = item.statistics
      if (!s) return null

      const views = numero(s['viewCount'])
      const likes = numero(s['likeCount'])
      const comments = numero(s['commentCount'])
      return {
        ...(views === undefined ? {} : { views }),
        ...(likes === undefined ? {} : { likes }),
        ...(comments === undefined ? {} : { comments }),
        raw: s,
      }
    } catch {
      return undefined
    }
  }
}
