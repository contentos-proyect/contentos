import 'server-only'
import type { ProjectId } from '@contentos/core'
import { leerCredencial } from './oauth'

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

export type ResultadoIG =
  | { estado: 'sin-conexion' }
  | { estado: 'error'; motivo: string }
  | { estado: 'ok'; datos: DatosIG }

class ErrorGraph extends Error {
  constructor(
    message: string,
    readonly codigo: number | null,
  ) {
    super(message)
  }
}

async function graph(ruta: string, token: string): Promise<Record<string, unknown>> {
  // El token va en la cabecera, no en la URL: las URLs acaban en los registros.
  const r = await fetch(`${GRAPH}${ruta}`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15_000),
    cache: 'no-store',
  })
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

interface MediaCruda {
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

export async function perfilInstagram(projectId: ProjectId, usuario: string): Promise<ResultadoIG> {
  let token: string
  try {
    const cred = await leerCredencial(projectId, 'meta')
    if (!cred?.accessToken) return { estado: 'sin-conexion' }
    token = cred.accessToken
  } catch {
    return { estado: 'sin-conexion' }
  }

  try {
    // Business Discovery se pide DESDE una cuenta profesional propia: la que
    // esté vinculada a alguna de las páginas de Facebook del usuario.
    const paginas = await graph(
      '/me/accounts?fields=instagram_business_account{id,username}&limit=100',
      token,
    )
    const propia = ((paginas['data'] as { instagram_business_account?: { id?: string } }[]) ?? [])
      .map((p) => p.instagram_business_account?.id)
      .find(Boolean)
    if (!propia) {
      return {
        estado: 'error',
        motivo:
          'Meta está conectado, pero ninguna de tus páginas de Facebook tiene una cuenta de Instagram profesional vinculada.',
      }
    }

    const campos =
      `business_discovery.username(${usuario}){username,name,biography,website,followers_count,` +
      'follows_count,media_count,media.limit(30){caption,like_count,comments_count,timestamp,' +
      'media_type,media_product_type,permalink}}'
    const r = await graph(`/${propia}?fields=${encodeURIComponent(campos)}`, token)
    const perfil = (r['business_discovery'] ?? {}) as Record<string, unknown>
    const crudas = ((perfil['media'] as { data?: MediaCruda[] } | undefined)?.data ?? []).slice(
      0,
      30,
    )
    return { estado: 'ok', datos: calcularMetricas(perfil, crudas) }
  } catch (err) {
    if (err instanceof ErrorGraph && err.codigo === 190) {
      return {
        estado: 'error',
        motivo: 'La conexión con Meta caducó o se revocó. Vuelve a conectar Meta en Conexiones.',
      }
    }
    if (err instanceof ErrorGraph && err.codigo === 110) {
      return {
        estado: 'error',
        motivo: `Meta no da datos de @${usuario}: solo funciona con cuentas profesionales (empresa o creador) que existan.`,
      }
    }
    return {
      estado: 'error',
      motivo:
        `Meta respondió con un error: ${err instanceof Error ? err.message : String(err)}`.slice(
          0,
          300,
        ),
    }
  }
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
