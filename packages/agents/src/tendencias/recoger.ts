import { ContentOsError, type JsonObject } from '@contentos/core'
import type { StepHandler, StepContext } from '@contentos/engine'
import { accesoGoogle } from '../google/acceso'

export interface Tendencia {
  id: string
  title: string
  views: number
  likes: number | null
}
/** Solo cifras de la API oficial; nunca inventar crecimiento desde una única muestra. */
export function tendenciasDeRespuesta(value: unknown): Tendencia[] {
  const items = (value as { items?: unknown[] })?.items
  if (!Array.isArray(items)) return []
  return items.flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return []
    const v = item as {
      id?: unknown
      snippet?: { title?: unknown }
      statistics?: { viewCount?: unknown; likeCount?: unknown }
    }
    const contador = (value: unknown): number | null => {
      if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value)))
        return null
      const n = Number(value)
      return Number.isSafeInteger(n) && n >= 0 ? n : null
    }
    const views = contador(v.statistics?.viewCount)
    const likes = contador(v.statistics?.likeCount)
    if (
      typeof v.id !== 'string' ||
      !/^[\w-]{11}$/.test(v.id) ||
      typeof v.snippet?.title !== 'string' ||
      views === null
    )
      return []
    return [{ id: v.id, title: v.snippet.title.slice(0, 200), views, likes }]
  })
}

export function createTendencias(
  deps: { fetch?: typeof fetch; token?: (ctx: StepContext) => Promise<string> } = {},
): StepHandler {
  return async (ctx): Promise<JsonObject> => {
    const ultima = await ctx.db.run((sql) =>
      sql.maybeOne(
        `select id from trend_snapshots where observed_at>now()-interval '20 hours' limit 1`,
      ),
    )
    if (ultima) return { observadas: 0, conocimiento: 0, motivo: 'muestra diaria ya recogida' }
    if (!deps.token) {
      const cred = await ctx.db.run((sql) =>
        sql.maybeOne(`select id from credentials where provider='google' limit 1`),
      )
      if (!cred)
        return {
          observadas: 0,
          conocimiento: 0,
          motivo: 'Google no está conectado; conecta YouTube',
        }
    }
    const token = deps.token
      ? await deps.token(ctx)
      : await accesoGoogle(ctx.db, ctx.scope.projectId, process.env, ctx.signal)
    const region = String(ctx.params['region'] ?? 'VE')
    if (!/^[A-Z]{2}$/.test(region))
      throw new ContentOsError('Región de YouTube inválida', { class: 'terminal' })
    const res = await (deps.fetch ?? fetch)(
      `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics&chart=mostPopular&regionCode=${region}&maxResults=25`,
      { headers: { Authorization: `Bearer ${token}` }, signal: ctx.signal },
    )
    if (!res.ok)
      throw new ContentOsError(`YouTube tendencias respondió ${res.status}`, {
        class: res.status === 401 || res.status === 403 ? 'needs_auth' : 'retryable',
        provider: 'youtube',
      })
    const rows = tendenciasDeRespuesta(await res.json())
    const config = await ctx.db.run((sql) =>
      sql.maybeOne<{ config: JsonObject }>(`select config from project_config limit 1`),
    )
    const content = config?.config['content'] as JsonObject | undefined
    const topics = Array.isArray(content?.['topics'])
      ? content['topics'].filter((s): s is string => typeof s === 'string' && s.trim().length >= 3)
      : []
    let conocimiento = 0
    for (const row of rows) {
      const url = `https://www.youtube.com/watch?v=${row.id}`
      await ctx.db.run(async (sql) => {
        const prev = await sql.maybeOne<{ views: string; observed_at: string }>(
          `select views,observed_at from trend_snapshots where provider='youtube' and external_id=$1 order by observed_at desc limit 1`,
          [row.id],
        )
        await sql.query(
          `insert into trend_snapshots(project_id,provider,external_id,title,url,views,likes) values($1,'youtube',$2,$3,$4,$5,$6)`,
          [ctx.scope.projectId, row.id, row.title, url, row.views, row.likes],
        )
        const relevant = topics.filter((t) =>
          row.title.toLocaleLowerCase('es').includes(t.toLocaleLowerCase('es')),
        )
        if (!relevant.length) return
        const crecimiento =
          prev && row.views >= Number(prev.views)
            ? `; aumento observado: ${row.views - Number(prev.views)} desde ${new Date(prev.observed_at).toISOString()}`
            : ''
        const resumen = `YouTube mostPopular (${region}): ${row.views} visualizaciones observadas${crecimiento}. Selección de música, cine y videojuegos; no mide tendencias generales del nicho ni prueba eficacia para esta marca.`
        const inserted = await sql.query(
          `insert into knowledge_items(project_id,url,title,summary,body,lang,topics,entities,relevance,confidence,claim_type,source_tier,expires_at,enrichment)
          select $1,$2,$3,$4,$4,'es',$5,'{}',0.5,0.9,'fact',1,now()+interval '7 days','raw'
          where not exists(select 1 from knowledge_items where url=$2 and observed_at>now()-interval '7 days') returning id`,
          [ctx.scope.projectId, url, row.title, resumen, relevant],
        )
        conocimiento += inserted.length
      })
    }
    await ctx.emit({
      kind: 'trends.observed',
      severity: 'info',
      summary: `Tendencias: ${rows.length} vídeos medidos, ${conocimiento} relevantes para los temas configurados`,
      data: { region, observadas: rows.length, conocimiento },
    })
    return {
      observadas: rows.length,
      conocimiento,
      region,
      fuente: 'youtube-mostPopular',
      alcance: 'música, cine y videojuegos; no es una clasificación general del nicho',
    }
  }
}
