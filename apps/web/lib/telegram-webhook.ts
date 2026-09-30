import { createHash, randomBytes } from 'node:crypto'
import { asProjectId } from '@contentos/core'
import type { Db } from '@contentos/db'
import type { Decision, ResultadoDecision } from './aprobar'
import { leerBoton, tecladoConfirmarRechazo, tecladoDeAprobacion } from './avisos-telegram'
import type { ClienteTelegram } from './telegram'

/**
 * Lo que llega del bot: un mensaje (para vincular el chat con `/start`) o un
 * botón pulsado (para decidir una aprobación).
 *
 * La seguridad no depende de este módulo solo. La ruta ya comprobó el secreto
 * que Telegram manda en cada llamada; aquí se comprueba lo otro: que quien
 * pulsa es un chat VINCULADO. El bot es público —cualquiera puede buscarlo y
 * escribirle— y a un desconocido no se le contesta nada.
 */

export interface UsuarioTelegram {
  id: number
  username?: string
  first_name?: string
}

export interface ActualizacionTelegram {
  update_id: number
  message?: {
    message_id: number
    chat: { id: number; type: string }
    from?: UsuarioTelegram
    text?: string
  }
  callback_query?: {
    id: string
    from: UsuarioTelegram
    data?: string
    message?: { message_id: number; chat: { id: number; type?: string } }
  }
}

export interface DepsWebhook {
  database: Db
  cliente: ClienteTelegram
  decidir: (opts: {
    projectId: ReturnType<typeof asProjectId>
    approvalId: string
    decision: Decision
    quien: string
    desde: 'Telegram'
  }) => Promise<ResultadoDecision>
  /** Tras aprobar: un latido corto, fuera de la respuesta a Telegram. */
  alAprobar: () => void
  urlWeb: string
}

/** Minutos que vale un código de vinculación. */
export const MINUTOS_CODIGO = 15

export const huellaCodigo = (codigo: string): string =>
  createHash('sha256').update(codigo).digest('hex')

/**
 * Un código de un solo uso para vincular un chat con este usuario. Va en el
 * enlace `t.me/<bot>?start=<código>`, que Telegram limita a 64 caracteres de
 * `[A-Za-z0-9_-]`: 18 bytes en base64url son 24.
 */
export async function crearCodigoVinculacion(database: Db, userId: string): Promise<string> {
  const codigo = randomBytes(18).toString('base64url')
  await database.withSystem(async (sql) => {
    await sql.query(`delete from telegram_codigos where expires_at < now() - interval '1 day'`)
    await sql.query(
      `insert into telegram_codigos (huella, user_id, expires_at)
       values ($1, $2, now() + make_interval(mins => $3))`,
      [huellaCodigo(codigo), userId, MINUTOS_CODIGO],
    )
  })
  return codigo
}

const ESTADOS: Record<string, string> = {
  approved: 'aprobada',
  rejected: 'rechazada',
  expired: 'caducada',
  cancelled: 'cancelada',
}

async function chatVinculado(database: Db, chatId: number): Promise<boolean> {
  const fila = await database.withSystem((sql) =>
    sql.maybeOne<{ user_id: string }>(`select user_id from telegram_chats where chat_id = $1`, [
      chatId,
    ]),
  )
  return fila !== null
}

/** Lo que hizo, para el registro y para las pruebas. */
export type Resultado =
  | 'vinculado'
  | 'ya-vinculado'
  | 'codigo-invalido'
  | 'texto'
  | 'ignorado'
  | 'no-autorizado'
  | 'boton-invalido'
  | 'no-existe'
  | 'ya-decidida'
  | 'confirmar-rechazo'
  | 'volver'
  | 'aprobada'
  | 'rechazada'

export async function atenderTelegram(
  u: ActualizacionTelegram,
  deps: DepsWebhook,
): Promise<Resultado> {
  if (u.callback_query) return atenderBoton(u.callback_query, deps)
  if (u.message) return atenderMensaje(u.message, deps)
  return 'ignorado'
}

async function atenderMensaje(
  m: NonNullable<ActualizacionTelegram['message']>,
  { database, cliente }: DepsWebhook,
): Promise<Resultado> {
  // Solo chats privados: en un grupo, cualquiera del grupo podría pulsar.
  if (m.chat.type !== 'private') return 'ignorado'
  const chatId = m.chat.id
  const inicio = /^\/start(?:@\w+)?(?:\s+([A-Za-z0-9_-]{8,64}))?\s*$/.exec((m.text ?? '').trim())

  if (inicio) {
    const codigo = inicio[1]
    if (codigo) {
      const usuario = await database.withSystem((sql) =>
        sql.maybeOne<{ user_id: string }>(
          `update telegram_codigos set used_at = now()
            where huella = $1 and used_at is null and expires_at > now()
            returning user_id`,
          [huellaCodigo(codigo)],
        ),
      )
      if (usuario) {
        await database.withSystem((sql) =>
          sql.query(
            `insert into telegram_chats (chat_id, user_id, username) values ($1, $2, $3)
             on conflict (chat_id) do update
                set user_id = excluded.user_id, username = excluded.username, linked_at = now()`,
            [chatId, usuario.user_id, m.from?.username ?? null],
          ),
        )
        await cliente.enviarMensaje(
          chatId,
          '✅ <b>Listo.</b> Este chat queda vinculado a ContentOS.\n\n' +
            'Aquí te llegará lo que necesite tu aprobación —el vídeo, el texto y la hora— ' +
            'con dos botones: <b>Aprobar</b> y <b>Rechazar</b>.',
        )
        return 'vinculado'
      }
    }
    if (await chatVinculado(database, chatId)) {
      await cliente.enviarMensaje(
        chatId,
        'Ya estás vinculado. Te aviso aquí cuando haya algo que aprobar.',
      )
      return 'ya-vinculado'
    }
    await cliente.enviarMensaje(
      chatId,
      'Este enlace ya no vale: caduca a los 15 minutos y solo sirve una vez.\n' +
        'Genera otro en ContentOS → <b>Ajustes</b> → <b>Telegram</b>.',
    )
    return 'codigo-invalido'
  }

  // A un desconocido no se le contesta: ni se confirma que el bot hace algo.
  if (!(await chatVinculado(database, chatId))) return 'ignorado'
  await cliente.enviarMensaje(
    chatId,
    'Por ahora aquí te aviso y recojo tus decisiones. Para pedirme cosas, habla con GINO en ContentOS.',
  )
  return 'texto'
}

async function atenderBoton(
  cq: NonNullable<ActualizacionTelegram['callback_query']>,
  deps: DepsWebhook,
): Promise<Resultado> {
  const { database, cliente } = deps
  const mensaje = cq.message
  // Quien pulsa y el chat del mensaje tienen que ser el mismo chat privado,
  // y estar vinculado.
  if (!mensaje || mensaje.chat.id !== cq.from.id || !(await chatVinculado(database, cq.from.id))) {
    await cliente.responderBoton(cq.id, 'Este botón no es para ti.').catch(() => {})
    return 'no-autorizado'
  }
  const chatId = mensaje.chat.id
  const quitarBotones = () =>
    cliente.cambiarTeclado(chatId, mensaje.message_id, null).catch(() => {})

  const boton = leerBoton(cq.data)
  if (!boton) {
    await cliente.responderBoton(cq.id, 'No reconozco este botón.').catch(() => {})
    return 'boton-invalido'
  }

  const ap = await database.withSystem((sql) =>
    sql.maybeOne<{ project_id: string; status: string }>(
      `select project_id, status from approvals where id = $1`,
      [boton.approvalId],
    ),
  )
  if (!ap) {
    await quitarBotones()
    await cliente.responderBoton(cq.id, 'Esa aprobación ya no existe.').catch(() => {})
    return 'no-existe'
  }
  if (ap.status !== 'pending') {
    await quitarBotones()
    await cliente
      .responderBoton(cq.id, `Ya estaba ${ESTADOS[ap.status] ?? ap.status}.`)
      .catch(() => {})
    return 'ya-decidida'
  }

  if (boton.accion === 'r') {
    await cliente.cambiarTeclado(
      chatId,
      mensaje.message_id,
      tecladoConfirmarRechazo(boton.approvalId),
    )
    await cliente
      .responderBoton(cq.id, '¿Seguro? Rechazar descarta lo que iba a salir.')
      .catch(() => {})
    return 'confirmar-rechazo'
  }
  if (boton.accion === 'v') {
    await cliente.cambiarTeclado(
      chatId,
      mensaje.message_id,
      tecladoDeAprobacion(boton.approvalId, deps.urlWeb),
    )
    await cliente.responderBoton(cq.id, 'Vale, sigue pendiente.').catch(() => {})
    return 'volver'
  }

  const decision: Decision = boton.accion === 'a' ? 'approved' : 'rejected'
  const r = await deps.decidir({
    projectId: asProjectId(ap.project_id),
    approvalId: boton.approvalId,
    decision,
    quien: `telegram:${cq.from.username ?? cq.from.id}`,
    desde: 'Telegram',
  })
  if (!r.decidida) {
    await quitarBotones()
    await cliente
      .responderBoton(cq.id, `Ya estaba ${ESTADOS[r.estado ?? ''] ?? 'decidida'}.`)
      .catch(() => {})
    return 'ya-decidida'
  }
  await cliente
    .responderBoton(cq.id, decision === 'approved' ? '✅ Aprobado' : '❌ Rechazado')
    .catch(() => {})
  if (decision === 'approved') deps.alAprobar()
  return decision === 'approved' ? 'aprobada' : 'rechazada'
}
