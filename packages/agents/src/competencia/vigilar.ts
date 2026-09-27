import type { JsonObject } from '@contentos/core'
import type { StepHandler } from '@contentos/engine'
import { leerCredencial } from '../credenciales'
import {
  cuentasDeReferencias,
  descubrirCuenta,
  ErrorGraph,
  materialDeInstagram,
  type DatosIG,
} from './instagram'

/**
 * Vigilar a la competencia sin que nadie pegue enlaces uno a uno.
 *
 * Las cuentas salen de «Competidores y referencias» en Ajustes (`@usuario` o
 * un enlace de Instagram). Cada día se pregunta a Meta por cada una y se guarda
 * una foto (`competitor_snapshots`): la serie es lo que permite decir «ha
 * ganado 800 seguidores en una semana», que una sola visita no puede contar.
 *
 * Una vez por semana y cuenta, lo que mejor le funciona entra además en
 * `knowledge_items`, que es lo que leen el plan y los guiones. El título es la
 * primera frase de su publicación con más interacción —un tema que funciona en
 * el nicho—, no «Competencia: @fulano», porque el plan toma el título como tema
 * del hueco cuando el hallazgo no trae temas.
 */

export interface VigilarDeps {
  fetch?: typeof fetch
}

const MAXIMO_CUENTAS = 10
const SEMANA_MS = 7 * 24 * 3600 * 1000

/** La primera frase de un pie de foto, sin hashtags ni menciones. */
export function temaDePublicacion(texto: string): string {
  const limpio = texto
    .replace(/[#@][\p{L}\p{N}_.]+/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
  const frase = /^(.{12,}?[.!?¡¿…])(\s|$)/u.exec(limpio)?.[1] ?? limpio
  return frase.slice(0, 120).trim()
}

function motivoDeMeta(err: unknown, usuario: string): string {
  if (err instanceof ErrorGraph && err.codigo === 110) {
    return `@${usuario}: no es una cuenta profesional o no existe`
  }
  if (err instanceof ErrorGraph && err.codigo === 190) {
    return `@${usuario}: el permiso de Meta caducó o se retiró`
  }
  return `@${usuario}: ${err instanceof Error ? err.message : String(err)}`.slice(0, 200)
}

export function createVigilarCompetencia(deps: VigilarDeps = {}): StepHandler {
  return async (ctx) => {
    const buscar = deps.fetch ?? fetch
    const salida = (extra: JsonObject): JsonObject => ({
      cuentas: [],
      vistas: [],
      fallos: [],
      conocimiento: 0,
      ...extra,
    })

    // Sin cuentas, sin Meta o sin cuenta propia el paso termina 'succeeded'
    // porque no es un fallo del sistema, pero antes lo hacía en silencio: en
    // producción, cuatro éxitos seguidos y cero fotos, sin que nada lo dijera.
    // El evento sale como mucho una vez al día por motivo, para no llenar el
    // timeline de lo mismo en cada vuelta.
    const omitir = async (motivo: string): Promise<string> => {
      const repetido = await ctx.db.run((sql) =>
        sql.maybeOne<{ id: string }>(
          `select id from events
            where kind = 'competencia.omitida' and data->>'motivo' = $1
              and at > now() - interval '1 day'
            limit 1`,
          [motivo],
        ),
      )
      if (!repetido) {
        await ctx.emit({
          kind: 'competencia.omitida',
          severity: 'info',
          summary: `Competencia omitida: ${motivo}`,
          data: { motivo },
        })
      }
      return `omitido: ${motivo}`
    }

    const fila = await ctx.db.run((sql) =>
      sql.maybeOne<{ config: JsonObject }>(`select config from project_config limit 1`),
    )
    const contenido = (fila?.config?.['content'] ?? {}) as JsonObject
    const referencias = Array.isArray(contenido['references'])
      ? contenido['references'].filter((r): r is string => typeof r === 'string')
      : []
    const cuentas = cuentasDeReferencias(referencias).slice(0, MAXIMO_CUENTAS)
    if (cuentas.length === 0) {
      return salida({
        motivo: await omitir(
          'no hay cuentas de Instagram en Ajustes → Competidores y referencias (@usuario o enlace)',
        ),
      })
    }

    const credencial = await leerCredencial(ctx.db, ctx.scope.projectId, 'meta')
    if (!credencial?.accessToken) {
      return salida({
        cuentas,
        motivo: await omitir('Meta no está conectado: sin él no se puede preguntar'),
      })
    }
    const propia = await ctx.db.run((sql) =>
      sql.maybeOne<{ external_account_id: string }>(
        `select external_account_id from channels
          where platform = 'instagram' and status = 'connected'
          order by created_at limit 1`,
      ),
    )
    if (!propia) {
      return salida({
        cuentas,
        motivo: await omitir(
          'no hay cuenta de Instagram propia conectada: Meta solo contesta por otras cuentas a quien tiene una',
        ),
      })
    }

    const vistas: string[] = []
    const fallos: string[] = []
    let conocimiento = 0
    const ahora = Date.now()

    for (const usuario of cuentas) {
      let d: DatosIG
      try {
        d = await descubrirCuenta(
          propia.external_account_id,
          usuario,
          credencial.accessToken,
          buscar,
          ctx.signal,
        )
      } catch (err) {
        fallos.push(motivoDeMeta(err, usuario))
        continue
      }
      const nombre = d.usuario || usuario

      // La foto de hace una semana, para contar el crecimiento. La más reciente
      // de las que tienen al menos seis días: con una diaria, la de hace siete.
      const antes = await ctx.db.run((sql) =>
        sql.maybeOne<{ followers: number | null; captured_at: string }>(
          `select followers, captured_at from competitor_snapshots
            where lower(username) = lower($1) and captured_at < now() - interval '6 days'
            order by captured_at desc limit 1`,
          [nombre],
        ),
      )

      await ctx.db.run((sql) =>
        sql.query(
          `insert into competitor_snapshots
             (project_id, platform, username, followers, media_count, engagement, posts_per_week,
              top_hashtags, data)
           values ($1, 'instagram', $2, $3, $4, $5, $6, $7, $8)`,
          [
            ctx.scope.projectId,
            nombre,
            d.seguidores,
            d.publicaciones,
            d.interaccionPct === null ? null : d.interaccionPct / 100,
            d.porSemana,
            d.hashtags,
            JSON.stringify({
              nombre: d.nombre,
              mediaMeGusta: d.mediaMeGusta,
              mediaComentarios: d.mediaComentarios,
              formatos: d.formatos,
              mejores: d.mejores.slice(0, 3),
            }),
          ],
        ),
      )
      vistas.push(nombre)

      const mejor = d.mejores[0]
      const tema = mejor ? temaDePublicacion(mejor.texto) : ''
      if (!mejor || !tema) continue

      const crecimiento =
        antes?.followers != null && d.seguidores != null ? d.seguidores - antes.followers : null
      const dias = antes ? Math.round((ahora - Date.parse(antes.captured_at)) / 86_400_000) : null
      const resumen = [
        `Lo que mejor le funciona a @${nombre} (competencia): ${(mejor.meGusta ?? 0) + mejor.comentarios} interacciones en un ${mejor.formato} del ${mejor.fecha.slice(0, 10)}.`,
        d.seguidores != null &&
          `${d.seguidores} seguidores${crecimiento !== null ? ` (${crecimiento >= 0 ? '+' : ''}${crecimiento} en ${dias} días)` : ''}.`,
        d.porSemana != null && `${d.porSemana} publicaciones por semana.`,
        d.interaccionPct != null && `Interacción media ${d.interaccionPct}%.`,
      ]
        .filter(Boolean)
        .join(' ')

      const url = `https://www.instagram.com/${nombre}/`
      const nuevo = await ctx.db.run((sql) =>
        sql.query<{ id: string }>(
          `insert into knowledge_items
             (project_id, url, title, summary, body, lang, topics, entities, relevance,
              confidence, claim_type, source_tier, published_at, expires_at, enrichment)
           select $1, $2, $3, $4, $5, 'es', '{}', $6, 0.6, 0.9, 'fact', 2, $7, now() + interval '30 days', 'raw'
            where not exists (select 1 from knowledge_items
                               where url = $2 and observed_at > $8::timestamptz)
           returning id`,
          [
            ctx.scope.projectId,
            url,
            tema,
            resumen,
            materialDeInstagram(d),
            JSON.stringify({ competidor: `@${nombre}`, enlace: mejor.enlace }),
            mejor.fecha || null,
            new Date(ahora - SEMANA_MS),
          ],
        ),
      )
      conocimiento += nuevo.length
    }

    if (vistas.length > 0 || fallos.length > 0) {
      await ctx.emit({
        kind: 'competencia.vista',
        severity: fallos.length > 0 && vistas.length === 0 ? 'warn' : 'info',
        summary:
          vistas.length > 0
            ? `Competencia vista: ${vistas.map((v) => `@${v}`).join(', ')}`
            : `No pude ver a la competencia (${fallos.length} ${fallos.length === 1 ? 'cuenta' : 'cuentas'})`,
        data: { vistas, fallos },
      })
    }

    return salida({
      cuentas,
      vistas,
      fallos,
      conocimiento,
      motivo: vistas.length === 0 ? 'Meta no devolvió ninguna cuenta' : null,
    })
  }
}
