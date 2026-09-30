import 'server-only'
import { asRunId, type ProjectId } from '@contentos/core'
import { advanceRun, createRun } from '@contentos/engine'
import { COMMENT_REPLY_WORKFLOW } from '@contentos/agents'
import { decidirAprobacion, empujarTrasAprobar } from './aprobar'
import { db } from './engine'

/**
 * La bandeja de comentarios, vista y manejada desde la web.
 *
 * Contestar SIEMPRE pasa por el paso `comments.reply` del motor, también
 * cuando la respuesta la escribe una persona aquí: es el único sitio que sabe
 * contestar una sola vez (la marca `enviando`) y respetar el modo ensayo. Lo
 * que cambia es quién da el permiso: pulsar «Enviar» en esta pantalla ES el
 * permiso, y queda apuntado como cualquier otra aprobación.
 */

export interface ComentarioEnBandeja {
  id: string
  platform: string
  autor: string | null
  texto: string
  publicadoEn: string | null
  meGusta: number
  tipo: string | null
  estado: string
  sugerencia: string | null
  respuesta: string | null
  respondidoEn: string | null
  respondidoPor: string | null
  motivo: string | null
  /** La aprobación que espera, si la hay. */
  aprobacion: string | null
}

export interface Bandeja {
  comentarios: ComentarioEnBandeja[]
  /** Cuentas conectadas de las que se pueden leer comentarios. */
  cuentas: number
  porEstado: Record<string, number>
}

/** Lo que admite contestarse desde aquí. */
const CONTESTABLES = ['nuevo', 'propuesto', 'fallido']

export async function bandejaDeComentarios(projectId: ProjectId): Promise<Bandeja> {
  const database = await db()
  return await database.withProject(projectId, async (sql) => {
    const filas = await sql.query<{
      id: string
      platform: string
      author: string | null
      body: string
      published_at: string | null
      like_count: number
      kind: string | null
      status: string
      suggested_reply: string | null
      reply_text: string | null
      replied_at: string | null
      replied_by: string | null
      error: { motivo?: string } | null
      aprobacion: string | null
    }>(
      // Primero lo que espera una decisión; dentro, lo más reciente.
      `select c.id, c.platform, c.author, c.body, c.published_at, c.like_count, c.kind,
              c.status, c.suggested_reply, c.reply_text, c.replied_at, c.replied_by, c.error,
              (select a.id from approvals a
                where a.run_id = c.run_id and a.status = 'pending' limit 1) as aprobacion
         from comments c
        order by case c.status when 'propuesto' then 0 when 'nuevo' then 1
                               when 'fallido' then 2 when 'enviando' then 3 else 4 end,
                 c.published_at desc nulls last, c.created_at desc
        limit 150`,
    )
    const cuentas = await sql.one<{ n: string }>(
      `select count(*)::text as n from channels
        where status = 'connected' and platform in ('youtube', 'instagram', 'facebook')`,
    )
    const estados = await sql.query<{ status: string; n: string }>(
      `select status, count(*)::text as n from comments group by status`,
    )
    return {
      comentarios: filas.map((f) => ({
        id: f.id,
        platform: f.platform,
        autor: f.author,
        texto: f.body,
        publicadoEn: f.published_at,
        meGusta: f.like_count,
        tipo: f.kind,
        estado: f.status,
        sugerencia: f.suggested_reply,
        respuesta: f.reply_text,
        respondidoEn: f.replied_at,
        respondidoPor: f.replied_by,
        motivo: f.error?.motivo ?? null,
        aprobacion: f.aprobacion,
      })),
      cuentas: Number(cuentas.n),
      porEstado: Object.fromEntries(estados.map((e) => [e.status, Number(e.n)])),
    }
  })
}

export type ResultadoBandeja = { ok: string } | { error: string }

/** Lo mismo que admite el paso: una respuesta de marca no necesita más. */
export const MAX_RESPUESTA_WEB = 1000

/**
 * «Enviar» desde la bandeja: guarda el texto y da el permiso.
 *
 * Tres casos, según dónde esté el comentario:
 *   · ya hay una aprobación esperando → se aprueba (y se cierra el aviso de
 *     Telegram, si lo hubo);
 *   · hay una ejecución que aún no ha llegado a pedir permiso → se le da el
 *     permiso por adelantado;
 *   · no hay ninguna (se contesta a mano, o la anterior falló) → se arranca
 *     una y se le da el permiso.
 */
export async function enviarRespuestaDesdeLaBandeja(opts: {
  projectId: ProjectId
  commentId: string
  texto: string
  quien: string
}): Promise<ResultadoBandeja> {
  const { projectId, commentId, quien } = opts
  const texto = opts.texto.replace(/\r\n/g, '\n').trim()
  if (!texto) return { error: 'Escribe la respuesta antes de enviarla.' }
  if (texto.length > MAX_RESPUESTA_WEB) {
    return { error: `Es demasiado larga: como mucho ${MAX_RESPUESTA_WEB} caracteres.` }
  }
  const database = await db()

  const c = await database.withProject(projectId, (sql) =>
    sql.maybeOne<{ status: string; run_id: string | null }>(
      `update comments set reply_text = $2
        where id = $1 and status = any($3::text[])
        returning status, run_id`,
      [commentId, texto, CONTESTABLES],
    ),
  )
  if (!c) return { error: 'Ese comentario ya no se puede contestar desde aquí.' }

  // 1 · Ya espera permiso.
  const pendiente = c.run_id ? await aprobacionPendiente(projectId, c.run_id) : null
  if (pendiente) {
    const r = await decidirAprobacion({
      projectId,
      approvalId: pendiente,
      decision: 'approved',
      quien,
      desde: 'la web',
    })
    if (!r.decidida) return { error: `La aprobación ya estaba ${r.estado ?? 'decidida'}.` }
    await empujarTrasAprobar()
    return { ok: 'Enviada.' }
  }

  // 2 · Una ejecución que todavía no ha pedido permiso: se reutiliza.
  let runId: string | null = null
  let stepId: string | null = null
  if (c.run_id && c.status !== 'fallido') {
    const paso = await database.withProject(projectId, (sql) =>
      sql.maybeOne<{ id: string }>(
        `select id from run_steps
          where run_id = $1 and step_key = 'responder' and status in ('pending', 'ready')`,
        [c.run_id],
      ),
    )
    if (paso) {
      runId = c.run_id
      stepId = paso.id
    }
  }

  // 3 · Ninguna: se arranca una. Origen `user`: el texto que sale es el que
  // una persona acaba de leer (o escribir) y mandar.
  if (!runId) {
    const nuevo = await createRun(database, {
      projectId,
      spec: COMMENT_REPLY_WORKFLOW,
      trigger: { type: 'manual', detail: { origin: 'user', source: 'bandeja' } },
      input: { commentId },
      idempotencyKey: `comment-reply:${commentId}:${Date.now()}`,
    })
    if (!nuevo) return { error: 'No se pudo preparar el envío. Prueba otra vez.' }
    runId = nuevo
    const paso = await database.withProject(projectId, (sql) =>
      sql.one<{ id: string }>(
        `select id from run_steps where run_id = $1 and step_key = 'responder'`,
        [runId],
      ),
    )
    stepId = paso.id
    await database.withProject(projectId, (sql) =>
      sql.query(`update comments set run_id = $2, status = 'propuesto' where id = $1`, [
        commentId,
        runId,
      ]),
    )
  }

  // El permiso por adelantado: el motor no vuelve a preguntar por un paso que
  // ya tiene una aprobación concedida.
  await database.withProject(projectId, (sql) =>
    sql.query(
      `insert into approvals (project_id, action, capability, payload, reason, run_id, step_id,
                              status, decided_at, decided_by, notified_at)
       values ($1, 'comments.reply', 'PUBLISH', '{}', 'Enviada desde la bandeja de comentarios',
               $2, $3, 'approved', now(), $4, now())`,
      [projectId, runId, stepId, quien],
    ),
  )
  // Si en el intervalo un latido llegó a pedir permiso, esa petición también
  // se aprueba: si no, se quedaría colgada esperando algo ya decidido.
  const colada = await aprobacionPendiente(projectId, runId)
  if (colada) {
    await decidirAprobacion({
      projectId,
      approvalId: colada,
      decision: 'approved',
      quien,
      desde: 'la web',
    })
  }
  await empujarTrasAprobar()
  return { ok: 'Enviada.' }
}

/** «Ignorar»: a este no se contesta. Si esperaba permiso, se rechaza. */
export async function ignorarComentario(opts: {
  projectId: ProjectId
  commentId: string
  quien: string
}): Promise<ResultadoBandeja> {
  const { projectId, commentId, quien } = opts
  const database = await db()
  const c = await database.withProject(projectId, (sql) =>
    sql.maybeOne<{ run_id: string | null }>(
      `select run_id from comments where id = $1 and status = any($2::text[])`,
      [commentId, CONTESTABLES],
    ),
  )
  if (!c) return { error: 'Ese comentario ya no está pendiente.' }

  const pendiente = c.run_id ? await aprobacionPendiente(projectId, c.run_id) : null
  if (pendiente) {
    // Rechazar marca el comentario como ignorado (`decidirAprobacion`) y
    // cierra el aviso de Telegram.
    await decidirAprobacion({
      projectId,
      approvalId: pendiente,
      decision: 'rejected',
      nota: 'lo ignoraste en la bandeja',
      quien,
      desde: 'la web',
    })
  } else if (c.run_id) {
    // Una ejecución que aún no pidió permiso: se cancela, para que no llegue
    // a pedirlo por algo que ya se decidió.
    await database.withProject(projectId, (sql) =>
      sql.query(
        `update runs set cancel_requested = true
          where id = $1 and status not in ('cancelled', 'succeeded', 'failed')`,
        [c.run_id],
      ),
    )
    await advanceRun(database, projectId, asRunId(c.run_id))
  }
  await database.withProject(projectId, (sql) =>
    sql.query(
      `update comments
          set status = 'ignorado', error = jsonb_build_object('motivo', 'lo ignoraste en la bandeja')
        where id = $1 and status = any($2::text[])`,
      [commentId, CONTESTABLES],
    ),
  )
  return { ok: 'Ignorado.' }
}

async function aprobacionPendiente(projectId: ProjectId, runId: string): Promise<string | null> {
  const database = await db()
  const fila = await database.withProject(projectId, (sql) =>
    sql.maybeOne<{ id: string }>(
      `select id from approvals where run_id = $1 and status = 'pending'
        order by requested_at desc limit 1`,
      [runId],
    ),
  )
  return fila?.id ?? null
}
