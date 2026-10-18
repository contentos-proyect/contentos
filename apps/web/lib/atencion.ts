import 'server-only'
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Db } from '@contentos/db'
import type { ProjectId } from '@contentos/core'
import { enmascararSecretos } from '@contentos/agents'

export function firmaWhatsApp(body: string, firma: string | null, secreto: string | undefined) {
  if (!secreto || !firma || !/^sha256=[a-f0-9]{64}$/.test(firma)) return false
  return timingSafeEqual(
    Buffer.from(firma.slice(7), 'hex'),
    createHmac('sha256', secreto).update(body).digest(),
  )
}
export function respuestaFaq(pregunta: string, faq: { question: string; answer: string }[]) {
  const normal = (v: string) =>
    v
      .normalize('NFKC')
      .toLocaleLowerCase('es')
      .replace(/[¿?¡!.,;:]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
  const iguales = faq.filter((f) => normal(f.question) === normal(pregunta))
  // No inferir hechos de negocio ni resolver respuestas contradictorias por azar.
  return iguales.length === 1 ? iguales[0]!.answer : null
}
export async function recibirWhatsApp(database: Db, raw: unknown) {
  if (!raw || typeof raw !== 'object') return 0
  const entradas = (raw as { entry?: unknown }).entry
  if (!Array.isArray(entradas) || entradas.length > 20) return 0
  let guardados = 0
  for (const entrada of entradas) {
    const cambios = entrada?.changes
    if (!Array.isArray(cambios) || cambios.length > 20) continue
    for (const c of cambios) {
      const v = c?.value,
        phone = v?.metadata?.phone_number_id
      if (
        typeof phone !== 'string' ||
        (Array.isArray(v?.messages) && v.messages.length > 100) ||
        (Array.isArray(v?.statuses) && v.statuses.length > 100)
      )
        continue
      const cuenta = await database.withSystem((sql) =>
        sql.maybeOne<{ id: string; project_id: ProjectId }>(
          `select id,project_id from messaging_accounts where phone_number_id=$1 and status='verified'`,
          [phone],
        ),
      )
      if (!cuenta) continue
      await database.withProject(cuenta.project_id, async (sql) => {
        await sql.query(`update messaging_accounts set last_webhook_at=now() where id=$1`, [
          cuenta.id,
        ])
        for (const estado of Array.isArray(v.statuses) ? v.statuses : []) {
          if (
            typeof estado?.id !== 'string' ||
            estado.id.length > 300 ||
            !['sent', 'delivered', 'read', 'failed'].includes(estado.status)
          )
            continue
          await sql.query(
            `update messaging_messages set delivery_state=$3 where account_id=$1 and external_id=$2 and direction='out'
            and (delivery_state is null or delivery_state='sent' or (delivery_state='delivered' and $3='read'))`,
            [cuenta.id, estado.id, estado.status],
          )
        }
      })
      for (const m of Array.isArray(v.messages) ? v.messages : []) {
        if (
          typeof m?.id !== 'string' ||
          m.id.length > 300 ||
          typeof m.from !== 'string' ||
          !/^\d{5,30}$/.test(m.from)
        )
          continue
        const segundos = Number(m.timestamp)
        if (!Number.isFinite(segundos) || segundos <= 0 || segundos * 1000 > Date.now() + 300_000)
          continue
        const texto = enmascararSecretos(
          m.type === 'text' && typeof m.text?.body === 'string'
            ? m.text.body.slice(0, 4000)
            : '[Mensaje con archivo: requiere atención humana]',
        )
        await database.withProject(cuenta.project_id, async (sql) => {
          // Serialización por número/cliente: duplicados no cambian memoria ni generan propuestas.
          const t = await sql.one<{
            id: string
            version: number
            human_takeover: boolean
            last_inbound_at: Date | null
          }>(
            `insert into messaging_threads(project_id,account_id,customer_id) values($1,$2,$3)
             on conflict(account_id,customer_id) do update set customer_id=excluded.customer_id
             returning id,version,human_takeover,last_inbound_at`,
            [cuenta.project_id, cuenta.id, m.from],
          )
          const nuevo = await sql.maybeOne<{ id: string }>(
            `insert into messaging_messages(project_id,account_id,thread_id,external_id,direction,body,state,thread_version)
            values($1,$2,$3,$4,'in',$5,'received',$6) on conflict(account_id,external_id) do nothing returning id`,
            [cuenta.project_id, cuenta.id, t.id, m.id, texto, t.version + 1],
          )
          if (!nuevo) return
          guardados++
          if (t.last_inbound_at && segundos * 1000 < t.last_inbound_at.getTime()) return
          const actual = await sql.one<{ version: number }>(
            `update messaging_threads set version=version+1,
            last_inbound_at=greatest(last_inbound_at,$2::timestamptz) where id=$1 returning version`,
            [t.id, new Date(segundos * 1000)],
          )
          await sql.query(
            `update messaging_messages set state='superseded' where thread_id=$1 and state='draft'`,
            [t.id],
          )
          if (m.type !== 'text' || /\b(persona|humano|humana|asesor|asesora)\b/i.test(texto)) {
            await sql.query(`update messaging_threads set human_takeover=true where id=$1`, [t.id])
            return
          }
          const faq = await sql.query<{ question: string; answer: string }>(
            `select question,answer from messaging_faq where account_id=$1 order by approved_at desc limit 200`,
            [cuenta.id],
          )
          const modo = await sql.one<{ mode: string }>(
            `select mode from messaging_accounts where id=$1`,
            [cuenta.id],
          )
          const respuesta =
            t.human_takeover || modo.mode === 'off' ? null : respuestaFaq(texto, faq)
          if (respuesta)
            await sql.query(
              `insert into messaging_messages(project_id,account_id,thread_id,direction,body,state,thread_version,source)
            values($1,$2,$3,'out',$4,'draft',$5,'faq')`,
              [cuenta.project_id, cuenta.id, t.id, respuesta, actual.version],
            )
        })
      }
    }
  }
  return guardados
}

export async function enviarRespuesta(
  database: Db,
  project: ProjectId,
  id: string,
  texto: string,
  opts: { env?: Record<string, string | undefined>; fetch?: typeof fetch; autonomo?: boolean } = {},
) {
  const env = opts.env ?? process.env,
    f = opts.fetch ?? fetch
  if (env['WHATSAPP_LIVE'] !== 'true') throw new Error('El envío de WhatsApp sigue apagado')
  const body = texto.trim()
  if (!body || body.length > 2000) throw new Error('Escribe una respuesta de hasta 2000 caracteres')
  // Reservar y CONFIRMAR antes de la red. Si el proceso cae después, 'sending'
  // persiste y prohíbe repetir. Nunca mantener una transacción abierta durante HTTP.
  const reserva = await database.withProject(project, async (sql) => {
    const m = await sql.maybeOne<{
      thread_id: string
      account_id: string
      thread_version: number
      source: string
      body: string
    }>(
      `select thread_id,account_id,thread_version,source,body from messaging_messages where id=$1 and direction='out' and state='draft'`,
      [id],
    )
    if (!m) throw new Error('La respuesta ya no está pendiente')
    const t = await sql.one<{
      customer_id: string
      version: number
      last_inbound_at: Date
      human_takeover: boolean
    }>(
      `select customer_id,version,last_inbound_at,human_takeover from messaging_threads where id=$1 for update`,
      [m.thread_id],
    )
    if (t.version !== m.thread_version)
      throw new Error('Llegó otro mensaje. Revisa la conversación antes de responder')
    if (!t.last_inbound_at || Date.now() - t.last_inbound_at.getTime() >= 86400000)
      throw new Error(
        'Han pasado 24 horas. Necesitas una plantilla aprobada; no se ha enviado nada',
      )
    const a = await sql.maybeOne<{ phone_number_id: string; mode: string }>(
      `select phone_number_id,mode from messaging_accounts where id=$1 and status='verified' for update`,
      [m.account_id],
    )
    const token = a ? env[`WHATSAPP_TOKEN_${a.phone_number_id}`] : null
    if (!a || !token) throw new Error('Verifica el número y configura su acceso antes de enviar')
    if (opts.autonomo) {
      if (m.source !== 'faq') throw new Error('La propuesta necesita revisión humana')
      if (a.mode !== 'faq_auto' || t.human_takeover)
        throw new Error('El asistente está pausado para esta conversación')
      const n = await sql.one<{ n: number }>(
        `select count(*)::int as n from messaging_messages where account_id=$1 and direction='out' and state in ('sending','sent','unknown','failed') and created_at>now()-interval '1 day'`,
        [m.account_id],
      )
      if (n.n >= 20) throw new Error('Se alcanzó el máximo diario de respuestas automáticas')
      const ultimo = await sql.one<{ body: string }>(
        `select body from messaging_messages where thread_id=$1 and direction='in' order by created_at desc limit 1`,
        [m.thread_id],
      )
      const faq = await sql.query<{ question: string; answer: string }>(
        `select question,answer from messaging_faq where account_id=$1`,
        [m.account_id],
      )
      const aprobada = respuestaFaq(ultimo.body, faq)
      if (!aprobada || conEscalada(aprobada) !== body)
        throw new Error('La respuesta automática ya no coincide con el conocimiento aprobado')
    }
    const tomada = await sql.maybeOne<{ id: string }>(
      `update messaging_messages set state='sending',body=$2,source=$3 where id=$1 and state='draft' returning id`,
      [id, body, !opts.autonomo && body !== m.body.trim() ? 'manual' : m.source],
    )
    if (!tomada) throw new Error('La respuesta ya no está pendiente')
    return { phone: a.phone_number_id, token, to: t.customer_id }
  })
  let respuesta: { state: string; externalId?: string; enviado: boolean; mensaje: string }
  try {
    const r = await f(`https://graph.facebook.com/v21.0/${reserva.phone}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${reserva.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: reserva.to,
        type: 'text',
        text: { body },
      }),
      signal: AbortSignal.timeout(10_000),
    })
    const data = (await r.json().catch(() => null)) as { messages?: { id?: string }[] } | null
    const externalId = data?.messages?.[0]?.id
    if (!r.ok || !externalId) {
      respuesta = {
        state: r.status >= 400 && r.status < 500 ? 'failed' : 'unknown',
        enviado: false,
        mensaje: 'Meta no confirmó el envío. Revisa su estado; no se repetirá automáticamente',
      }
    } else {
      respuesta = {
        state: 'sent',
        externalId,
        enviado: true,
        mensaje: 'Respuesta aceptada por WhatsApp; no equivale a leída por el cliente',
      }
    }
  } catch {
    respuesta = {
      state: 'unknown',
      enviado: false,
      mensaje: 'No se sabe si llegó. No se reintentará para evitar mensajes duplicados',
    }
  }
  await database.withProject(project, (sql) =>
    sql.query(
      `update messaging_messages set state=$2,external_id=$3,sent_at=case when $2='sent' then now() else null end where id=$1 and state='sending'`,
      [id, respuesta.state, respuesta.externalId ?? null],
    ),
  )
  return { enviado: respuesta.enviado, mensaje: respuesta.mensaje }
}

export async function responderPendientesAutomaticas(
  database: Db,
  opts: { env?: Record<string, string | undefined>; fetch?: typeof fetch } = {},
) {
  if ((opts.env ?? process.env)['WHATSAPP_LIVE'] !== 'true') return
  const pendientes = await database.withSystem((sql) =>
    sql.query<{
      id: string
      project_id: ProjectId
      body: string
    }>(`select m.id,m.project_id,m.body from messaging_messages m join messaging_accounts a on a.id=m.account_id
    join messaging_threads t on t.id=m.thread_id where m.state='draft' and m.source='faq' and a.status='verified' and a.mode='faq_auto' and not t.human_takeover and m.thread_version=t.version and t.last_inbound_at>now()-interval '24 hours'
    and (select count(*) from messaging_messages n where n.account_id=a.id and n.direction='out' and n.state in ('sending','sent','unknown','failed') and n.created_at>now()-interval '1 day')<20 order by m.created_at limit 2`),
  )
  for (const m of pendientes)
    await enviarRespuesta(database, m.project_id, m.id, conEscalada(m.body), {
      ...opts,
      autonomo: true,
    }).catch(async () => {
      // Una propuesta que dejó de ser segura pasa a revisión, no a un bucle de reintentos.
      await database.withProject(m.project_id, (sql) =>
        sql.query(`update messaging_messages set source='manual' where id=$1 and state='draft'`, [
          m.id,
        ]),
      )
    })
}

function conEscalada(texto: string) {
  return texto + '\n\nSi necesitas atención personal, escribe «persona».'
}
