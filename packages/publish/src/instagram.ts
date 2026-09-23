import { ContentOsError } from '@contentos/core'
import type {
  Availability,
  Cuenta,
  Metricas,
  PublishRequest,
  PublishResult,
  Publisher,
} from './ports'
import type { MemoriaDeSubida } from './youtube'

/**
 * Instagram, por la API de Graph con el inicio de sesión de Facebook.
 *
 * Publicar son dos pasos y ninguno sube bytes: se crea un «contenedor» diciendo
 * de qué URL tiene que descargar Instagram cada imagen, y luego se publica el
 * contenedor. Para un carrusel, un contenedor por imagen y uno más que los
 * agrupa. Las URLs las firma ContentOS y caducan (`core/medios.ts`).
 *
 * Lo que decide la forma de este fichero es la regla de siempre: publicar dos
 * veces es peor que no publicar. Entre crear el contenedor y publicarlo puede
 * morir el proceso, así que cada paso se apunta ANTES del siguiente en la
 * misma memoria que usa la subida reanudable de YouTube:
 *
 * - nada apuntado → nunca se llegó a crear nada: reenviar es seguro.
 * - `ig:contenedor:<id>` → se creó pero no consta publicado. Se le pregunta a
 *   Instagram por el contenedor: si dice PUBLISHED, se publicó y no se sabe con
 *   qué id — hay que preguntar a una persona; si dice otra cosa, no salió.
 * - `ig:media:<id>` → publicado, y se sabe cuál es.
 *
 * Por ahora imagen y carrusel. Los reels necesitan que Instagram descargue un
 * vídeo, y un vídeo no cabe en la respuesta de una función de Vercel.
 */

export interface InstagramOptions {
  /** El id de la cuenta profesional (`instagram_business_account`), no el @. */
  igUserId: string
  /** Token de Meta. Perezoso: construir el publicador no cuesta una lectura. */
  acceso: () => Promise<string>
  memoria?: MemoriaDeSubida
  fetch?: typeof fetch
  /** Cuánto esperar a que Instagram termine de descargar las imágenes. */
  esperaMaxMs?: number
  pausaMs?: number
  version?: string
}

/** Lo que Instagram admite en un pie de foto. */
const MAX_PIE = 2200
const MAX_ETIQUETAS = 30
const MAX_CARRUSEL = 10

interface ErrorGraph {
  message?: string
  type?: string
  code?: number
  error_subcode?: number
  error_user_msg?: string
}

/** Clasifica un error de Graph por lo que hay que hacer con él, no por su texto. */
function clasificar(status: number, e: ErrorGraph | undefined): ContentOsError {
  const code = e?.code ?? 0
  const motivo = e?.error_user_msg || e?.message || `respondió ${status}`
  const detail = { status, code, subcode: e?.error_subcode ?? null, type: e?.type ?? null }
  // 190: token caducado o revocado. 10 y 200: falta un permiso. Ninguno se
  // arregla reintentando: hay que volver a conectar la cuenta.
  if (code === 190 || code === 10 || code === 200 || status === 401 || status === 403) {
    return new ContentOsError(`Instagram: ${motivo}`, {
      class: 'needs_auth',
      provider: 'instagram',
      detail,
    })
  }
  // 4, 17, 32 y 613: techos de uso. Instagram además limita a 100 publicaciones
  // por API al día y por cuenta.
  if ([4, 17, 32, 613].includes(code) || status === 429) {
    return new ContentOsError(`Instagram: ${motivo}`, {
      class: 'rate_limited',
      provider: 'instagram',
      detail,
    })
  }
  if (status >= 500 || code === 1 || code === 2) {
    return new ContentOsError(`Instagram: ${motivo}`, {
      class: 'retryable',
      provider: 'instagram',
      detail,
    })
  }
  // El resto es la petición: una imagen que no cumple, un pie demasiado largo.
  return new ContentOsError(`Instagram: ${motivo}`, {
    class: 'terminal',
    provider: 'instagram',
    detail,
  })
}

/** El pie: el texto y, detrás, las etiquetas que quepan. */
export function pieDeInstagram(
  req: Pick<PublishRequest, 'title' | 'description' | 'hashtags'>,
): string {
  const base = (req.description?.trim() || req.title || '').trim()
  // `componerDescripcion` ya pudo meter las etiquetas en la descripción: no se
  // repiten las que ya están escritas.
  const yaEscritas = new Set((base.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((t) => t.toLowerCase()))
  const etiquetas = (req.hashtags ?? [])
    .map((t) => `#${t.replace(/^#+/, '').replace(/\s+/g, '')}`)
    .filter((t) => t.length > 1 && !yaEscritas.has(t.toLowerCase()))
  const cupo = Math.max(0, MAX_ETIQUETAS - yaEscritas.size)
  const cola = etiquetas.slice(0, cupo).join(' ')
  const pie = cola ? `${base}\n\n${cola}` : base
  return pie.length <= MAX_PIE ? pie : `${pie.slice(0, MAX_PIE - 1)}…`
}

export class InstagramPublisher implements Publisher {
  readonly platform = 'instagram'
  private readonly f: typeof fetch
  private readonly base: string

  constructor(private readonly opts: InstagramOptions) {
    this.f = opts.fetch ?? fetch
    this.base = `https://graph.facebook.com/${opts.version ?? 'v21.0'}`
  }

  private async llamar<T>(
    metodo: 'GET' | 'POST',
    ruta: string,
    campos: Record<string, string> = {},
    signal?: AbortSignal,
  ): Promise<T> {
    const token = await this.opts.acceso()
    const url = new URL(`${this.base}/${ruta}`)
    const cuerpo = new URLSearchParams(campos)
    if (metodo === 'GET') for (const [k, v] of cuerpo) url.searchParams.set(k, v)
    const res = await this.f(url.toString(), {
      method: metodo,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(metodo === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      },
      ...(metodo === 'POST' ? { body: cuerpo.toString() } : {}),
      ...(signal ? { signal } : {}),
    })
    const json = (await res.json().catch(() => ({}))) as { error?: ErrorGraph } & T
    if (!res.ok || json.error) throw clasificar(res.status, json.error)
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
    const yo = await this.llamar<{ id: string; username?: string; name?: string }>(
      'GET',
      this.opts.igUserId,
      { fields: 'id,username,name' },
    )
    return {
      externalAccountId: yo.id,
      ...(yo.username ? { handle: `@${yo.username}` } : {}),
      ...(yo.name ? { displayName: yo.name } : {}),
    }
  }

  /** Espera a que Instagram haya descargado el contenedor. */
  private async listo(id: string, signal?: AbortSignal): Promise<void> {
    const limite = Date.now() + (this.opts.esperaMaxMs ?? 60_000)
    const pausa = this.opts.pausaMs ?? 2_000
    for (;;) {
      const { status_code } = await this.llamar<{ status_code?: string }>(
        'GET',
        id,
        { fields: 'status_code' },
        signal,
      )
      if (status_code === 'FINISHED' || status_code === 'PUBLISHED' || !status_code) return
      if (status_code === 'ERROR' || status_code === 'EXPIRED') {
        throw new ContentOsError(
          `Instagram no pudo preparar la imagen (${status_code}). Suele ser una URL que no pudo descargar o un formato que no admite.`,
          { class: 'terminal', provider: 'instagram', detail: { contenedor: id, status_code } },
        )
      }
      if (Date.now() > limite) {
        throw new ContentOsError('Instagram tardó demasiado en preparar la publicación', {
          class: 'retryable',
          provider: 'instagram',
          detail: { contenedor: id, status_code },
        })
      }
      await new Promise((r) => setTimeout(r, pausa))
    }
  }

  async publish(req: PublishRequest): Promise<PublishResult> {
    const imagenes = [...(req.imagenes ?? [])]
    if (imagenes.length === 0) {
      throw new ContentOsError(
        req.mediaPath
          ? 'Instagram: los reels todavía no se publican desde ContentOS; solo imagen y carrusel'
          : 'Instagram: este envío no tiene ninguna imagen',
        { class: 'terminal', provider: 'instagram' },
      )
    }
    if (imagenes.length > MAX_CARRUSEL) imagenes.length = MAX_CARRUSEL

    const pie = pieDeInstagram(req)
    const ig = this.opts.igUserId
    let contenedor: string

    if (imagenes.length === 1) {
      contenedor = (
        await this.llamar<{ id: string }>(
          'POST',
          `${ig}/media`,
          { image_url: imagenes[0]!, caption: pie },
          req.signal,
        )
      ).id
    } else {
      const hijos: string[] = []
      for (const url of imagenes) {
        const hijo = await this.llamar<{ id: string }>(
          'POST',
          `${ig}/media`,
          { image_url: url, is_carousel_item: 'true' },
          req.signal,
        )
        hijos.push(hijo.id)
      }
      for (const h of hijos) await this.listo(h, req.signal)
      contenedor = (
        await this.llamar<{ id: string }>(
          'POST',
          `${ig}/media`,
          { media_type: 'CAROUSEL', children: hijos.join(','), caption: pie },
          req.signal,
        )
      ).id
    }

    // Apuntado ANTES de publicar: si el proceso muere entre esta línea y la
    // siguiente, el próximo intento sabrá que existe y preguntará por él.
    await this.opts.memoria?.recordar(req.idempotencyKey, {
      uri: `ig:contenedor:${contenedor}`,
      bytes: 0,
    })
    await this.listo(contenedor, req.signal)

    const { id } = await this.llamar<{ id: string }>(
      'POST',
      `${ig}/media_publish`,
      { creation_id: contenedor },
      req.signal,
    )
    await this.opts.memoria?.recordar(req.idempotencyKey, { uri: `ig:media:${id}`, bytes: 1 })

    const permalink = await this.enlace(id)
    return { externalId: id, url: permalink, visibility: 'public' }
  }

  private async enlace(id: string): Promise<string | null> {
    try {
      const m = await this.llamar<{ permalink?: string }>('GET', id, { fields: 'permalink' })
      return m.permalink ?? null
    } catch {
      // Publicado está; el enlace es un adorno que se puede pedir después.
      return null
    }
  }

  async findByIdempotency(key: string): Promise<PublishResult | null | undefined> {
    if (!this.opts.memoria) return undefined
    const apunte = await this.opts.memoria.recuperar(key)
    if (!apunte) return null

    const [, tipo, id] = apunte.uri.split(':')
    if (!id) return undefined
    if (tipo === 'media') {
      return { externalId: id, url: await this.enlace(id), visibility: 'public' }
    }
    // Hay contenedor: ¿llegó a publicarse?
    const { status_code } = await this.llamar<{ status_code?: string }>('GET', id, {
      fields: 'status_code',
    })
    // Publicado sin saber con qué id: no se puede ni reenviar ni dar por hecho.
    if (status_code === 'PUBLISHED') return undefined
    return null
  }

  async metrics(externalId: string): Promise<Metricas | null | undefined> {
    const m = await this.llamar<{ like_count?: number; comments_count?: number }>(
      'GET',
      externalId,
      { fields: 'like_count,comments_count' },
    )
    const metricas: Metricas = {
      ...(typeof m.like_count === 'number' ? { likes: m.like_count } : {}),
      ...(typeof m.comments_count === 'number' ? { comments: m.comments_count } : {}),
      raw: { ...m },
    }
    // Alcance, guardados y compartidos piden un permiso aparte
    // (`instagram_manage_insights`). Sin él, se mide lo que se pueda en vez de
    // no medir nada.
    try {
      const ins = await this.llamar<{ data?: { name: string; values?: { value: number }[] }[] }>(
        'GET',
        `${externalId}/insights`,
        { metric: 'reach,saved,shares' },
      )
      for (const d of ins.data ?? []) {
        const v = d.values?.[0]?.value
        if (typeof v !== 'number') continue
        if (d.name === 'reach') metricas.reach = v
        if (d.name === 'saved') metricas.saves = v
        if (d.name === 'shares') metricas.shares = v
      }
    } catch {
      // Sin permiso de estadísticas: se queda con los me gusta y comentarios.
    }
    return metricas.likes === undefined && metricas.comments === undefined ? null : metricas
  }
}
