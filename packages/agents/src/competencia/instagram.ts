/**
 * Datos de una cuenta de Instagram por la vía oficial: Business Discovery.
 *
 * Con la cuenta de Meta del proyecto conectada, la API de Meta devuelve de
 * cualquier cuenta PROFESIONAL (empresa o creador) sus seguidores, su
 * biografía y sus últimas publicaciones con me gusta y comentarios. Es lo que
 * el muro de inicio de sesión no deja leer desde el servidor, pero pedido por
 * la puerta, sin disfrazarse de navegador.
 *
 * Las métricas se calculan aquí y no en el modelo: una media la hace mejor
 * una suma que un modelo de lenguaje, y así el análisis no inventa cifras.
 * Lo usan la pantalla de Referencias (un enlace, cuando alguien lo pega) y el
 * vigilante de la competencia (todas las cuentas, cada día).
 */

const GRAPH = 'https://graph.facebook.com/v21.0'

const RESERVADAS = new Set([
  'p',
  'reel',
  'reels',
  'tv',
  'stories',
  'explore',
  'accounts',
  'direct',
  'about',
  'legal',
  'developer',
])

export function usuarioDeInstagram(url: string): string | null {
  const primero = new URL(url).pathname.split('/').filter(Boolean)[0]
  if (!primero || RESERVADAS.has(primero.toLowerCase())) return null
  return /^[A-Za-z0-9._]{1,30}$/.test(primero) ? primero : null
}

/**
 * Las cuentas de Instagram que hay en «Competidores y referencias»: `@usuario`
 * o un enlace a instagram.com. Un nombre suelto no cuenta: «Zara» es una marca,
 * no necesariamente su usuario, y preguntar por la cuenta equivocada es peor
 * que no preguntar.
 */
export function cuentasDeReferencias(referencias: readonly string[]): string[] {
  const cuentas: string[] = []
  for (const ref of referencias) {
    for (const trozo of ref.split(/[\s,;]+/).filter(Boolean)) {
      let usuario: string | null = null
      const arroba = /^@([A-Za-z0-9._]{1,30})$/.exec(trozo)
      if (arroba) usuario = arroba[1]!
      else if (/(^|\.|\/)instagram\.com\//i.test(trozo)) {
        try {
          usuario = usuarioDeInstagram(/^https?:\/\//i.test(trozo) ? trozo : `https://${trozo}`)
        } catch {
          usuario = null
        }
      }
      if (usuario && !cuentas.some((c) => c.toLowerCase() === usuario!.toLowerCase())) {
        cuentas.push(usuario)
      }
    }
  }
  return cuentas
}

export interface PublicacionIG {
  texto: string
  meGusta: number | null
  comentarios: number
  fecha: string
  formato: string
  enlace: string
}

export interface DatosIG {
  usuario: string
  nombre: string | null
  biografia: string | null
  web: string | null
  seguidores: number | null
  siguiendo: number | null
  publicaciones: number | null
  analizadas: number
  mediaMeGusta: number | null
  mediaComentarios: number | null
  /** (me gusta + comentarios) medios por publicación, sobre seguidores, en %. */
  interaccionPct: number | null
  porSemana: number | null
  formatos: { formato: string; n: number; mediaInteracciones: number }[]
  hashtags: string[]
  mejores: PublicacionIG[]
}

export class ErrorGraph extends Error {
  constructor(
    message: string,
    readonly codigo: number | null,
  ) {
    super(message)
  }
}

export async function graph(
  ruta: string,
  token: string,
  buscar: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  // El token va en la cabecera, no en la URL: las URLs acaban en los registros.
  // `cache` no está en los tipos de Node, pero Next lo lee: sin él, la web
  // podría servir los datos de ayer de una cuenta desde su caché.
  const init: RequestInit & { cache?: string } = {
    headers: { authorization: `Bearer ${token}` },
    signal: signal ?? AbortSignal.timeout(15_000),
    cache: 'no-store',
  }
  const r = await buscar(`${GRAPH}${ruta}`, init)
  const cuerpo = (await r.json().catch(() => ({}))) as Record<string, unknown>
  if (!r.ok) {
    const e = (cuerpo['error'] ?? {}) as { message?: string; code?: number }
    throw new ErrorGraph(e.message ?? `HTTP ${r.status}`, e.code ?? null)
  }
  return cuerpo
}

const media = (xs: number[]): number | null =>
  xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null

function formatoDe(m: { media_type?: string; media_product_type?: string }): string {
  if (m.media_product_type === 'REELS') return 'reel'
  if (m.media_type === 'CAROUSEL_ALBUM') return 'carrusel'
  if (m.media_type === 'VIDEO') return 'vídeo'
  return 'foto'
}

export interface MediaCruda {
  caption?: string
  like_count?: number
  comments_count?: number
  timestamp?: string
  media_type?: string
  media_product_type?: string
  permalink?: string
}

export function calcularMetricas(perfil: Record<string, unknown>, crudas: MediaCruda[]): DatosIG {
  const num = (v: unknown) => (typeof v === 'number' ? v : null)
  const txt = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  const seguidores = num(perfil['followers_count'])

  const pubs: PublicacionIG[] = crudas.map((m) => ({
    texto: (m.caption ?? '').slice(0, 400),
    meGusta: num(m.like_count),
    comentarios: num(m.comments_count) ?? 0,
    fecha: m.timestamp ?? '',
    formato: formatoDe(m),
    enlace: m.permalink ?? '',
  }))
  const interacciones = (p: PublicacionIG) => (p.meGusta ?? 0) + p.comentarios

  const mediaMeGusta = media(pubs.flatMap((p) => (p.meGusta === null ? [] : [p.meGusta])))
  const mediaComentarios = media(pubs.map((p) => p.comentarios))

  const fechas = pubs
    .map((p) => Date.parse(p.fecha))
    .filter(Number.isFinite)
    .sort((a, b) => a - b)
  const dias = fechas.length >= 2 ? (fechas.at(-1)! - fechas[0]!) / 86_400_000 : 0
  const porSemana = dias >= 1 ? Math.round((fechas.length / (dias / 7)) * 10) / 10 : null

  const grupos = new Map<string, PublicacionIG[]>()
  for (const p of pubs) grupos.set(p.formato, [...(grupos.get(p.formato) ?? []), p])

  const cuenta = new Map<string, number>()
  for (const p of pubs) {
    for (const h of p.texto.match(/#[\p{L}\p{N}_]+/gu) ?? []) {
      const k = h.toLowerCase()
      cuenta.set(k, (cuenta.get(k) ?? 0) + 1)
    }
  }

  return {
    usuario: txt(perfil['username']) ?? '',
    nombre: txt(perfil['name']),
    biografia: txt(perfil['biography']),
    web: txt(perfil['website']),
    seguidores,
    siguiendo: num(perfil['follows_count']),
    publicaciones: num(perfil['media_count']),
    analizadas: pubs.length,
    mediaMeGusta,
    mediaComentarios,
    interaccionPct:
      seguidores && pubs.length
        ? Math.round((((mediaMeGusta ?? 0) + (mediaComentarios ?? 0)) / seguidores) * 10_000) / 100
        : null,
    porSemana,
    formatos: [...grupos.entries()]
      .map(([formato, ps]) => ({
        formato,
        n: ps.length,
        mediaInteracciones: media(ps.map(interacciones)) ?? 0,
      }))
      .sort((a, b) => b.n - a.n),
    hashtags: [...cuenta.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([h]) => h),
    mejores: [...pubs].sort((a, b) => interacciones(b) - interacciones(a)).slice(0, 5),
  }
}

/**
 * Business Discovery se pide DESDE una cuenta profesional propia (`desde`):
 * Meta contesta por otra cuenta solo a quien tiene una.
 */
export async function descubrirCuenta(
  desde: string,
  usuario: string,
  token: string,
  buscar: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<DatosIG> {
  const campos =
    `business_discovery.username(${usuario}){username,name,biography,website,followers_count,` +
    'follows_count,media_count,media.limit(30){caption,like_count,comments_count,timestamp,' +
    'media_type,media_product_type,permalink}}'
  const r = await graph(`/${desde}?fields=${encodeURIComponent(campos)}`, token, buscar, signal)
  const perfil = (r['business_discovery'] ?? {}) as Record<string, unknown>
  const crudas = ((perfil['media'] as { data?: MediaCruda[] } | undefined)?.data ?? []).slice(0, 30)
  return calcularMetricas(perfil, crudas)
}

/** Los datos, en texto para el modelo. */
export function materialDeInstagram(d: DatosIG): string {
  const lineas = [
    `Datos OFICIALES de Instagram (API de Meta) de @${d.usuario}${d.nombre ? ` (${d.nombre})` : ''}:`,
    d.biografia && `Biografía: ${d.biografia}`,
    d.web && `Web: ${d.web}`,
    `Seguidores: ${d.seguidores ?? '¿?'} · Siguiendo: ${d.siguiendo ?? '¿?'} · Publicaciones: ${d.publicaciones ?? '¿?'}`,
    `Últimas ${d.analizadas} publicaciones: media de me gusta ${d.mediaMeGusta ?? 'oculta'}, media de comentarios ${d.mediaComentarios ?? 0}, interacción ${d.interaccionPct ?? '¿?'}% sobre seguidores, ${d.porSemana ?? '¿?'} publicaciones por semana.`,
    d.formatos.length &&
      `Formatos: ${d.formatos.map((f) => `${f.formato} ×${f.n} (media ${f.mediaInteracciones} interacciones)`).join(', ')}`,
    d.hashtags.length && `Hashtags más usados: ${d.hashtags.join(' ')}`,
    d.mejores.length &&
      'Publicaciones con más interacción:\n' +
        d.mejores
          .map(
            (p, i) =>
              `${i + 1}. [${p.formato}, ${p.fecha.slice(0, 10)}] ${p.meGusta ?? '¿?'} me gusta, ${p.comentarios} comentarios. Texto: ${p.texto.replace(/\s+/g, ' ').slice(0, 300) || '(sin texto)'}`,
          )
          .join('\n'),
  ]
  return lineas.filter(Boolean).join('\n')
}
