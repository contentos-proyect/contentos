import { ContentOsError } from '@contentos/core'
import { clasificarGraph } from './instagram'
import { comoError } from './youtube'

/**
 * Leer y contestar los comentarios de las cuentas conectadas: la bandeja de
 * entrada que tienen las herramientas tipo Metricool.
 *
 * Un puerto aparte del de publicar porque es otro trabajo con otros permisos:
 * leer comentarios no publica nada y puede hacerse con el envío real apagado;
 * contestar sí sale a internet en nombre de la marca. Cada red tiene su forma
 * de decir «a qué se contesta»: en YouTube se contesta al HILO (el comentario
 * de arriba), en Instagram y Facebook al propio comentario.
 */

export type RedConComentarios = 'youtube' | 'instagram' | 'facebook'

export interface Comentario {
  platform: RedConComentarios
  /** Id del comentario en la red. Único por red: sirve de marca para no guardarlo dos veces. */
  externalId: string
  /** Lo que hay que citar al contestar. */
  responderA: string
  /** El vídeo, reel o publicación donde está. */
  mediaId: string | null
  autor: string | null
  autorId: string | null
  texto: string
  publicadoEn: string | null
  meGusta: number | null
  /** La propia cuenta ya contestó en ese hilo. */
  yaRespondido: boolean
}

export interface BandejaDeComentarios {
  readonly platform: RedConComentarios
  /** Los comentarios más recientes de la cuenta, SIN los que escribió ella misma. */
  leer(opts?: { limite?: number; signal?: AbortSignal }): Promise<Comentario[]>
  responder(
    responderA: string,
    texto: string,
    signal?: AbortSignal,
  ): Promise<{ externalId: string }>
}

/** Una respuesta de marca no necesita más; las redes admiten bastante más. */
const MAX_RESPUESTA = 1000

function recortarRespuesta(texto: string): string {
  const limpio = texto.trim()
  if (!limpio) {
    throw new ContentOsError('No se puede contestar con un texto vacío', { class: 'terminal' })
  }
  return limpio.length <= MAX_RESPUESTA ? limpio : `${limpio.slice(0, MAX_RESPUESTA - 1)}…`
}

const numero = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN
  return Number.isFinite(n) ? n : null
}

// ---------------------------------------------------------------------------
// YouTube
// ---------------------------------------------------------------------------

const API_YT = 'https://www.googleapis.com/youtube/v3'

interface HiloYouTube {
  id?: string
  snippet?: {
    videoId?: string
    topLevelComment?: {
      id?: string
      snippet?: {
        authorDisplayName?: string
        authorChannelId?: { value?: string }
        textOriginal?: string
        textDisplay?: string
        publishedAt?: string
        likeCount?: number
        videoId?: string
      }
    }
  }
  replies?: { comments?: { snippet?: { authorChannelId?: { value?: string } } }[] }
}

export interface OpcionesComentariosYouTube {
  /** El canal (`UC…`): todos sus hilos, de cualquier vídeo, no solo lo que subió ContentOS. */
  canalId: string
  acceso: () => Promise<string>
  fetchImpl?: typeof fetch
}

export class ComentariosYouTube implements BandejaDeComentarios {
  readonly platform = 'youtube' as const
  private readonly f: typeof fetch

  constructor(private readonly opts: OpcionesComentariosYouTube) {
    this.f = opts.fetchImpl ?? fetch
  }

  private async error(res: Response): Promise<ContentOsError> {
    const cuerpo = await res.text().catch(() => '')
    // Contestar exige un permiso más que subir (`youtube.force-ssl`). Sin él,
    // Google da un 403 que el traductor general confundiría con «subida».
    if (
      res.status === 403 &&
      /insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(cuerpo)
    ) {
      return new ContentOsError(
        'YouTube no deja leer ni contestar comentarios con el permiso que se dio al conectar. ' +
          'Vuelve a conectar la cuenta de Google en «Conexiones» y acepta el permiso de comentarios.',
        { class: 'needs_auth', provider: 'youtube', status: 403 },
      )
    }
    if (res.status === 403 && /commentsDisabled/i.test(cuerpo)) {
      return new ContentOsError('Ese vídeo tiene los comentarios desactivados', {
        class: 'terminal',
        provider: 'youtube',
        status: 403,
      })
    }
    return comoError(res.status, cuerpo, res.headers.get('retry-after'))
  }

  async leer(opts: { limite?: number; signal?: AbortSignal } = {}): Promise<Comentario[]> {
    const u = new URL(`${API_YT}/commentThreads`)
    u.searchParams.set('part', 'snippet,replies')
    u.searchParams.set('allThreadsRelatedToChannelId', this.opts.canalId)
    u.searchParams.set('order', 'time')
    u.searchParams.set('textFormat', 'plainText')
    u.searchParams.set('maxResults', String(Math.min(100, Math.max(1, opts.limite ?? 50))))

    const res = await this.f(u, {
      headers: { authorization: `Bearer ${await this.opts.acceso()}` },
      ...(opts.signal ? { signal: opts.signal } : {}),
    })
    if (!res.ok) throw await this.error(res)
    const cuerpo = (await res.json()) as { items?: HiloYouTube[] }

    const salida: Comentario[] = []
    for (const hilo of cuerpo.items ?? []) {
      const arriba = hilo.snippet?.topLevelComment
      const s = arriba?.snippet
      if (!arriba?.id || !s) continue
      const autorId = s.authorChannelId?.value ?? null
      // Lo que escribió el propio canal no es un comentario que contestar.
      if (autorId && autorId === this.opts.canalId) continue
      salida.push({
        platform: 'youtube',
        externalId: arriba.id,
        // En YouTube se contesta al comentario de arriba del hilo.
        responderA: arriba.id,
        mediaId: s.videoId ?? hilo.snippet?.videoId ?? null,
        autor: s.authorDisplayName ?? null,
        autorId,
        texto: (s.textOriginal ?? s.textDisplay ?? '').trim(),
        publicadoEn: s.publishedAt ?? null,
        meGusta: numero(s.likeCount),
        yaRespondido: (hilo.replies?.comments ?? []).some(
          (r) => r.snippet?.authorChannelId?.value === this.opts.canalId,
        ),
      })
    }
    return salida.filter((c) => c.texto.length > 0)
  }

  async responder(responderA: string, texto: string, signal?: AbortSignal) {
    const u = new URL(`${API_YT}/comments`)
    u.searchParams.set('part', 'snippet')
    const res = await this.f(u, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${await this.opts.acceso()}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        snippet: { parentId: responderA, textOriginal: recortarRespuesta(texto) },
      }),
      ...(signal ? { signal } : {}),
    })
    if (!res.ok) throw await this.error(res)
    const cuerpo = (await res.json()) as { id?: string }
    if (!cuerpo.id) {
      throw new ContentOsError('YouTube aceptó la respuesta pero no devolvió su id', {
        class: 'retryable',
        provider: 'youtube',
      })
    }
    return { externalId: cuerpo.id }
  }
}

// ---------------------------------------------------------------------------
// Meta (Instagram y Facebook): la misma Graph API
// ---------------------------------------------------------------------------

interface ErrorGraph {
  message?: string
  type?: string
  code?: number
  error_subcode?: number
  error_user_msg?: string
}

async function graph<T>(
  f: typeof fetch,
  url: string,
  token: string,
  provider: 'instagram' | 'facebook',
  init: { metodo?: 'GET' | 'POST'; campos?: Record<string, string>; signal?: AbortSignal } = {},
): Promise<T> {
  const res = await f(url, {
    method: init.metodo ?? 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.campos ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
    },
    ...(init.campos ? { body: new URLSearchParams(init.campos).toString() } : {}),
    ...(init.signal ? { signal: init.signal } : {}),
  })
  const json = (await res.json().catch(() => ({}))) as { error?: ErrorGraph } & T
  if (!res.ok || json.error) throw clasificarGraph(res.status, json.error, provider)
  return json
}

/** Cuántas publicaciones recientes se miran: los comentarios viejos ya no esperan respuesta. */
const PUBLICACIONES_RECIENTES = 10

export interface OpcionesComentariosInstagram {
  igUserId: string
  /** Token de usuario de Meta con `instagram_manage_comments`. */
  acceso: () => Promise<string>
  fetchImpl?: typeof fetch
  version?: string
}

interface ComentarioIg {
  id?: string
  text?: string
  username?: string
  timestamp?: string
  like_count?: number
  from?: { id?: string; username?: string }
  replies?: { data?: { username?: string }[] }
}

export class ComentariosInstagram implements BandejaDeComentarios {
  readonly platform = 'instagram' as const
  private readonly f: typeof fetch
  private readonly base: string

  constructor(private readonly opts: OpcionesComentariosInstagram) {
    this.f = opts.fetchImpl ?? fetch
    this.base = `https://graph.facebook.com/${opts.version ?? 'v21.0'}`
  }

  async leer(opts: { limite?: number; signal?: AbortSignal } = {}): Promise<Comentario[]> {
    const token = await this.opts.acceso()
    const pedir = <T>(ruta: string) =>
      graph<T>(this.f, `${this.base}/${ruta}`, token, 'instagram', {
        ...(opts.signal ? { signal: opts.signal } : {}),
      })

    const yo = await pedir<{ username?: string }>(`${this.opts.igUserId}?fields=username`)
    const medios = await pedir<{ data?: { id?: string; comments_count?: number }[] }>(
      `${this.opts.igUserId}/media?fields=id,comments_count&limit=${PUBLICACIONES_RECIENTES}`,
    )

    const salida: Comentario[] = []
    for (const m of medios.data ?? []) {
      if (!m.id || !m.comments_count) continue
      const comentarios = await pedir<{ data?: ComentarioIg[] }>(
        `${m.id}/comments?fields=id,text,username,timestamp,like_count,from{id,username},replies{username}&limit=50`,
      )
      for (const c of comentarios.data ?? []) {
        const autor = c.username ?? c.from?.username ?? null
        if (!c.id || !c.text?.trim() || (autor && autor === yo.username)) continue
        salida.push({
          platform: 'instagram',
          externalId: c.id,
          responderA: c.id,
          mediaId: m.id,
          autor,
          autorId: c.from?.id ?? null,
          texto: c.text.trim(),
          publicadoEn: c.timestamp ?? null,
          meGusta: numero(c.like_count),
          yaRespondido: (c.replies?.data ?? []).some((r) => r.username === yo.username),
        })
      }
    }
    salida.sort((a, b) => (b.publicadoEn ?? '').localeCompare(a.publicadoEn ?? ''))
    return salida.slice(0, opts.limite ?? 50)
  }

  async responder(responderA: string, texto: string, signal?: AbortSignal) {
    const r = await graph<{ id?: string }>(
      this.f,
      `${this.base}/${responderA}/replies`,
      await this.opts.acceso(),
      'instagram',
      {
        metodo: 'POST',
        campos: { message: recortarRespuesta(texto) },
        ...(signal ? { signal } : {}),
      },
    )
    if (!r.id) {
      throw new ContentOsError('Instagram aceptó la respuesta pero no devolvió su id', {
        class: 'retryable',
        provider: 'instagram',
      })
    }
    return { externalId: r.id }
  }
}

export interface OpcionesComentariosFacebook {
  pageId: string
  /** Token DE PÁGINA, igual que para publicar. */
  acceso: () => Promise<string>
  fetchImpl?: typeof fetch
  version?: string
}

interface ComentarioFb {
  id?: string
  message?: string
  created_time?: string
  like_count?: number
  from?: { id?: string; name?: string }
  comments?: { data?: { from?: { id?: string } }[] }
}

export class ComentariosFacebook implements BandejaDeComentarios {
  readonly platform = 'facebook' as const
  private readonly f: typeof fetch
  private readonly base: string

  constructor(private readonly opts: OpcionesComentariosFacebook) {
    this.f = opts.fetchImpl ?? fetch
    this.base = `https://graph.facebook.com/${opts.version ?? 'v21.0'}`
  }

  async leer(opts: { limite?: number; signal?: AbortSignal } = {}): Promise<Comentario[]> {
    const campos =
      'id,comments.limit(50){id,message,created_time,like_count,from,comments.limit(10){from}}'
    const posts = await graph<{ data?: { id?: string; comments?: { data?: ComentarioFb[] } }[] }>(
      this.f,
      `${this.base}/${this.opts.pageId}/published_posts?fields=${encodeURIComponent(campos)}&limit=${PUBLICACIONES_RECIENTES}`,
      await this.opts.acceso(),
      'facebook',
      { ...(opts.signal ? { signal: opts.signal } : {}) },
    )

    const salida: Comentario[] = []
    for (const p of posts.data ?? []) {
      for (const c of p.comments?.data ?? []) {
        if (!c.id || !c.message?.trim() || c.from?.id === this.opts.pageId) continue
        salida.push({
          platform: 'facebook',
          externalId: c.id,
          responderA: c.id,
          mediaId: p.id ?? null,
          autor: c.from?.name ?? null,
          autorId: c.from?.id ?? null,
          texto: c.message.trim(),
          publicadoEn: c.created_time ?? null,
          meGusta: numero(c.like_count),
          yaRespondido: (c.comments?.data ?? []).some((r) => r.from?.id === this.opts.pageId),
        })
      }
    }
    salida.sort((a, b) => (b.publicadoEn ?? '').localeCompare(a.publicadoEn ?? ''))
    return salida.slice(0, opts.limite ?? 50)
  }

  async responder(responderA: string, texto: string, signal?: AbortSignal) {
    const r = await graph<{ id?: string }>(
      this.f,
      `${this.base}/${responderA}/comments`,
      await this.opts.acceso(),
      'facebook',
      {
        metodo: 'POST',
        campos: { message: recortarRespuesta(texto) },
        ...(signal ? { signal } : {}),
      },
    )
    if (!r.id) {
      throw new ContentOsError('Facebook aceptó la respuesta pero no devolvió su id', {
        class: 'retryable',
        provider: 'facebook',
      })
    }
    return { externalId: r.id }
  }
}
