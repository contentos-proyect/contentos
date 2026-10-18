import { parseWorkflowSpec, type JsonObject } from '@contentos/core'
import type { StepHandler } from '@contentos/engine'
import type { Sql } from '@contentos/db'
import { pareceUuid } from '../content/guardrails'
import { detectaSecreto } from '../gino/orden'

export interface PublicacionManual extends JsonObject {
  titulo: string
  texto: string
  canales: string[]
  activos: string[]
  cuando: string
}

export function validarPublicacionManual(raw: Record<string, unknown>): PublicacionManual {
  const titulo = typeof raw['titulo'] === 'string' ? raw['titulo'].trim() : ''
  const texto = typeof raw['texto'] === 'string' ? raw['texto'].trim() : ''
  if (!titulo || titulo.length > 100 || texto.length > 2000)
    throw new Error('Escribe un título de hasta 100 caracteres y un texto de hasta 2000')
  if (detectaSecreto(titulo + '\n' + texto)) throw new Error('No incluyas claves ni contraseñas')
  function lista(nombre: string, max: number): string[] {
    const a = raw[nombre]
    if (
      !Array.isArray(a) ||
      !a.length ||
      a.length > max ||
      a.some((v) => typeof v !== 'string' || !pareceUuid(v)) ||
      new Set(a).size !== a.length
    )
      throw new Error(
        `Selecciona ${nombre === 'canales' ? 'entre una y cuatro cuentas' : 'entre uno y diez archivos distintos'}`,
      )
    return a as string[]
  }
  const cuando = String(raw['cuando'] ?? '')
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(cuando) ||
    !Number.isFinite(Date.parse(cuando)) ||
    new Date(cuando).toISOString() !== cuando
  )
    throw new Error('Elige una fecha y hora válidas')
  return { titulo, texto, canales: lista('canales', 4), activos: lista('activos', 10), cuando }
}

/** Debe llamarse con una transacción aislada al proyecto. No toca servicios externos. */
export async function comprobarPublicacionManual(sql: Sql, pedido: PublicacionManual) {
  const canales = await sql.query<{ id: string; platform: string }>(
    `select id,platform from channels where id=any($1::uuid[]) and status='connected'`,
    [pedido.canales],
  )
  if (
    canales.length !== pedido.canales.length ||
    canales.some((c) => !['facebook', 'instagram', 'youtube'].includes(c.platform))
  )
    throw new Error('Alguna cuenta no está conectada a este proyecto o no tiene publicador')
  const activos = await sql.query<{
    id: string
    kind: string
    storage_key: string
    mime_type: string
  }>(
    `select a.id,a.kind,a.storage_key,o.mime_type from assets a join objects o on o.key=a.storage_key where a.id=any($1::uuid[]) and a.status='ready'`,
    [pedido.activos],
  )
  if (
    activos.length !== pedido.activos.length ||
    activos.some((a) => !['image', 'video'].includes(a.kind))
  )
    throw new Error('Algún archivo no está disponible en la biblioteca de este proyecto')
  const videos = activos.filter((a) => a.kind === 'video')
  if (
    canales.some((c) => c.platform === 'instagram') &&
    activos.some((a) => a.kind === 'image' && a.mime_type !== 'image/jpeg')
  )
    throw new Error('Instagram necesita imágenes JPEG. Convierte las fotos antes de programarlas')
  if (videos.length && activos.length !== 1)
    throw new Error('Selecciona un vídeo o un conjunto de imágenes, no ambos')
  if (canales.some((c) => c.platform === 'youtube') && !videos.length)
    throw new Error('YouTube necesita un vídeo')
  if (canales.some((c) => c.platform === 'facebook') && activos.length > 1)
    throw new Error(
      'Para Facebook selecciona una imagen o un vídeo; el carrusel todavía no está disponible',
    )
  return { canales, videos }
}

/** Guarda todo el lote en una transacción aislada. No llama a modelos ni redes. */
export const prepararManual: StepHandler = async (ctx) => {
  const pedido = validarPublicacionManual(ctx.input)
  return ctx.db.run(async (sql) => {
    const { canales, videos } = await comprobarPublicacionManual(sql, pedido)
    let creadas = 0
    for (const canal of canales) {
      const insertada = await sql.maybeOne<{ id: string }>(
        `insert into publications(project_id,channel_id,platform,title,description,visibility,idempotency_key,state,run_id,asset_ids,media_path,scheduled_for)
         values($1,$2,$3,$4,$5,'public',$6,'planned',$7,$8::uuid[],$9,$10) on conflict(project_id,idempotency_key) do nothing returning id`,
        [
          ctx.scope.projectId,
          canal.id,
          canal.platform,
          pedido.titulo,
          pedido.texto,
          `manual:${ctx.scope.runId}:${canal.id}`,
          ctx.scope.runId,
          videos.length ? [] : pedido.activos,
          videos.length ? `objeto:${videos[0]!.storage_key}` : null,
          new Date(pedido.cuando),
        ],
      )
      if (insertada) creadas++
    }
    return { publicaciones: creadas, manual: true }
  })
}

export const PUBLICACION_MANUAL_WORKFLOW = parseWorkflowSpec({
  key: 'publish.manual',
  version: 1,
  description: 'Programa archivos propios y pide permiso antes de enviar',
  concurrency: { key: 'project', limit: 1 },
  steps: [
    { key: 'preparar', uses: 'publish.manual_plan', capability: 'WRITE', retries: 0 },
    {
      key: 'send',
      uses: 'publish.send',
      needs: ['preparar'],
      capability: 'PUBLISH',
      timeoutS: 240,
      retries: 0,
    },
  ],
})
