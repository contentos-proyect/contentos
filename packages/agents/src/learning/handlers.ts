import type { StepHandler } from '@contentos/engine'
import type { Metricas, Publisher } from '@contentos/publish'
import { resolverPublisher, type FabricaEnVivo } from '../publish/vivo'
import { analizar, porQueNoAun, type Hallazgo, type Muestra } from './analisis'

/**
 * Medir y aprender.
 *
 * Dos pasos separados porque son dos ritmos distintos: las métricas se recogen
 * a menudo —una pieza sigue sumando visitas durante semanas— y el análisis solo
 * tiene sentido de vez en cuando, cuando hay material nuevo suficiente.
 *
 * Ninguno de los dos usa un modelo de lenguaje. Recoger números no lo necesita,
 * y sacar conclusiones con uno produciría respuestas convincentes también
 * cuando los datos no las sostienen. Ver `analisis.ts`.
 */

export interface LearningDeps {
  publishers: Publisher[]
  /** Igual que en publicación: lo que necesita la credencial del proyecto. */
  enVivo?: FabricaEnVivo
}

// ---------------------------------------------------------------------------
// 1 · Recoger métricas
// ---------------------------------------------------------------------------

const VACIO_METRICAS = (motivo: string | null) => ({
  medidas: 0,
  sinDatos: 0,
  sinSoporte: 0,
  motivo,
})

/**
 * Pregunta a cada plataforma cómo le está yendo a lo publicado.
 *
 * Guarda una INSTANTÁNEA por recogida, no una fila que se sobrescribe: un vídeo
 * hace la mitad de sus visitas en dos días y sigue sumando meses, y con una
 * sola fila no se distingue «arrancó fuerte» de «arrancó flojo y remontó».
 */
export function createAnalyticsCollect(deps: LearningDeps): StepHandler {
  return async (ctx) => {
    const publicadas = await ctx.db.run((sql) =>
      sql.query<{ id: string; platform: string; external_id: string }>(
        `select id, platform, external_id
           from publications
          where state = 'published' and external_id is not null
          order by published_at desc nulls last
          limit $1`,
        [Number(ctx.params['batch'] ?? 40)],
      ),
    )
    if (publicadas.length === 0) return VACIO_METRICAS('no hay nada publicado todavía')

    let medidas = 0
    let sinDatos = 0
    let sinSoporte = 0

    for (const pub of publicadas) {
      if (ctx.signal.aborted) break
      const publisher = await resolverPublisher(deps.publishers, deps.enVivo, ctx, pub.platform)
      if (!publisher?.metrics) {
        sinSoporte++
        continue
      }

      let m: Metricas | null | undefined
      try {
        m = await publisher.metrics(pub.external_id)
      } catch {
        // Un fallo al consultar no es un cero. Se salta y se reintenta en la
        // siguiente ronda; escribir un cero contaminaría todas las medias.
        sinDatos++
        continue
      }

      if (m === undefined) {
        sinSoporte++
        continue
      }
      if (m === null) {
        sinDatos++
        continue
      }

      await ctx.db.run((sql) =>
        sql.query(
          `insert into publication_metrics
             (project_id, publication_id, provider, views, reach, likes, comments, shares,
              saves, avg_watch_s, retention, ctr, followers_delta, raw)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
          [
            ctx.scope.projectId,
            pub.id,
            publisher.platform,
            m.views ?? null,
            m.reach ?? null,
            m.likes ?? null,
            m.comments ?? null,
            m.shares ?? null,
            m.saves ?? null,
            m.avgWatchS ?? null,
            m.retention ?? null,
            m.ctr ?? null,
            m.followersDelta ?? null,
            m.raw ? JSON.stringify(m.raw) : null,
          ],
        ),
      )
      medidas++
    }

    if (medidas > 0) {
      await ctx.emit({
        kind: 'analytics.collected',
        severity: 'info',
        summary: `Métricas recogidas de ${medidas} ${medidas === 1 ? 'publicación' : 'publicaciones'}`,
        data: { medidas, sinDatos, sinSoporte },
      })
    }

    return { medidas, sinDatos, sinSoporte, motivo: null }
  }
}

// ---------------------------------------------------------------------------
// 2 · Aprender
// ---------------------------------------------------------------------------

interface FilaMuestra {
  id: string
  platform: string
  published_at: string | null
  hook: string | null
  duration_s: number | null
  topics: string[] | null
  hashtags: string[] | null
  views: string | null
  reach: string | null
  likes: string | null
}

const VACIO_APRENDIZAJE = (motivo: string | null) => ({
  hallazgos: 0,
  nuevos: 0,
  muestra: 0,
  motivo,
})

/**
 * Saca conclusiones de lo medido, o dice por qué todavía no puede.
 *
 * Lo segundo es lo normal durante las primeras semanas, y es una respuesta
 * legítima. Un sistema que siempre encuentra un patrón es un horóscopo.
 */
export const learningAnalyze: StepHandler = async (ctx) => {
  const filas = await ctx.db.run((sql) =>
    sql.query<FilaMuestra>(
      // Se toma la ÚLTIMA instantánea de cada publicación: es la foto más
      // completa. Comparar una pieza de ayer contra una de hace un mes por sus
      // cifras actuales favorece a la vieja, pero eso es lo que hay hasta tener
      // volumen para comparar a igualdad de días de vida.
      `select p.id, p.platform, p.published_at, s.hook, s.duration_s,
              i.topics, c.hashtags,
              m.views::text as views, m.reach::text as reach, m.likes::text as likes
         from publications p
         join lateral (
           select * from publication_metrics pm
            where pm.publication_id = p.id
            order by pm.at desc limit 1
         ) m on true
         left join scripts s on s.id = p.script_id
         left join content_ideas i on i.id = s.idea_id
         left join social_copy c on c.script_id = s.id and c.platform = p.platform
        where p.state = 'published'`,
    ),
  )

  const muestras: Muestra[] = filas
    .map((f): Muestra | null => {
      // La métrica objetivo, con degradación: alcance si lo hay, si no visitas,
      // si no interacciones. Una fila sin ninguna de las tres no aporta nada y
      // se descarta en vez de entrar como cero.
      const bruto = Number(f.reach ?? f.views ?? f.likes ?? 0)
      if (!Number.isFinite(bruto) || bruto <= 0) return null
      const cuando = f.published_at ? new Date(f.published_at) : null
      return {
        publicationId: f.id,
        plataforma: f.platform,
        hora: cuando ? cuando.getHours() : 12,
        diaSemana: cuando ? cuando.getDay() : 3,
        largoGancho: f.hook?.length ?? 0,
        duracionS: f.duration_s,
        temas: f.topics ?? [],
        etiquetas: (f.hashtags ?? []).map((h) => h.toLowerCase()),
        bruto,
      }
    })
    .filter((m): m is Muestra => m !== null)

  const excusa = porQueNoAun(muestras)
  if (excusa) return VACIO_APRENDIZAJE(excusa)

  const hallazgos = analizar(muestras)
  if (hallazgos.length === 0) {
    return VACIO_APRENDIZAJE(
      `Hay ${muestras.length} publicaciones medidas, pero ninguna diferencia clara todavía. ` +
        `Ninguna agrupación supera al ruido.`,
    )
  }

  let nuevos = 0
  for (const h of hallazgos) {
    const fila = await ctx.db.run((sql) =>
      sql.maybeOne<{ nuevo: boolean }>(
        // La misma conclusión no se repite: se actualiza con la muestra nueva.
        // Sin esto el panel sería la misma frase cien veces.
        `insert into learnings
           (project_id, kind, statement, evidence, sample_size, confidence)
         values ($1,$2,$3,$4,$5,$6)
         on conflict (project_id, kind, statement) do update
            set evidence = excluded.evidence,
                sample_size = excluded.sample_size,
                confidence = excluded.confidence
         returning (xmax = 0) as nuevo`,
        [
          ctx.scope.projectId,
          h.kind,
          h.statement,
          JSON.stringify({
            grupos: h.grupos,
            mejor: h.mejor,
            mejora: h.mejora,
            metrica: 'alcance',
          }),
          h.muestra,
          h.confianza,
        ],
      ),
    )
    if (fila?.nuevo) nuevos++
  }

  await ctx.emit({
    kind: 'learning.found',
    severity: 'info',
    summary:
      hallazgos.length === 1
        ? `Un patrón encontrado: ${hallazgos[0]!.statement}`
        : `${hallazgos.length} patrones encontrados sobre ${muestras.length} publicaciones`,
    data: { hallazgos: hallazgos.map((h) => h.statement), muestra: muestras.length },
  })

  return { hallazgos: hallazgos.length, nuevos, muestra: muestras.length, motivo: null }
}

export type { Hallazgo }
