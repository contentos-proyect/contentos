import { parseWorkflowSpec } from '@contentos/core'
import type { StepHandler, StepContext } from '@contentos/engine'
import { tokenDeMeta, tokenDePagina } from '../publish/vivo'
import { accesoGoogle } from '../google/acceso'
import { enmascararSecretos } from '../gino/orden'

type Red = 'instagram' | 'facebook' | 'youtube'
interface Canal {
  id: string
  platform: Red
  external_account_id: string
}
interface Entrada {
  id: string
  title: string
  caption: string
  url: string
  date: string
}
export interface HistorialDeps {
  fetch?: typeof fetch
  env?: Record<string, string | undefined>
  token?: (ctx: StepContext, canal: Canal) => Promise<string>
}
function enlaceValido(url: string, red: Red) {
  try {
    const u = new URL(url)
    return (
      u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      {
        instagram: ['instagram.com', 'www.instagram.com'],
        facebook: ['facebook.com', 'www.facebook.com'],
        youtube: ['youtube.com', 'www.youtube.com'],
      }[red].includes(u.hostname)
    )
  } catch {
    return false
  }
}
export function createSyncHistory(deps: HistorialDeps = {}): StepHandler {
  const f = deps.fetch ?? fetch
  return async (ctx) => {
    const canales = await ctx.db.run((sql) =>
      sql.query<Canal>(
        `select id,platform,external_account_id from channels where status='connected' and platform in ('instagram','facebook','youtube') order by created_at limit 6`,
      ),
    )
    let importadas = 0
    const avisos: string[] = []
    for (const c of canales) {
      if (ctx.signal.aborted) break
      try {
        const token = deps.token
          ? await deps.token(ctx, c)
          : c.platform === 'youtube'
            ? await accesoGoogle(ctx.db, ctx.scope.projectId, deps.env ?? process.env, ctx.signal)
            : c.platform === 'facebook'
              ? await tokenDePagina(ctx, c.external_account_id)
              : await tokenDeMeta(ctx, 'instagram')
        async function get<T>(url: string): Promise<T> {
          const r = await f(url, {
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(12_000)]),
            redirect: 'error',
          })
          if (!r.ok) throw new Error('No se pudo leer el historial con los permisos actuales')
          return r.json() as Promise<T>
        }
        let posts: Entrada[] = []
        if (c.platform === 'youtube') {
          const me = await get<{
            items?: { id: string; contentDetails?: { relatedPlaylists?: { uploads?: string } } }[]
          }>('https://www.googleapis.com/youtube/v3/channels?part=contentDetails&mine=true')
          const canal = me.items?.find((x) => x.id === c.external_account_id),
            uploads = canal?.contentDetails?.relatedPlaylists?.uploads
          if (!uploads) throw new Error('La cuenta de Google no coincide con este canal')
          const data = await get<{
            items?: {
              snippet?: {
                title?: string
                description?: string
                resourceId?: { videoId?: string }
                publishedAt?: string
              }
              contentDetails?: { videoPublishedAt?: string }
            }[]
            nextPageToken?: string
          }>(
            `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&maxResults=50&playlistId=${encodeURIComponent(uploads)}`,
          )
          if (data.nextPageToken) avisos.push('YouTube: se revisaron sólo las últimas 50 piezas')
          posts = (data.items ?? []).flatMap((x) =>
            x.snippet?.resourceId?.videoId
              ? [
                  {
                    id: x.snippet.resourceId.videoId,
                    title: x.snippet.title ?? '',
                    caption: x.snippet.description ?? '',
                    url: `https://www.youtube.com/watch?v=${encodeURIComponent(x.snippet.resourceId.videoId)}`,
                    date: x.contentDetails?.videoPublishedAt ?? x.snippet.publishedAt ?? '',
                  },
                ]
              : [],
          )
        } else {
          if (!/^\d+$/.test(c.external_account_id))
            throw new Error('Identificador de canal inválido')
          const ruta =
            c.platform === 'instagram'
              ? 'media?fields=id,caption,timestamp,permalink'
              : 'published_posts?fields=id,message,created_time,permalink_url'
          const data = await get<{
            data?: {
              id?: string
              caption?: string
              message?: string
              timestamp?: string
              created_time?: string
              permalink?: string
              permalink_url?: string
            }[]
            paging?: { next?: string }
          }>(`https://graph.facebook.com/v21.0/${c.external_account_id}/${ruta}&limit=50`)
          if (data.paging?.next)
            avisos.push(`${c.platform}: se revisaron sólo las últimas 50 piezas`)
          posts = (data.data ?? []).flatMap((x) =>
            x.id
              ? [
                  {
                    id: x.id,
                    title: (x.caption ?? x.message ?? 'Publicación').slice(0, 150),
                    caption: x.caption ?? x.message ?? '',
                    url: x.permalink ?? x.permalink_url ?? '',
                    date: x.timestamp ?? x.created_time ?? '',
                  },
                ]
              : [],
          )
        }
        for (const post of posts.slice(0, 50)) {
          if (
            post.id.length > 300 ||
            !enlaceValido(post.url, c.platform) ||
            !Number.isFinite(Date.parse(post.date)) ||
            Date.parse(post.date) > Date.now() + 300_000
          )
            continue
          await ctx.db.run((sql) =>
            sql.query(
              `insert into channel_post_history(project_id,channel_id,external_id,title,caption,permalink,posted_at)
            values($1,$2,$3,$4,$5,$6,$7) on conflict(project_id,channel_id,external_id) do update set title=excluded.title,caption=excluded.caption,permalink=excluded.permalink,imported_at=now()`,
              [
                ctx.scope.projectId,
                c.id,
                post.id,
                enmascararSecretos(post.title).slice(0, 150),
                enmascararSecretos(post.caption).slice(0, 5000),
                post.url,
                new Date(post.date),
              ],
            ),
          )
          importadas++
        }
      } catch {
        avisos.push(`${c.platform}: historial no confirmado; revisa Conexiones y permisos`)
      }
    }
    return { canales: canales.length, importadas, avisos, analisisVisual: false }
  }
}
export const HISTORIAL_WORKFLOW = parseWorkflowSpec({
  key: 'history.sync',
  version: 1,
  description: 'Importa textos y enlaces oficiales de las cuentas conectadas, sin publicar',
  concurrency: { key: 'project', limit: 1 },
  steps: [
    { key: 'historial', uses: 'history.sync', capability: 'WRITE', timeoutS: 180, retries: 0 },
  ],
})
