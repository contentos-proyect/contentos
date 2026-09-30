import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Lo mínimo de la API de bots de Telegram que necesita ContentOS: mandar un
 * aviso (con el vídeo, si lo hay) con botones, contestar cuando se pulsan y
 * quitarlos cuando ya se decidió.
 *
 * Telegram y no WhatsApp a propósito: el bot es gratis, se crea en dos minutos
 * con @BotFather y no pasa por Meta (que tiene la app de ContentOS bloqueada
 * desde el 29/09/2026), ni por plantillas aprobadas, ni cobra por mensaje.
 *
 * Sin dependencias: son cinco llamadas HTTP. El `fetch` se inyecta para poder
 * probarlo sin red.
 */

const API = 'https://api.telegram.org'

/** Un botón: o manda datos al webhook al pulsarlo, o abre una dirección. */
export type Boton = { texto: string; datos: string } | { texto: string; url: string }
export type Teclado = Boton[][]

export class TelegramError extends Error {
  constructor(
    message: string,
    readonly codigo: number | null = null,
  ) {
    super(message)
    this.name = 'TelegramError'
  }
}

export interface ClienteTelegram {
  /** `respondeA`: el mensaje al que contesta (sale citado encima). */
  enviarMensaje(
    chatId: number,
    html: string,
    teclado?: Teclado,
    respondeA?: number,
  ): Promise<{ messageId: number }>
  enviarVideo(
    chatId: number,
    video: { bytes: Uint8Array; nombre: string },
    pieHtml: string,
    teclado?: Teclado,
  ): Promise<{ messageId: number }>
  responderBoton(callbackId: string, texto: string): Promise<void>
  /** `null` quita los botones del mensaje. */
  cambiarTeclado(chatId: number, messageId: number, teclado: Teclado | null): Promise<void>
  configurarWebhook(url: string, secreto: string): Promise<void>
  quienSoy(): Promise<{ usuario: string; nombre: string }>
}

/** El token del bot, si está puesto. Sin él, Telegram simplemente no se usa. */
export function tokenTelegram(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const t = env['TELEGRAM_BOT_TOKEN']?.trim()
  return t ? t : null
}

/**
 * El secreto que Telegram manda en cada llamada al webhook
 * (`X-Telegram-Bot-Api-Secret-Token`). Sale del propio token, así que no hay
 * que guardar una variable más; y como es una huella, quien lo vea no puede
 * sacar el token de él.
 */
export function secretoWebhook(token: string): string {
  return createHmac('sha256', token).update('contentos:telegram:webhook').digest('hex').slice(0, 48)
}

export function secretoValido(recibido: string | null, token: string): boolean {
  if (!recibido) return false
  const a = Buffer.from(recibido)
  const b = Buffer.from(secretoWebhook(token))
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Escapa texto para `parse_mode: HTML`: Telegram solo exige estos tres. */
export function html(texto: string): string {
  return texto.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function aTeclado(teclado: Teclado | null | undefined): { inline_keyboard: unknown[][] } {
  return {
    inline_keyboard: (teclado ?? []).map((fila) =>
      fila.map((b) =>
        'url' in b ? { text: b.texto, url: b.url } : { text: b.texto, callback_data: b.datos },
      ),
    ),
  }
}

interface Respuesta<T> {
  ok: boolean
  result?: T
  description?: string
  error_code?: number
}

export function clienteTelegram(token: string, fetchImpl: typeof fetch = fetch): ClienteTelegram {
  const llamar = async <T>(metodo: string, cuerpo: BodyInit, json: boolean): Promise<T> => {
    let res: Response
    try {
      res = await fetchImpl(`${API}/bot${token}/${metodo}`, {
        method: 'POST',
        ...(json ? { headers: { 'content-type': 'application/json' } } : {}),
        body: cuerpo,
        signal: AbortSignal.timeout(60_000),
      })
    } catch {
      // Sin el error original a propósito: el de red puede llevar la URL, y la
      // URL lleva el token.
      throw new TelegramError(`Telegram no responde (${metodo})`, null)
    }
    const datos = (await res.json().catch(() => ({ ok: false }))) as Respuesta<T>
    if (!datos.ok || datos.result === undefined) {
      throw new TelegramError(
        `Telegram rechazó ${metodo}: ${datos.description ?? `HTTP ${res.status}`}`,
        datos.error_code ?? res.status,
      )
    }
    return datos.result
  }
  const json = <T>(metodo: string, cuerpo: Record<string, unknown>) =>
    llamar<T>(metodo, JSON.stringify(cuerpo), true)

  return {
    async enviarMensaje(chatId, texto, teclado, respondeA) {
      const r = await json<{ message_id: number }>('sendMessage', {
        chat_id: chatId,
        text: texto,
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
        ...(teclado ? { reply_markup: aTeclado(teclado) } : {}),
        ...(respondeA
          ? { reply_parameters: { message_id: respondeA, allow_sending_without_reply: true } }
          : {}),
      })
      return { messageId: r.message_id }
    },

    async enviarVideo(chatId, video, pie, teclado) {
      const form = new FormData()
      form.set('chat_id', String(chatId))
      form.set('caption', pie)
      form.set('parse_mode', 'HTML')
      // Vertical y reproducible dentro del chat, sin descargarlo.
      form.set('supports_streaming', 'true')
      if (teclado) form.set('reply_markup', JSON.stringify(aTeclado(teclado)))
      form.set(
        'video',
        new Blob([Uint8Array.from(video.bytes)], { type: 'video/mp4' }),
        video.nombre,
      )
      const r = await llamar<{ message_id: number }>('sendVideo', form, false)
      return { messageId: r.message_id }
    },

    async responderBoton(callbackId, texto) {
      await json('answerCallbackQuery', { callback_query_id: callbackId, text: texto })
    },

    async cambiarTeclado(chatId, messageId, teclado) {
      await json('editMessageReplyMarkup', {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: aTeclado(teclado),
      })
    },

    async configurarWebhook(url, secreto) {
      await json('setWebhook', {
        url,
        secret_token: secreto,
        allowed_updates: ['message', 'callback_query'],
        // Lo que se acumuló mientras no había webhook no se procesa: un
        // «Aprobar» de hace dos días no es una decisión de ahora.
        drop_pending_updates: true,
      })
    },

    async quienSoy() {
      const r = await json<{ username?: string; first_name: string }>('getMe', {})
      return { usuario: r.username ?? '', nombre: r.first_name }
    },
  }
}
