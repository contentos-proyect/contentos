'use server'

import { revalidatePath } from 'next/cache'
import { exigirSesion, sesionActual } from '../lib/auth'
import { db } from '../lib/engine'
import { urlBase } from '../lib/oauth'
import { clienteTelegram, secretoWebhook, TelegramError, tokenTelegram } from '../lib/telegram'
import { crearCodigoVinculacion } from '../lib/telegram-webhook'

/**
 * Vincular Telegram desde Configuración.
 *
 * El token del bot NO pasa por aquí: se pone en Vercel como
 * `TELEGRAM_BOT_TOKEN`, igual que el resto de claves. Esta pantalla solo
 * registra la dirección donde Telegram avisa y da un enlace de un solo uso
 * para que el chat de quien la usa quede vinculado.
 */

/** Mismo patrón que `acciones-gino.ts`: aquí sí hace falta saber QUIÉN es. */
function comoUsuario(u: Awaited<ReturnType<typeof sesionActual>>) {
  if (!u) throw new Error('sesión perdida a mitad de la petición')
  return u
}

export interface EstadoConexionTelegram {
  enlace?: string
  bot?: string
  error?: string
}

export async function conectarTelegramAction(
  _previo: EstadoConexionTelegram | null,
  _datos: FormData,
): Promise<EstadoConexionTelegram> {
  await exigirSesion()
  const usuario = comoUsuario(await sesionActual())
  const token = tokenTelegram()
  if (!token) {
    return { error: 'Falta TELEGRAM_BOT_TOKEN en Vercel. Créalo con @BotFather y ponlo allí.' }
  }
  const base = urlBase()
  if (!base.startsWith('https://')) {
    return {
      error:
        'Telegram solo avisa a una dirección pública con https: esto se hace en contentos-web.vercel.app, no en local.',
    }
  }

  const cliente = clienteTelegram(token)
  let bot: { usuario: string }
  try {
    bot = await cliente.quienSoy()
    // Registrar la dirección cada vez es inofensivo (Telegram la sustituye) y
    // arregla sola una dirección vieja o un secreto que cambió con el token.
    await cliente.configurarWebhook(`${base}/api/telegram`, secretoWebhook(token))
  } catch (err) {
    if (err instanceof TelegramError && (err.codigo === 401 || err.codigo === 404)) {
      return {
        error: 'Telegram no reconoce la clave del bot: revisa TELEGRAM_BOT_TOKEN en Vercel.',
      }
    }
    return { error: err instanceof Error ? err.message : 'Telegram no responde. Prueba otra vez.' }
  }

  const codigo = await crearCodigoVinculacion(await db(), usuario.id)
  return { enlace: `https://t.me/${bot.usuario}?start=${codigo}`, bot: bot.usuario }
}

export interface EstadoPruebaTelegram {
  ok?: string
  error?: string
}

export async function probarTelegramAction(
  _previo: EstadoPruebaTelegram | null,
  _datos: FormData,
): Promise<EstadoPruebaTelegram> {
  await exigirSesion()
  const usuario = comoUsuario(await sesionActual())
  const token = tokenTelegram()
  if (!token) return { error: 'Falta TELEGRAM_BOT_TOKEN en Vercel.' }

  const database = await db()
  const chats = await database.withSystem((sql) =>
    sql.query<{ chat_id: string }>(
      `select chat_id::text as chat_id from telegram_chats where user_id = $1`,
      [usuario.id],
    ),
  )
  if (chats.length === 0) return { error: 'Aún no hay ningún chat vinculado.' }

  const cliente = clienteTelegram(token)
  let enviados = 0
  for (const c of chats) {
    await cliente
      .enviarMensaje(
        Number(c.chat_id),
        '👋 Prueba de ContentOS: los avisos llegan bien a este chat.',
      )
      .then(() => enviados++)
      .catch((err) => console.error('[telegram] prueba', err))
  }
  return enviados > 0
    ? { ok: `Enviado. Mira tu Telegram.` }
    : { error: 'Telegram no aceptó el mensaje. ¿Bloqueaste el bot?' }
}

export async function desvincularTelegramAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const usuario = comoUsuario(await sesionActual())
  const chatId = Number(formData.get('chatId'))
  if (!Number.isSafeInteger(chatId)) return
  const database = await db()
  await database.withSystem((sql) =>
    sql.query(`delete from telegram_chats where chat_id = $1 and user_id = $2`, [
      chatId,
      usuario.id,
    ]),
  )
  revalidatePath('/ajustes')
}
