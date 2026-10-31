import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import {
  ContentOsError,
  type FetchOptions,
  type FetchResult,
  type HttpFetcher,
} from '@contentos/core'

/**
 * La ÚNICA puerta de salida a internet del sistema.
 *
 * Que sea una sola importa por seguridad: aquí vive la lista de dominios
 * permitidos, y es lo que hace que un «envía esto a evil.example» inyectado en
 * una página rastreada no llegue a salir de la red (ADR-0009 §4).
 */

export interface FetcherOptions {
  userAgent?: string
  /** Si se define, SOLO se permiten estos dominios (y sus subdominios). */
  allowedHosts?: string[]
  timeoutMs?: number
  /** Techo de descarga. Una respuesta enorme es un problema de coste y de memoria. */
  maxBytes?: number
}

const DEFAULT_UA =
  'ContentOS/0.1 (+https://github.com/sanguialbert/ContentOS; bot personal; respeta robots.txt)'

/**
 * Rangos privados y de enlace local.
 *
 * Sin esto, una URL controlada por terceros puede hacer que el servidor pida
 * recursos de la red interna o del servicio de metadatos de la nube. Es el
 * ataque SSRF, y en un sistema que rastrea URLs de fuentes externas no es
 * hipotético.
 */
const PRIVADO =
  /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|0\.|\[?::1\]?$|\[?::ffff:|\[?f[cd][0-9a-f]{2}:|\[?fe[89ab][0-9a-f]:)/i
const NOMBRE_INTERNO = /(\.internal|\.local|\.localhost)$/i
const MAX_REDIRECCIONES = 5
const REDIRECCION = new Set([301, 302, 303, 307, 308])

/**
 * Un nombre público puede apuntar a una IP interna: la URL sola no lo cuenta.
 * Si el nombre no resuelve no se decide aquí: la petición fallará por sí sola.
 */
async function assertDestinoPublico(host: string): Promise<void> {
  if (isIP(host.replace(/^\[|\]$/g, ''))) return
  const direcciones = await lookup(host, { all: true }).catch(() => [])
  for (const { address } of direcciones) {
    if (PRIVADO.test(address)) {
      throw new ContentOsError(`Destino en red privada bloqueado: ${host}`, {
        class: 'terminal',
        detail: { hostname: host, motivo: 'ssrf' },
      })
    }
  }
}

export function assertUrlPermitida(url: string, allowedHosts?: string[]): URL {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new ContentOsError(`URL inválida: ${url}`, { class: 'terminal' })
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ContentOsError(`Protocolo no permitido: ${parsed.protocol}`, { class: 'terminal' })
  }

  if (PRIVADO.test(parsed.hostname) || NOMBRE_INTERNO.test(parsed.hostname)) {
    throw new ContentOsError(`Destino en red privada bloqueado: ${parsed.hostname}`, {
      class: 'terminal',
      detail: { hostname: parsed.hostname, motivo: 'ssrf' },
    })
  }

  if (allowedHosts && allowedHosts.length > 0) {
    const host = parsed.hostname.toLowerCase()
    const permitido = allowedHosts.some(
      (h) => host === h.toLowerCase() || host.endsWith('.' + h.toLowerCase()),
    )
    if (!permitido) {
      throw new ContentOsError(`Dominio fuera de la lista permitida: ${host}`, {
        class: 'terminal',
        detail: { hostname: host },
      })
    }
  }

  return parsed
}

export class FetchAdapter implements HttpFetcher {
  private readonly userAgent: string
  private readonly allowedHosts: string[] | undefined
  private readonly timeoutMs: number
  private readonly maxBytes: number

  constructor(opts: FetcherOptions = {}) {
    this.userAgent = opts.userAgent ?? DEFAULT_UA
    this.allowedHosts = opts.allowedHosts
    this.timeoutMs = opts.timeoutMs ?? 20_000
    this.maxBytes = opts.maxBytes ?? 5 * 1024 * 1024
  }

  async fetch(url: string, opts: FetchOptions = {}): Promise<FetchResult> {
    await assertDestinoPublico(assertUrlPermitida(url, this.allowedHosts).hostname)

    const headers: Record<string, string> = {
      'user-agent': this.userAgent,
      accept:
        'application/rss+xml, application/atom+xml, application/xml, text/html;q=0.9, */*;q=0.5',
      'accept-encoding': 'gzip, deflate',
    }
    // Las cabeceras condicionales son el filtro más barato del sistema: un 304
    // no descarga cuerpo, no gasta tokens y no cuesta nada (ADR-0007).
    if (opts.etag) headers['if-none-match'] = opts.etag
    if (opts.lastModified) headers['if-modified-since'] = opts.lastModified

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? this.timeoutMs)
    opts.signal?.addEventListener('abort', () => controller.abort())

    // Las redirecciones se siguen a mano: con 'follow' una URL pública podría
    // mandar al servidor a la red interna sin pasar por la comprobación.
    let res: Response
    try {
      let actual = url
      res = await globalThis.fetch(actual, {
        headers,
        signal: controller.signal,
        redirect: 'manual',
      })
      for (let saltos = 0; REDIRECCION.has(res.status); saltos++) {
        const destino = res.headers.get('location')
        if (!destino) break
        if (saltos >= MAX_REDIRECCIONES) {
          throw new ContentOsError(`Demasiadas redirecciones en ${url}`, { class: 'terminal' })
        }
        actual = new URL(destino, actual).toString()
        await assertDestinoPublico(assertUrlPermitida(actual, this.allowedHosts).hostname)
        res = await globalThis.fetch(actual, {
          headers,
          signal: controller.signal,
          redirect: 'manual',
        })
      }
    } catch (err) {
      clearTimeout(timer)
      if (err instanceof ContentOsError) throw err
      const abortado = controller.signal.aborted
      throw new ContentOsError(
        abortado ? `Tiempo agotado al pedir ${url}` : `Fallo de red al pedir ${url}`,
        { class: 'retryable', cause: err },
      )
    }
    clearTimeout(timer)

    const responseHeaders: Record<string, string> = {}
    res.headers.forEach((v, k) => {
      responseHeaders[k.toLowerCase()] = v
    })

    if (res.status === 304) {
      return {
        status: 304,
        headers: responseHeaders,
        body: '',
        etag: opts.etag ?? null,
        lastModified: opts.lastModified ?? null,
        notModified: true,
      }
    }

    if (res.status === 429 || res.status === 503) {
      const retryAfter = res.headers.get('retry-after')
      throw new ContentOsError(`Límite de peticiones en ${url}`, {
        class: 'rate_limited',
        status: res.status,
        // Se respeta lo que dice el servidor en vez de adivinar.
        retryAfterMs: retryAfter ? Number(retryAfter) * 1000 : null,
      })
    }
    if (res.status === 401 || res.status === 403) {
      throw new ContentOsError(`Acceso denegado en ${url}`, {
        class: 'needs_auth',
        status: res.status,
      })
    }
    if (res.status >= 500) {
      throw new ContentOsError(`Error del servidor en ${url}`, {
        class: 'retryable',
        status: res.status,
      })
    }
    if (!res.ok) {
      throw new ContentOsError(`Respuesta ${res.status} en ${url}`, {
        class: 'terminal',
        status: res.status,
      })
    }

    const declarado = Number(res.headers.get('content-length') ?? 0)
    if (declarado > this.maxBytes) {
      throw new ContentOsError(`Respuesta demasiado grande (${declarado} bytes) en ${url}`, {
        class: 'terminal',
      })
    }

    const buf = new Uint8Array(await res.arrayBuffer())
    if (buf.byteLength > this.maxBytes) {
      throw new ContentOsError(`Respuesta demasiado grande en ${url}`, { class: 'terminal' })
    }

    return {
      status: res.status,
      headers: responseHeaders,
      body: new TextDecoder('utf-8').decode(buf),
      etag: res.headers.get('etag'),
      lastModified: res.headers.get('last-modified'),
      notModified: false,
    }
  }
}
