import { ContentOsError } from '@contentos/core'
import { clasificarGraph } from './instagram'
import type { Availability, Cuenta, PublishRequest, PublishResult, Publisher } from './ports'
import type { MemoriaDeSubida } from './youtube'

/**
 * La página de Facebook, por la API de Graph.
 *
 * Comparte casi todo con Instagram —misma API, mismos códigos de error, misma
 * disciplina de idempotencia (`instagram.ts` explica por qué se apunta ANTES
 * de dar por hecho nada)— y por eso reutiliza `clasificarGraph` de allí en vez
 * de duplicar la tabla de errores.
 *
 * Lo que NO comparte es el vídeo: una página no tiene contenedor de dos pasos
 * como Instagram. El vídeo se sube con UNA llamada a `graph-video` (un host
 * aparte, pensado para subidas grandes) con `file_url` apuntando a la URL
 * firmada, y Facebook empieza a descargar y procesar en el momento; la
 * respuesta trae el id del vídeo enseguida, aunque el procesado siga detrás.
 * No hace falta el vaivén de "crear, esperar, publicar" del Reel.
 *
 * El token que hace falta es el de LA PÁGINA, no el del usuario de Meta que
 * conectó la cuenta: `/me/accounts` da uno por página, y es lo que trae
 * `acceso()` — lo pide `vivo.ts`, que es quien sabe encontrar la página en el
 * canal conectado.
 */

export interface FacebookOptions {
  /** El id de la página de Facebook, no el del usuario que la conectó. */
  pageId: string
  /** Token DE PÁGINA. Perezoso: construir el publicador no cuesta una lectura. */
  acceso: () => Promise<string>
  memoria?: MemoriaDeSubida
  fetch?: typeof fetch
  version?: string
}

interface ErrorGraph {
  message?: string
  type?: string
  code?: number
  error_subcode?: number
  error_user_msg?: string
}

export class FacebookPagePublisher implements Publisher {
  readonly platform = 'facebook'
  private readonly f: typeof fetch
  private readonly base: string
  private readonly baseVideo: string

  constructor(private readonly opts: FacebookOptions) {
    this.f = opts.fetch ?? fetch
    const version = opts.version ?? 'v21.0'
    this.base = `https://graph.facebook.com/${version}`
    this.baseVideo = `https://graph-video.facebook.com/${version}`
  }

  private async llamar<T>(
    base: string,
    ruta: string,
    campos: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<T> {
    const token = await this.opts.acceso()
    const res = await this.f(`${base}/${ruta}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(campos).toString(),
      ...(signal ? { signal } : {}),
    })
    const json = (await res.json().catch(() => ({}))) as { error?: ErrorGraph } & T
    if (!res.ok || json.error) throw clasificarGraph(res.status, json.error, 'facebook')
    return json
  }

  private async get<T>(ruta: string, campos: Record<string, string>): Promise<T> {
    const token = await this.opts.acceso()
    const u = new URL(`${this.base}/${ruta}`)
    for (const [k, v] of Object.entries(campos)) u.searchParams.set(k, v)
    const res = await this.f(u.toString(), { headers: { Authorization: `Bearer ${token}` } })
    const json = (await res.json().catch(() => ({}))) as { error?: ErrorGraph } & T
    if (!res.ok || json.error) throw clasificarGraph(res.status, json.error, 'facebook')
    return json
  }

  async isAvailable(): Promise<Availability> {
    try {
      await this.opts.acceso()
      return { ok: true }
    } catch (err) {
      return { ok: false, reason: err instanceof Error ? err.message : String(err) }
    }
  }

  async whoami(): Promise<Cuenta> {
    const yo = await this.get<{ id: string; name?: string }>(this.opts.pageId, {
      fields: 'id,name',
    })
    return { externalAccountId: yo.id, ...(yo.name ? { displayName: yo.name } : {}) }
  }

  async publish(req: PublishRequest): Promise<PublishResult> {
    const page = this.opts.pageId
    const descripcion = req.description?.trim() || req.title

    if (req.mediaPath) {
      if (!req.videoUrl) {
        throw new ContentOsError(
          'Facebook: falta la URL firmada del vídeo (no se pudo firmar: revisa CONTENTOS_URL y la clave maestra del proyecto)',
          { class: 'terminal', provider: 'facebook' },
        )
      }
      // Una sola llamada: `graph-video` procesa detrás y devuelve el id ya.
      // Se apunta «enviando» ANTES: si Facebook publica pero la respuesta se
      // pierde por el camino, sin ese apunte el reintento publicaría otra vez.
      // Con él, `findByIdempotency` responde «no se sabe» y el envío pasa a
      // revisión humana en vez de duplicarse.
      const id = await this.publicarUna(req, this.baseVideo, `${page}/videos`, 'video', {
        file_url: req.videoUrl,
        description: descripcion,
        published: 'true',
      })
      return { externalId: id, url: `https://www.facebook.com/${id}`, visibility: 'public' }
    }

    const imagenes = req.imagenes ?? []
    if (imagenes.length === 0) {
      throw new ContentOsError('Facebook: este envío no tiene ninguna imagen ni vídeo', {
        class: 'terminal',
        provider: 'facebook',
      })
    }
    // Sin carrusel propio en la API de páginas: la primera imagen es la
    // publicación. Varias imágenes en un envío a Facebook son el caso de
    // Instagram colándose por el mismo `PublishRequest`; se publica la que hay
    // en vez de fallar por un carrusel que esta plataforma no ofrece así.
    const id = await this.publicarUna(req, this.base, `${page}/photos`, 'foto', {
      url: imagenes[0]!,
      caption: descripcion,
      published: 'true',
    })
    return { externalId: id, url: `https://www.facebook.com/${id}`, visibility: 'public' }
  }

  /**
   * Una publicación de una sola llamada, con su rastro en la memoria de subida:
   * «enviando» antes (si la respuesta se pierde, no se sabe si salió), el id
   * después, y «rechazado» si Facebook contestó con un error que no es de red —
   * ahí consta que NO salió y reenviar es seguro—.
   */
  private async publicarUna(
    req: PublishRequest,
    base: string,
    ruta: string,
    tipo: 'video' | 'foto',
    campos: Record<string, string>,
  ): Promise<string> {
    const memoria = this.opts.memoria
    await memoria?.recordar(req.idempotencyKey, { uri: 'fb:enviando:', bytes: 0 })
    try {
      const { id } = await this.llamar<{ id: string }>(base, ruta, campos, req.signal)
      await memoria?.recordar(req.idempotencyKey, { uri: `fb:${tipo}:${id}`, bytes: 1 })
      return id
    } catch (err) {
      if (err instanceof ContentOsError && err.class !== 'retryable') {
        await memoria?.recordar(req.idempotencyKey, { uri: 'fb:rechazado:', bytes: 0 })
      }
      throw err
    }
  }

  async findByIdempotency(key: string): Promise<PublishResult | null | undefined> {
    if (!this.opts.memoria) return undefined
    const apunte = await this.opts.memoria.recuperar(key)
    if (!apunte) return null
    const [, tipo, id] = apunte.uri.split(':')
    if (tipo === 'rechazado') return null
    // `fb:video:<id>` o `fb:foto:<id>`: la llamada respondió, está publicado.
    // `fb:enviando:` (sin id): se mandó y no consta respuesta; puede haber
    // salido o no, y eso solo lo decide una persona (`undefined`).
    return id
      ? { externalId: id, url: `https://www.facebook.com/${id}`, visibility: 'public' }
      : undefined
  }
}
