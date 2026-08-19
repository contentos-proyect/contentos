import type { ProjectId } from '@contentos/core'
import type { Db } from '@contentos/db'

/**
 * Búsqueda sobre la base de conocimiento de UN proyecto.
 *
 * Responde a la pregunta de la §20 del documento maestro: "¿qué encontraste
 * sobre vacas en las últimas 10 horas?" — con citas reales, no con una
 * alucinación bien redactada.
 *
 * De momento es léxica (tsvector). La semántica se activa cuando haya un
 * proveedor de embeddings configurado; la columna y el índice ya existen.
 */
export interface KnowledgeQuery {
  text?: string | undefined
  sinceHours?: number | undefined
  topics?: string[] | undefined
  claimTypes?: string[] | undefined
  limit?: number | undefined
}

export interface KnowledgeHit {
  id: string
  title: string
  summary: string | null
  url: string | null
  topics: string[]
  claim_type: string
  relevance: number | null
  confidence: number | null
  evidence_count: number
  enrichment: string
  published_at: string | null
  observed_at: string
  source_label: string | null
  rank: number
}

export async function searchKnowledge(
  db: Db,
  projectId: ProjectId,
  q: KnowledgeQuery = {},
): Promise<KnowledgeHit[]> {
  const desde = new Date(Date.now() - (q.sinceHours ?? 24) * 3600_000)
  const limite = Math.min(q.limit ?? 30, 200)
  const texto = q.text?.trim() || null

  return db.withProject(projectId, (sql) =>
    sql.query<KnowledgeHit>(
      `select k.id, k.title, k.summary, k.url, k.topics, k.claim_type,
              k.relevance, k.confidence, k.evidence_count, k.enrichment,
              k.published_at, k.observed_at,
              s.label as source_label,
              case when $2::text is null then 0
                   else ts_rank(k.search_tsv, websearch_to_tsquery('simple', $2)) end as rank
         from knowledge_items k
         left join sources s on s.id = k.source_id
        where k.observed_at >= $1
          and ($2::text is null or k.search_tsv @@ websearch_to_tsquery('simple', $2))
          and ($3::text[] is null or k.topics && $3::text[])
          and ($4::text[] is null or k.claim_type = any($4::text[]))
          and (k.expires_at is null or k.expires_at > now())
        order by rank desc, k.evidence_count desc, k.observed_at desc
        limit $5`,
      [
        desde,
        texto,
        q.topics && q.topics.length > 0 ? q.topics : null,
        q.claimTypes && q.claimTypes.length > 0 ? q.claimTypes : null,
        limite,
      ],
    ),
  )
}

export interface ResearchSummary {
  windowHours: number
  total: number
  enriched: number
  byClaimType: { claim_type: string; n: number }[]
  topTopics: { topic: string; n: number }[]
  topSources: { label: string; n: number }[]
  corroborated: number
}

/** Cifras para el resumen "durante tu ausencia" de un proyecto. */
export async function researchSummary(
  db: Db,
  projectId: ProjectId,
  hours = 24,
): Promise<ResearchSummary> {
  const desde = new Date(Date.now() - hours * 3600_000)

  return db.withProject(projectId, async (sql) => {
    const totales = await sql.one<{ total: string; enriched: string; corroborated: string }>(
      `select count(*)::text as total,
              count(*) filter (where enrichment = 'llm')::text as enriched,
              count(*) filter (where evidence_count > 1)::text as corroborated
         from knowledge_items where observed_at >= $1`,
      [desde],
    )
    const porTipo = await sql.query<{ claim_type: string; n: string }>(
      `select claim_type, count(*)::text as n from knowledge_items
        where observed_at >= $1 group by claim_type order by count(*) desc`,
      [desde],
    )
    const temas = await sql.query<{ topic: string; n: string }>(
      `select unnest(topics) as topic, count(*)::text as n from knowledge_items
        where observed_at >= $1 group by 1 order by count(*) desc limit 10`,
      [desde],
    )
    const fuentes = await sql.query<{ label: string; n: string }>(
      `select coalesce(s.label, s.uri, 'desconocida') as label, count(*)::text as n
         from knowledge_items k left join sources s on s.id = k.source_id
        where k.observed_at >= $1 group by 1 order by count(*) desc limit 8`,
      [desde],
    )

    return {
      windowHours: hours,
      total: Number(totales.total),
      enriched: Number(totales.enriched),
      corroborated: Number(totales.corroborated),
      byClaimType: porTipo.map((r) => ({ claim_type: r.claim_type, n: Number(r.n) })),
      topTopics: temas.map((r) => ({ topic: r.topic, n: Number(r.n) })),
      topSources: fuentes.map((r) => ({ label: r.label, n: Number(r.n) })),
    }
  })
}

export interface SourceStats {
  id: string
  label: string | null
  uri: string
  kind: string
  enabled: boolean
  trust_tier: number
  backoff_level: number
  next_run_at: string
  last_fetch_at: string | null
  fetch_count: number
  yield_count: number
  consecutive_empty: number
  last_error: unknown
}

export async function listSources(db: Db, projectId: ProjectId): Promise<SourceStats[]> {
  return db.withProject(projectId, (sql) =>
    sql.query<SourceStats>(
      `select id, label, uri, kind, enabled, trust_tier, backoff_level, next_run_at,
              last_fetch_at, fetch_count, yield_count, consecutive_empty, last_error
         from sources order by enabled desc, next_run_at asc`,
    ),
  )
}

export async function addSource(
  db: Db,
  projectId: ProjectId,
  input: { uri: string; label?: string; kind?: string; trustTier?: number; intervalS?: number },
): Promise<string | null> {
  const row = await db.withProject(projectId, (sql) =>
    sql.maybeOne<{ id: string }>(
      `insert into sources (project_id, kind, uri, label, trust_tier, base_interval_s)
       values ($1,$2,$3,$4,$5,$6)
       on conflict (project_id, uri) do nothing
       returning id`,
      [
        projectId,
        input.kind ?? 'rss',
        input.uri,
        input.label ?? null,
        input.trustTier ?? 3,
        input.intervalS ?? 900,
      ],
    ),
  )
  return row?.id ?? null
}
