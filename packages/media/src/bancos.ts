import { ContentOsError } from '@contentos/core'

/**
 * Bancos de vídeos y fotos gratuitos: de dónde sale el material cuando la
 * marca todavía no tiene el suyo.
 *
 * Un vídeo hecho solo de texto sobre un color se nota automático desde el
 * primer fotograma (lo dijo Alberto el 30/09, con razón). Lo que hacen InVideo
 * o Pictory es lo mismo que esto: buscar planos que encajen con cada escena en
 * un banco de material libre y montarlos debajo de la voz.
 *
 * Dos bancos, el mismo puerto:
 *
 *   · Pexels (`PEXELS_API_KEY`): el mejor material vertical. Licencia libre
 *     para uso comercial, sin atribución obligatoria; su API pide enlazar a
 *     Pexels y citar al autor donde se pueda, y eso se guarda con cada pieza.
 *   · Pixabay (`PIXABAY_API_KEY`): de respaldo. Su API pide descargar a un
 *     servidor propio (nada de enlazar en caliente), que es justo lo que se
 *     hace: la pieza elegida se guarda en la Biblioteca.
 *
 * Aquí solo se busca y se descarga. Qué buscar, qué sirve y dónde guardarlo lo
 * decide el paso de la Biblioteca (`library.stock`).
 */

export type TipoMaterial = 'video' | 'foto'
export type NombreBanco = 'pexels' | 'pixabay'

export interface Credito {
  proveedor: NombreBanco
  autor: string | null
  autorUrl: string | null
  /** La página de la pieza en el banco. */
  pagina: string
  licencia: string
}

export interface ArchivoCandidato {
  url: string
  ancho: number
  alto: number
  /** Lo que pesa, si el banco lo dice. Pexels no lo dice; Pixabay sí. */
  bytes: number | null
  mime: string
}

export interface Candidato {
  /** Identidad estable en el banco: `pexels:video:123`. Sirve para no repetir. */
  ref: string
  tipo: TipoMaterial
  /** Una imagen pequeña para mirarla antes de bajar nada. */
  vistaPrevia: string
  ancho: number
  alto: number
  duracionMs: number | null
  etiquetas: string[]
  credito: Credito
  /** Las versiones descargables, en el orden en que conviene probarlas. */
  archivos: ArchivoCandidato[]
}

export interface BuscarMaterial {
  consulta: string
  tipo: TipoMaterial
  /** Solo material vertical (más alto que ancho). Por defecto, sí. */
  vertical?: boolean
  porPagina?: number
  signal?: AbortSignal
}

export interface BancoDeMedios {
  readonly name: NombreBanco
  configurado(): boolean
  buscar(opts: BuscarMaterial): Promise<Candidato[]>
}

/** El techo de una fila de `objects` (0016). Lo que pese más no se guarda. */
export const MAX_BYTES_MATERIAL = 8 * 1024 * 1024

/**
 * El lado corto que se busca en un vídeo: 720 da un 720×1280 vertical, que en
 * un montaje a 1080×1920 se ve bien de fondo y pesa la mitad que el 1080.
 */
const LADO_CORTO_IDEAL = 720

const entero = (v: unknown): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  return Number.isFinite(n) ? Math.round(n) : 0
}
const texto = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)

/**
 * Ordena las versiones de un vídeo: primero la de lado corto más cercano a
 * 720 sin bajar de él, luego las más pequeñas (por si la buena no cabe en 8
 * MB), y al final las más grandes. Nunca una de menos de 480: de fondo, a
 * pantalla completa, se vería pixelada.
 */
export function ordenarArchivos(archivos: ArchivoCandidato[]): ArchivoCandidato[] {
  const corto = (a: ArchivoCandidato) => Math.min(a.ancho, a.alto)
  const utiles = archivos.filter((a) => a.url && corto(a) >= 480)
  const suficientes = utiles
    .filter((a) => corto(a) >= LADO_CORTO_IDEAL)
    .sort((a, b) => corto(a) - corto(b))
  const pequenas = utiles
    .filter((a) => corto(a) < LADO_CORTO_IDEAL)
    .sort((a, b) => corto(b) - corto(a))
  return [...suficientes, ...pequenas]
}

function errorDeBanco(banco: NombreBanco, status: number, cuerpo: string): ContentOsError {
  const muestra = { muestra: cuerpo.slice(0, 200) }
  if (status === 401 || status === 403) {
    return new ContentOsError(
      `${banco === 'pexels' ? 'Pexels' : 'Pixabay'} no acepta la clave: revisa ${
        banco === 'pexels' ? 'PEXELS_API_KEY' : 'PIXABAY_API_KEY'
      } en Vercel.`,
      { class: 'needs_auth', provider: banco, status, detail: muestra },
    )
  }
  if (status === 429) {
    return new ContentOsError(`${banco}: demasiadas búsquedas seguidas, toca esperar`, {
      class: 'retryable',
      provider: banco,
      status,
      retryAfterMs: 60_000,
    })
  }
  return new ContentOsError(`${banco} respondió ${status}`, {
    class: status >= 500 ? 'retryable' : 'terminal',
    provider: banco,
    status,
    detail: muestra,
  })
}

// ---------------------------------------------------------------------------
// Pexels
// ---------------------------------------------------------------------------

export interface ConfigBanco {
  apiKey?: string | undefined
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

export class Pexels implements BancoDeMedios {
  readonly name = 'pexels' as const
  private readonly f: typeof fetch
  constructor(private readonly cfg: ConfigBanco) {
    this.f = cfg.fetchImpl ?? fetch
  }

  configurado(): boolean {
    return Boolean(this.cfg.apiKey)
  }

  async buscar(opts: BuscarMaterial): Promise<Candidato[]> {
    if (!this.cfg.apiKey) return []
    const vertical = opts.vertical ?? true
    const base =
      opts.tipo === 'video'
        ? 'https://api.pexels.com/videos/search'
        : 'https://api.pexels.com/v1/search'
    const u = new URL(base)
    u.searchParams.set('query', opts.consulta.slice(0, 100))
    u.searchParams.set('per_page', String(Math.min(30, opts.porPagina ?? 12)))
    if (vertical) u.searchParams.set('orientation', 'portrait')
    if (opts.tipo === 'video') u.searchParams.set('size', 'medium')

    const res = await this.f(u, {
      headers: { authorization: this.cfg.apiKey },
      signal: opts.signal ?? AbortSignal.timeout(this.cfg.timeoutMs ?? 20_000),
    })
    const cuerpo = await res.text()
    if (!res.ok) throw errorDeBanco('pexels', res.status, cuerpo)
    const datos = JSON.parse(cuerpo) as { videos?: unknown[]; photos?: unknown[] }

    const licencia = 'Licencia de Pexels (uso comercial libre)'
    if (opts.tipo === 'video') {
      return (datos.videos ?? []).flatMap((bruto): Candidato[] => {
        const v = bruto as Record<string, unknown>
        const usuario = (v['user'] ?? {}) as Record<string, unknown>
        const archivos = ordenarArchivos(
          ((v['video_files'] as unknown[]) ?? []).flatMap((x): ArchivoCandidato[] => {
            const a = x as Record<string, unknown>
            const url = texto(a['link'])
            const mime = texto(a['file_type']) ?? 'video/mp4'
            if (!url || mime !== 'video/mp4') return []
            return [
              { url, ancho: entero(a['width']), alto: entero(a['height']), bytes: null, mime },
            ]
          }),
        )
        const ancho = entero(v['width'])
        const alto = entero(v['height'])
        const vistaPrevia = texto(v['image'])
        if (!vistaPrevia || archivos.length === 0) return []
        if (vertical && ancho >= alto) return []
        return [
          {
            ref: `pexels:video:${String(v['id'])}`,
            tipo: 'video',
            vistaPrevia,
            ancho,
            alto,
            duracionMs: entero(v['duration']) * 1000 || null,
            etiquetas: [],
            credito: {
              proveedor: 'pexels',
              autor: texto(usuario['name']),
              autorUrl: texto(usuario['url']),
              pagina: texto(v['url']) ?? 'https://www.pexels.com',
              licencia,
            },
            archivos,
          },
        ]
      })
    }

    return (datos.photos ?? []).flatMap((bruto): Candidato[] => {
      const p = bruto as Record<string, unknown>
      const src = (p['src'] ?? {}) as Record<string, unknown>
      const grande = texto(src['large2x']) ?? texto(src['large'])
      const vistaPrevia = texto(src['medium']) ?? texto(src['small'])
      if (!grande || !vistaPrevia) return []
      const ancho = entero(p['width'])
      const alto = entero(p['height'])
      if (vertical && ancho >= alto) return []
      // `large2x` mide 1880 de ancho: se escala manteniendo la proporción.
      const escala = ancho > 0 ? Math.min(1, 1880 / ancho) : 1
      return [
        {
          ref: `pexels:foto:${String(p['id'])}`,
          tipo: 'foto',
          vistaPrevia,
          ancho,
          alto,
          duracionMs: null,
          etiquetas: texto(p['alt']) ? [texto(p['alt'])!] : [],
          credito: {
            proveedor: 'pexels',
            autor: texto(p['photographer']),
            autorUrl: texto(p['photographer_url']),
            pagina: texto(p['url']) ?? 'https://www.pexels.com',
            licencia,
          },
          archivos: [
            {
              url: grande,
              ancho: Math.round(ancho * escala),
              alto: Math.round(alto * escala),
              bytes: null,
              mime: 'image/jpeg',
            },
          ],
        },
      ]
    })
  }
}

// ---------------------------------------------------------------------------
// Pixabay
// ---------------------------------------------------------------------------

export class Pixabay implements BancoDeMedios {
  readonly name = 'pixabay' as const
  private readonly f: typeof fetch
  constructor(private readonly cfg: ConfigBanco) {
    this.f = cfg.fetchImpl ?? fetch
  }

  configurado(): boolean {
    return Boolean(this.cfg.apiKey)
  }

  async buscar(opts: BuscarMaterial): Promise<Candidato[]> {
    if (!this.cfg.apiKey) return []
    const vertical = opts.vertical ?? true
    const u = new URL(
      opts.tipo === 'video' ? 'https://pixabay.com/api/videos/' : 'https://pixabay.com/api/',
    )
    u.searchParams.set('key', this.cfg.apiKey)
    u.searchParams.set('q', opts.consulta.slice(0, 100))
    u.searchParams.set('per_page', String(Math.max(3, Math.min(50, opts.porPagina ?? 12))))
    u.searchParams.set('safesearch', 'true')
    if (opts.tipo === 'foto') {
      u.searchParams.set('image_type', 'photo')
      if (vertical) u.searchParams.set('orientation', 'vertical')
    }

    const res = await this.f(u, {
      signal: opts.signal ?? AbortSignal.timeout(this.cfg.timeoutMs ?? 20_000),
    })
    const cuerpo = await res.text()
    if (!res.ok) throw errorDeBanco('pixabay', res.status, cuerpo)
    const datos = JSON.parse(cuerpo) as { hits?: unknown[] }
    const licencia = 'Licencia de Pixabay (uso comercial libre)'

    return (datos.hits ?? []).flatMap((bruto): Candidato[] => {
      const h = bruto as Record<string, unknown>
      const etiquetas = (texto(h['tags']) ?? '')
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
      const credito: Credito = {
        proveedor: 'pixabay',
        autor: texto(h['user']),
        autorUrl:
          texto(h['user']) && h['user_id']
            ? `https://pixabay.com/users/${String(h['user'])}-${String(h['user_id'])}/`
            : null,
        pagina: texto(h['pageURL']) ?? 'https://pixabay.com',
        licencia,
      }

      if (opts.tipo === 'video') {
        const versiones = (h['videos'] ?? {}) as Record<string, Record<string, unknown>>
        const archivos = ordenarArchivos(
          ['large', 'medium', 'small', 'tiny'].flatMap((k): ArchivoCandidato[] => {
            const a = versiones[k]
            const url = a ? texto(a['url']) : null
            if (!a || !url) return []
            return [
              {
                url,
                ancho: entero(a['width']),
                alto: entero(a['height']),
                bytes: entero(a['size']) || null,
                mime: 'video/mp4',
              },
            ]
          }),
        )
        const vistaPrevia =
          texto(versiones['medium']?.['thumbnail']) ?? texto(versiones['small']?.['thumbnail'])
        const ref = archivos[0]
        if (!vistaPrevia || !ref) return []
        if (vertical && ref.ancho >= ref.alto) return []
        return [
          {
            ref: `pixabay:video:${String(h['id'])}`,
            tipo: 'video',
            vistaPrevia,
            ancho: ref.ancho,
            alto: ref.alto,
            duracionMs: entero(h['duration']) * 1000 || null,
            etiquetas,
            credito,
            archivos,
          },
        ]
      }

      const grande = texto(h['largeImageURL'])
      const vistaPrevia = texto(h['webformatURL']) ?? texto(h['previewURL'])
      if (!grande || !vistaPrevia) return []
      const ancho = entero(h['imageWidth'])
      const alto = entero(h['imageHeight'])
      if (vertical && ancho >= alto) return []
      // `largeImageURL` mide como mucho 1280 por el lado largo.
      const escala = Math.max(ancho, alto) > 0 ? Math.min(1, 1280 / Math.max(ancho, alto)) : 1
      return [
        {
          ref: `pixabay:foto:${String(h['id'])}`,
          tipo: 'foto',
          vistaPrevia,
          ancho,
          alto,
          duracionMs: null,
          etiquetas,
          credito,
          archivos: [
            {
              url: grande,
              ancho: Math.round(ancho * escala),
              alto: Math.round(alto * escala),
              bytes: null,
              mime: 'image/jpeg',
            },
          ],
        },
      ]
    })
  }
}

// ---------------------------------------------------------------------------
// Descargar
// ---------------------------------------------------------------------------

/**
 * Baja un archivo sin pasar de `maxBytes`. Si el servidor dice de antemano que
 * pesa más, ni se empieza; si no lo dice, se corta al pasarse. Devuelve `null`
 * si no cabe: quien llama prueba con la versión siguiente.
 */
export async function descargarMaterial(
  url: string,
  opts: { maxBytes?: number; signal?: AbortSignal; fetchImpl?: typeof fetch } = {},
): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const max = opts.maxBytes ?? MAX_BYTES_MATERIAL
  const f = opts.fetchImpl ?? fetch
  const res = await f(url, { signal: opts.signal ?? AbortSignal.timeout(60_000) })
  if (!res.ok) {
    throw new ContentOsError(`La descarga respondió ${res.status}`, {
      class: res.status >= 500 ? 'retryable' : 'terminal',
      status: res.status,
    })
  }
  const anunciado = Number(res.headers.get('content-length'))
  if (Number.isFinite(anunciado) && anunciado > max) {
    await res.body?.cancel().catch(() => {})
    return null
  }
  const mime = (res.headers.get('content-type') ?? '').split(';')[0]!.trim()
  const lector = res.body?.getReader()
  if (!lector) return null
  const trozos: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await lector.read()
    if (done) break
    total += value.byteLength
    if (total > max) {
      await lector.cancel().catch(() => {})
      return null
    }
    trozos.push(value)
  }
  const bytes = new Uint8Array(total)
  let pos = 0
  for (const t of trozos) {
    bytes.set(t, pos)
    pos += t.byteLength
  }
  return { bytes, mime }
}

/** Los bancos con clave puesta, Pexels primero. */
export function bancosDesdeEntorno(env: Record<string, string | undefined>): BancoDeMedios[] {
  return [
    new Pexels({ apiKey: env['PEXELS_API_KEY'] }),
    new Pixabay({ apiKey: env['PIXABAY_API_KEY'] }),
  ]
}
