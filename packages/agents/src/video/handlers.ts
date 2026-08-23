import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { ContentOsError, type JsonObject } from '@contentos/core'
import type { StepHandler } from '@contentos/engine'
import {
  ASPECTS,
  chooseRenderer,
  edlFingerprint,
  newsDigestEdl,
  parseEdl,
  type Aspect,
  type Edl,
  type VideoRenderer,
} from '@contentos/video'

export interface VideoDeps {
  /** Motores disponibles, en orden de preferencia. */
  renderers: VideoRenderer[]
  /** Donde se escriben los MP4. */
  outDir: string
  /** Carpeta pública compartida con los assets. */
  publicDir: string
  /** Directorio de trabajo para auxiliares. */
  workDir: string
}

/**
 * Convierte los hallazgos recientes en un timeline.
 *
 * Este paso cierra el bucle de la fase 2: lo que el agente investigador
 * encontró mientras nadie miraba se convierte en una pieza publicable. No
 * gasta ni un token: es una plantilla aplicada a datos que ya están en la base.
 */
export function createVideoPlanDigest(): StepHandler {
  return async (ctx) => {
    const horas = Number(ctx.params['hours'] ?? 24)
    const maximo = Math.min(8, Number(ctx.params['maxItems'] ?? 5))
    const formatos = (
      Array.isArray(ctx.params['formats']) ? ctx.params['formats'] : ['9:16']
    ).filter((f): f is Aspect => ASPECTS.includes(f as Aspect))

    const desde = new Date(Date.now() - horas * 3600_000)

    const hallazgos = await ctx.db.run((sql) =>
      sql.query<{ title: string; url: string | null; source_label: string | null }>(
        `select k.title, k.url, s.label as source_label
           from knowledge_items k
           left join sources s on s.id = k.source_id
          where k.observed_at >= $1
            and (k.expires_at is null or k.expires_at > now())
          order by k.evidence_count desc, k.relevance desc nulls last, k.observed_at desc
          limit $2`,
        [desde, maximo],
      ),
    )

    if (hallazgos.length === 0) {
      // Sin material no se inventa un vídeo. Se dice y se sigue.
      return {
        creado: false,
        motivo: 'sin hallazgos en la ventana',
        edlId: null,
        items: 0,
        durationMs: 0,
      }
    }

    const proyecto = await ctx.db.run((sql) =>
      sql.maybeOne<{ name: string; slug: string }>(
        `select p.name, p.slug from projects p where p.id = $1`,
        [ctx.scope.projectId],
      ),
    )
    const nombre = proyecto?.name ?? 'Proyecto'
    const fecha = new Date().toISOString().slice(0, 10)

    const config = await ctx.db.run((sql) =>
      sql.maybeOne<{ config: JsonObject }>(`select config from project_config limit 1`),
    )
    const identidad = (config?.config?.['identity'] ?? {}) as JsonObject
    const tema = (config?.config?.['video'] ?? {}) as JsonObject

    const edl = newsDigestEdl({
      slug: `${proyecto?.slug ?? 'proyecto'}-${fecha}`,
      headline:
        typeof identidad['videoHeadline'] === 'string'
          ? identidad['videoHeadline']
          : `${nombre} · lo que encontré hoy`,
      items: hallazgos.map((h) => ({
        title: h.title,
        source: h.source_label ?? undefined,
        url: h.url ?? undefined,
      })),
      formats: formatos.length > 0 ? formatos : ['9:16'],
      ...(typeof tema['primary'] === 'string' ? { theme: { primary: tema['primary'] } } : {}),
    })

    const fila = await ctx.db.run((sql) =>
      sql.one<{ id: string }>(
        `insert into video_edls (project_id, slug, title, spec, spec_hash, duration_ms, source, run_id)
         values ($1,$2,$3,$4,$5,$6,'agent:digest',$7)
         returning id`,
        [
          ctx.scope.projectId,
          edl.slug,
          edl.title,
          JSON.stringify(edl),
          edlFingerprint(edl, edl.formats[0] as Aspect),
          edl.durationMs,
          ctx.scope.runId,
        ],
      ),
    )

    await ctx.emit({
      kind: 'video.planned',
      severity: 'info',
      summary: `Timeline preparado con ${hallazgos.length} hallazgos (${Math.round(edl.durationMs / 1000)}s)`,
      data: { edlId: fila.id, items: hallazgos.length, formats: edl.formats },
      subjectType: 'video_edl',
      subjectId: fila.id,
    })

    return {
      creado: true,
      motivo: null,
      edlId: fila.id,
      items: hallazgos.length,
      durationMs: edl.durationMs,
    }
  }
}

/**
 * Renderiza un timeline a todos sus formatos.
 *
 * El motor NO está codificado: se deduce de lo que el EDL pide y de lo que hay
 * disponible (ADR-0018). Si el elegido no cubre algo, se renderiza igual y se
 * anota qué faltó — un vídeo sin la palabra resaltada sigue siendo un vídeo.
 */
export function createVideoRender(deps: VideoDeps): StepHandler {
  return async (ctx) => {
    const edlId =
      (typeof ctx.params['edlId'] === 'string' && ctx.params['edlId']) ||
      (typeof ctx.outputs['plan']?.valueOf === 'function' &&
        (ctx.outputs['plan'] as { edlId?: string } | null)?.edlId) ||
      null

    if (!edlId) {
      return {
        renderizados: 0,
        motivo: 'sin timeline que renderizar',
        motor: null,
        missing: [],
        formatos: [],
      }
    }

    const fila = await ctx.db.run((sql) =>
      sql.maybeOne<{ spec: unknown; slug: string }>(
        `select spec, slug from video_edls where id = $1`,
        [edlId],
      ),
    )
    if (!fila) {
      throw new ContentOsError(`No existe el timeline ${edlId}`, { class: 'terminal' })
    }

    const edl: Edl = parseEdl(fila.spec)
    const eleccion = await chooseRenderer(deps.renderers, edl)
    if (!eleccion) {
      throw new ContentOsError(
        'Ningún motor de vídeo disponible. Comprueba FFmpeg (`npm i ffmpeg-static -w @contentos/video`) o Remotion.',
        { class: 'needs_auth' },
      )
    }

    await mkdir(deps.outDir, { recursive: true })
    const resultados: { aspect: string; bytes: number; renderer: string }[] = []

    for (const aspect of edl.formats) {
      if (ctx.signal.aborted) break

      const nombre = `${edl.slug}-${aspect.replace(':', 'x')}.mp4`
      const salida = join(deps.outDir, nombre)

      const registro = await ctx.db.run((sql) =>
        sql.one<{ id: string }>(
          `insert into video_renders (project_id, edl_id, aspect, status, renderer)
           values ($1,$2,$3,'rendering',$4)
           on conflict (edl_id, aspect) do update
              set status = 'rendering', renderer = excluded.renderer, error = null,
                  finished_at = null
           returning id`,
          [ctx.scope.projectId, edlId, aspect, eleccion.renderer.name],
        ),
      )

      try {
        const r = await eleccion.renderer.render({
          edl,
          aspect,
          outputPath: salida,
          workDir: deps.workDir,
          signal: ctx.signal,
        })

        await ctx.db.run((sql) =>
          sql.query(
            `update video_renders
                set status = 'done', output_path = $2, bytes = $3, width = $4, height = $5,
                    elapsed_ms = $6, engine_version = $7, missing = $8, finished_at = now()
              where id = $1`,
            [
              registro.id,
              r.outputPath,
              r.bytes,
              r.width,
              r.height,
              r.elapsedMs,
              r.engineVersion,
              eleccion.missing,
            ],
          ),
        )

        // Renderizado local: coste cero. Se registra igual para que el libro
        // refleje el trabajo hecho y no solo el facturado.
        await ctx.spend({
          category: 'render',
          provider: r.renderer,
          units: Math.round(r.elapsedMs / 1000),
          unitType: 'seconds',
          costCents: r.costCents,
          free: r.costCents === 0,
          meta: { aspect, bytes: r.bytes },
        })

        resultados.push({ aspect, bytes: r.bytes, renderer: r.renderer })
      } catch (err) {
        const error =
          err instanceof ContentOsError
            ? err.toShape()
            : { message: String(err), class: 'retryable' }
        await ctx.db.run((sql) =>
          sql.query(
            `update video_renders set status = 'failed', error = $2, finished_at = now() where id = $1`,
            [registro.id, JSON.stringify(error)],
          ),
        )
        // Un formato que falla no invalida los que ya salieron bien.
        await ctx.emit({
          kind: 'video.render_failed',
          severity: 'error',
          summary: `Falló el render ${aspect} de "${edl.slug}"`,
          data: error as JsonObject,
        })
      }
    }

    if (resultados.length > 0) {
      await ctx.emit({
        kind: 'video.rendered',
        severity: 'info',
        summary:
          `${resultados.length} formato(s) de "${edl.slug}" con ${eleccion.renderer.name}` +
          (eleccion.missing.length > 0 ? ` · sin: ${eleccion.missing.join(', ')}` : ''),
        data: { resultados, motor: eleccion.renderer.name, razon: eleccion.reason },
        subjectType: 'video_edl',
        subjectId: edlId,
      })
    }

    return {
      renderizados: resultados.length,
      motivo: null,
      motor: eleccion.renderer.name,
      missing: eleccion.missing,
      formatos: resultados.map((r) => r.aspect),
    }
  }
}
