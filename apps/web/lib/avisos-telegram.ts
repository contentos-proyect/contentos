import { asProjectId, ZONA_HORARIA_POR_DEFECTO, zonaHorariaValida } from '@contentos/core'
import { db } from './engine'
import { urlBase } from './oauth'
import { aprobacionesPendientes, objetoDelProyecto, type AprobacionPendiente } from './queries'
import { clienteTelegram, html, tokenTelegram, type Teclado } from './telegram'

/**
 * Los avisos por Telegram: lo que espera aprobación llega al móvil con el
 * vídeo y dos botones, y el mensaje se cierra solo cuando se decide (desde
 * Telegram o desde la web).
 *
 * Se llama al final de cada latido (`/api/worker/tick`): la aprobación nace
 * dentro de un latido —el paso de envío se queda esperando— y en ese mismo
 * latido sale el aviso. Si Telegram falla, la aprobación queda sin avisar y
 * el latido siguiente lo vuelve a intentar.
 */

/** Pie de un vídeo: Telegram no admite más. */
const MAX_PIE = 1024
/** Lo que un bot puede subir de una vez. Los vídeos de ContentOS pesan ≤ 8 MB. */
const TECHO_VIDEO = 50 * 1024 * 1024
/** Cuántas aprobaciones se avisan por latido: el latido tiene más cosas que hacer. */
const POR_LATIDO = 3

const REDES: Record<string, string> = {
  youtube: 'YouTube',
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  dryrun: 'Ensayo',
}

const ICONOS: Record<string, string> = {
  youtube: '▶️',
  instagram: '📸',
  facebook: '📘',
  tiktok: '🎵',
}

// ---------------------------------------------------------------------------
// Botones
// ---------------------------------------------------------------------------

/** Qué hace cada botón: aprobar, rechazar, confirmar el rechazo, volver atrás. */
export type AccionBoton = 'a' | 'r' | 's' | 'v'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function leerBoton(
  datos: string | undefined,
): { accion: AccionBoton; approvalId: string } | null {
  const m = /^([arsv]):(.+)$/.exec(datos ?? '')
  if (!m || !UUID.test(m[2]!)) return null
  return { accion: m[1] as AccionBoton, approvalId: m[2]! }
}

export function tecladoDeAprobacion(approvalId: string, urlWeb: string): Teclado {
  return [
    [
      { texto: '✅ Aprobar', datos: `a:${approvalId}` },
      { texto: '❌ Rechazar', datos: `r:${approvalId}` },
    ],
    [{ texto: 'Abrir en ContentOS', url: `${urlWeb}/aprobaciones` }],
  ]
}

/** Rechazar deshace trabajo: un toque sin querer no debería bastar. */
export function tecladoConfirmarRechazo(approvalId: string): Teclado {
  return [
    [
      { texto: 'Sí, rechazar', datos: `s:${approvalId}` },
      { texto: 'No, volver', datos: `v:${approvalId}` },
    ],
  ]
}

// ---------------------------------------------------------------------------
// El mensaje
// ---------------------------------------------------------------------------

function recortar(texto: string, max: number): string {
  const limpio = texto.trim()
  if (limpio.length <= max) return limpio
  const corte = limpio.slice(0, max - 1)
  const espacio = corte.lastIndexOf(' ')
  return `${espacio > max * 0.6 ? corte.slice(0, espacio) : corte}…`
}

function cuandoSale(programada: string | null, zona: string, ahora: Date): string {
  if (!programada) return 'en cuanto apruebes'
  const fecha = new Date(programada)
  if (Number.isNaN(fecha.getTime()) || fecha.getTime() <= ahora.getTime()) {
    return 'en cuanto apruebes'
  }
  const texto = new Intl.DateTimeFormat('es', {
    timeZone: zona,
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(fecha)
  const ciudad = zona.split('/').pop()?.replace(/_/g, ' ') ?? zona
  return `${texto} (hora de ${ciudad})`
}

/**
 * El texto del aviso, en HTML de Telegram. Todo lo que viene de fuera (título,
 * descripción, etiquetas) se escapa: un «<» en una descripción rompería el
 * mensaje entero.
 */
export function mensajeDeAprobacion(
  ap: AprobacionPendiente,
  opts: { enVivo: boolean; ahora?: Date; max?: number },
): { html: string; videoKey: string | null } {
  const ahora = opts.ahora ?? new Date()
  const zona = ap.zona && zonaHorariaValida(ap.zona) ? ap.zona : ZONA_HORARIA_POR_DEFECTO
  const max = opts.max ?? MAX_PIE
  const videoKey = ap.envios.find((e) => e.videoKey)?.videoKey ?? null

  const construir = (largoDescripcion: number): string => {
    const partes: string[] = []
    if (ap.comentario) {
      const c = ap.comentario
      const red = REDES[c.platform] ?? c.platform
      partes.push(`💬 <b>${html(ap.proyecto)}</b> quiere contestar un comentario`)
      partes.push(
        `${ICONOS[c.platform] ?? '•'} <b>${html(red)}</b> · ${html(c.autor ?? 'alguien')}` +
          (c.tipo ? ` <i>(${html(c.tipo)})</i>` : '') +
          `\n«${html(recortar(c.texto, Math.max(largoDescripcion, 120)))}»`,
      )
      partes.push(`Respuesta:\n<b>«${html(recortar(c.respuesta ?? '', 700))}»</b>`)
      partes.push('✏️ <i>Para cambiarla, responde a este mensaje con el texto nuevo.</i>')
      if (!opts.enVivo) {
        partes.push('🧪 <i>Modo ensayo: si apruebas, la respuesta todavía NO sale de verdad.</i>')
      }
    } else if (ap.envios.length === 0) {
      partes.push(`🔔 <b>${html(ap.proyecto)}</b> necesita tu permiso`)
      partes.push(`<b>${html(ap.action)}</b>`)
      if (ap.reason) partes.push(html(recortar(ap.reason, largoDescripcion)))
    } else {
      partes.push(`📣 <b>${html(ap.proyecto)}</b> quiere publicar`)
      for (const e of ap.envios) {
        const red = REDES[e.platform] ?? e.platform
        const bloque = [
          `${ICONOS[e.platform] ?? '•'} <b>${html(red)}</b>${e.cuenta ? ` · ${html(e.cuenta)}` : ''}`,
        ]
        if (e.titulo) bloque.push(`<b>${html(recortar(e.titulo, 120))}</b>`)
        if (e.descripcion && largoDescripcion > 0) {
          bloque.push(html(recortar(e.descripcion, largoDescripcion)))
        }
        const etiquetas = e.hashtags
          .map((h) => h.replace(/^#+/, '').trim())
          .filter(Boolean)
          .slice(0, 12)
        if (etiquetas.length > 0) bloque.push(html(etiquetas.map((h) => `#${h}`).join(' ')))
        bloque.push(`🕒 Sale ${cuandoSale(e.programada, zona, ahora)}`)
        partes.push(bloque.join('\n'))
      }
      if (!opts.enVivo) {
        partes.push('🧪 <i>Modo ensayo: si apruebas, todavía NO se publica de verdad.</i>')
      }
    }
    return partes.join('\n\n')
  }

  // Se prueba con la descripción entera y se va acortando hasta que cabe:
  // mejor una descripción recortada que un aviso que Telegram rechaza.
  for (const largo of [600, 350, 180, 80, 0]) {
    const texto = construir(largo)
    if (texto.length <= max) return { html: texto, videoKey }
  }
  // Muchísimas redes a la vez: sin descripciones y, si ni así, cortado.
  return { html: construir(0).slice(0, max), videoKey }
}

function textoDeCierre(
  decision: 'approved' | 'rejected',
  desde: string,
  enVivo: boolean,
  esComentario = false,
): string {
  if (esComentario) {
    if (decision === 'rejected') {
      return `❌ Rechazado desde ${desde}. Ese comentario se queda sin contestar.`
    }
    return enVivo
      ? `✅ Aprobado desde ${desde}. La respuesta sale ahora.`
      : `✅ Aprobado desde ${desde}. Modo ensayo: la respuesta no sale de verdad hasta que se encienda la publicación real.`
  }
  if (decision === 'rejected') {
    return `❌ Rechazado desde ${desde}. Se descartó lo que iba a salir.`
  }
  return enVivo
    ? `✅ Aprobado desde ${desde}. Sale ahora (o a su hora, si la tenía).`
    : `✅ Aprobado desde ${desde}. Modo ensayo: no sale de verdad hasta que se encienda la publicación real.`
}

const publicarEnVivo = () => process.env['PUBLISH_LIVE'] === 'true'

// ---------------------------------------------------------------------------
// Avisar y cerrar
// ---------------------------------------------------------------------------

interface RefAviso {
  chat_id: number
  message_id: number
}

export interface InformeAvisos {
  avisadas: number
  fallidas: number
  motivo?: string
}

export async function avisarAprobacionesPorTelegram(): Promise<InformeAvisos> {
  const token = tokenTelegram()
  if (!token) return { avisadas: 0, fallidas: 0, motivo: 'sin TELEGRAM_BOT_TOKEN' }

  const database = await db()
  const chats = await database.withSystem((sql) =>
    sql.query<{ chat_id: string }>(`select chat_id::text as chat_id from telegram_chats`),
  )
  if (chats.length === 0) return { avisadas: 0, fallidas: 0, motivo: 'ningún chat vinculado' }

  const pendientes = await aprobacionesPendientes({ sinAvisar: true, limite: POR_LATIDO })
  const cliente = clienteTelegram(token)
  const enVivo = publicarEnVivo()
  const informe: InformeAvisos = { avisadas: 0, fallidas: 0 }

  for (const ap of pendientes) {
    // Se reclama ANTES de mandar: dos latidos a la vez no avisan dos veces.
    const mia = await database.withSystem((sql) =>
      sql.maybeOne<{ id: string }>(
        `update approvals set notified_at = now()
          where id = $1 and notified_at is null and status = 'pending'
          returning id`,
        [ap.id],
      ),
    )
    if (!mia) continue

    const { html: texto, videoKey } = mensajeDeAprobacion(ap, { enVivo })
    const teclado = tecladoDeAprobacion(ap.id, urlBase())
    const video = videoKey
      ? await objetoDelProyecto(asProjectId(ap.projectId), videoKey).catch(() => null)
      : null

    const refs: RefAviso[] = []
    for (const c of chats) {
      const chatId = Number(c.chat_id)
      try {
        const r =
          video && video.bytes <= TECHO_VIDEO
            ? await cliente
                .enviarVideo(
                  chatId,
                  { bytes: video.body, nombre: `${ap.slug}.mp4` },
                  texto,
                  teclado,
                )
                // Si el vídeo no pasa, que al menos llegue el aviso con su enlace.
                .catch(() => cliente.enviarMensaje(chatId, texto, teclado))
            : await cliente.enviarMensaje(chatId, texto, teclado)
        refs.push({ chat_id: chatId, message_id: r.messageId })
      } catch (err) {
        console.error('[telegram] no se pudo avisar', ap.id, err)
      }
    }

    if (refs.length === 0) {
      // Nadie lo recibió: se suelta el reclamo para que el siguiente latido
      // lo vuelva a intentar.
      await database.withSystem((sql) =>
        sql.query(`update approvals set notified_at = null where id = $1`, [ap.id]),
      )
      informe.fallidas++
      continue
    }
    await database.withSystem((sql) =>
      sql.query(`update approvals set notify_ref = $2 where id = $1`, [
        ap.id,
        JSON.stringify(refs),
      ]),
    )
    informe.avisadas++
  }
  return informe
}

/**
 * Quita los botones de los mensajes de una aprobación ya decidida y lo dice
 * debajo. Se llama desde `decidirAprobacion`, así que cubre las dos puertas.
 */
export async function cerrarAvisoTelegram(
  approvalId: string,
  decision: 'approved' | 'rejected',
  desde: string,
): Promise<void> {
  const token = tokenTelegram()
  if (!token) return
  const database = await db()
  const fila = await database.withSystem((sql) =>
    sql.maybeOne<{ notify_ref: unknown; action: string }>(
      `select notify_ref, action from approvals where id = $1`,
      [approvalId],
    ),
  )
  const refs = Array.isArray(fila?.notify_ref) ? (fila.notify_ref as RefAviso[]) : []
  if (refs.length === 0) return

  const cliente = clienteTelegram(token)
  const texto = textoDeCierre(decision, desde, publicarEnVivo(), fila?.action === 'comments.reply')
  for (const ref of refs) {
    await cliente.cambiarTeclado(ref.chat_id, ref.message_id, null).catch(() => {})
    await cliente.enviarMensaje(ref.chat_id, html(texto), undefined, ref.message_id).catch(() => {})
  }
}
