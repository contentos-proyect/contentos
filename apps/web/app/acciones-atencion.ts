'use server'

import { revalidatePath } from 'next/cache'
import { exigirSesion } from '../lib/auth'
import { db } from '../lib/engine'
import { findProjectBySlug } from '../lib/queries'
import { enviarRespuesta, respuestaFaq } from '../lib/atencion'
import { detectaSecreto } from '@contentos/agents'
import {
  leerExportacionWhatsApp,
  leerEjemplosJson,
  type EjemploAtencion,
} from '../lib/aprendizaje-chat'
import {
  aprenderDesdeBandeja,
  aprobarMemoriaAtencion,
  proponerMemoriaAtencion,
} from '../lib/memoria-atencion'

export async function atencionAction(
  _prev: { mensaje: string },
  form: FormData,
): Promise<{ mensaje: string }> {
  await exigirSesion()
  const slug = String(form.get('slug') ?? ''),
    proyecto = await findProjectBySlug(slug)
  if (!proyecto) return { mensaje: 'El proyecto no está disponible' }
  const base = await db(),
    tipo = String(form.get('tipo') ?? '')
  try {
    if (tipo === 'cuenta') {
      const nombre = String(form.get('nombre') ?? '').trim(),
        phone = String(form.get('numero') ?? '').trim(),
        reglas = String(form.get('reglas') ?? '').trim()
      if (
        !nombre ||
        nombre.length > 100 ||
        !/^\d{5,30}$/.test(phone) ||
        reglas.length > 4000 ||
        detectaSecreto(reglas)
      )
        return { mensaje: 'Revisa nombre, identificador y reglas. No incluyas claves' }
      await base.withProject(proyecto.id, (sql) =>
        sql.query(
          `insert into messaging_accounts(project_id,name,phone_number_id,instructions) values($1,$2,$3,$4)`,
          [proyecto.id, nombre, phone, reglas],
        ),
      )
    } else {
      const cuenta = String(form.get('cuenta') ?? '')
      const a = await base.withProject(proyecto.id, (sql) =>
        sql.maybeOne<{ id: string; phone_number_id: string }>(
          `select id,phone_number_id from messaging_accounts where id=$1`,
          [cuenta],
        ),
      )
      if (!a) return { mensaje: 'El número no está disponible en este proyecto' }
      if (tipo === 'modo') {
        const modo = String(form.get('modo') ?? 'off')
        const reglas = String(form.get('reglas') ?? '').trim()
        if (!['off', 'suggest', 'faq_auto'].includes(modo)) return { mensaje: 'Modo no disponible' }
        if (reglas.length > 4000 || detectaSecreto(reglas))
          return { mensaje: 'Revisa las reglas. No incluyas claves' }
        await base.withProject(proyecto.id, (sql) =>
          sql.query(
            `update messaging_accounts set mode=$2,ai_allowed=$3,instructions=$4,learning_enabled=$5 where id=$1`,
            [
              a.id,
              modo,
              form.get('consentimientoIA') === 'on',
              reglas,
              form.get('aprendizajeContinuo') === 'on',
            ],
          ),
        )
      } else if (tipo === 'aprender_bandeja') {
        await aprenderDesdeBandeja(base, proyecto.id, a.id)
      } else if (tipo === 'importar_aprendizaje') {
        const archivos = form
          .getAll('archivos')
          .filter((v): v is File => v instanceof File && v.size > 0)
        if (
          !archivos.length ||
          archivos.length > 10 ||
          archivos.reduce((n, f) => n + f.size, 0) > 4 * 1024 * 1024
        )
          return { mensaje: 'Selecciona entre uno y diez TXT o JSON, hasta 4 MB en total' }
        if (form.get('autorizacionHistorial') !== 'on')
          return { mensaje: 'Confirma que puedes analizar este historial del negocio' }
        const autores = String(form.get('quienResponde') ?? '')
          .split(/[,\n]/)
          .map((v) => v.trim())
          .filter(Boolean)
          .slice(0, 30)
        const ejemplos: EjemploAtencion[] = []
        for (const [i, f] of archivos.entries()) {
          const texto = await f.text()
          if (/\.txt$/i.test(f.name))
            ejemplos.push(...leerExportacionWhatsApp(texto, autores, `archivo-${i}`))
          else if (/\.json$/i.test(f.name))
            ejemplos.push(...leerEjemplosJson(texto, `archivo-${i}`))
          else
            return { mensaje: 'Usa TXT de WhatsApp o JSON de ejemplos; no ZIP ni copias cifradas' }
          if (ejemplos.length > 10000)
            return { mensaje: 'El análisis admite hasta 10 000 parejas de pregunta y respuesta' }
        }
        await proponerMemoriaAtencion(base, proyecto.id, a.id, ejemplos, 'export')
      } else if (tipo === 'aprobar_memoria') {
        const ok = await aprobarMemoriaAtencion(
          base,
          proyecto.id,
          a.id,
          String(form.get('aprendizaje') ?? ''),
          form.get('confirmarHechos') === 'on',
        )
        if (!ok) return { mensaje: 'El análisis ya se revisó o no pertenece a este número' }
      } else if (tipo === 'rechazar_memoria') {
        await base.withProject(proyecto.id, (sql) =>
          sql.query(
            `update messaging_learning set state='rejected',decided_at=now() where id=$1 and account_id=$2 and state='pending'`,
            [String(form.get('aprendizaje') ?? ''), a.id],
          ),
        )
      } else if (tipo === 'verificar') {
        const token = process.env[`WHATSAPP_TOKEN_${a.phone_number_id}`]
        if (!token)
          return {
            mensaje: `Falta configurar en Vercel el acceso de este número. Consulta la guía de activación`,
          }
        const r = await fetch(
          `https://graph.facebook.com/v21.0/${a.phone_number_id}?fields=id,display_phone_number`,
          {
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(10_000),
            cache: 'no-store',
          },
        )
        const data = (await r.json().catch(() => null)) as { id?: string } | null
        if (!r.ok || data?.id !== a.phone_number_id)
          return { mensaje: 'Meta no confirmó este número. Revisa permisos y acceso' }
        await base.withProject(proyecto.id, (sql) =>
          sql.query(
            `update messaging_accounts set status='verified',verified_at=now() where id=$1`,
            [a.id],
          ),
        )
      } else if (tipo === 'faq') {
        const q = String(form.get('pregunta') ?? '').trim(),
          r = String(form.get('respuesta') ?? '').trim()
        if (!q || q.length > 300 || !r || r.length > 2000 || detectaSecreto(q + '\n' + r))
          return {
            mensaje:
              'Escribe una pregunta y una respuesta sin claves; máximo 300 y 2000 caracteres',
          }
        await base.withProject(proyecto.id, (sql) =>
          sql.query(
            `insert into messaging_faq(project_id,account_id,question,answer) values($1,$2,$3,$4)
          on conflict(account_id,question) do update set answer=excluded.answer,approved_at=now()`,
            [proyecto.id, a.id, q, r],
          ),
        )
      } else if (tipo === 'probar') {
        const faq = await base.withProject(proyecto.id, (sql) =>
          sql.query<{ question: string; answer: string }>(
            `select question,answer from messaging_faq where account_id=$1`,
            [a.id],
          ),
        )
        return {
          mensaje:
            respuestaFaq(String(form.get('pregunta') ?? '').slice(0, 4000), faq) ??
            'No hay una respuesta aprobada exacta: pasa a atención humana. No se ha enviado nada',
        }
      } else if (tipo === 'humano' || tipo === 'reanudar') {
        await base.withProject(proyecto.id, (sql) =>
          sql.query(
            `update messaging_threads set human_takeover=$3 where id=$1 and account_id=$2`,
            [String(form.get('hilo') ?? ''), a.id, tipo === 'humano'],
          ),
        )
      } else if (tipo === 'borrador') {
        const texto = String(form.get('respuesta') ?? '').trim()
        if (!texto || texto.length > 2000 || detectaSecreto(texto))
          return { mensaje: 'Escribe una respuesta de hasta 2000 caracteres, sin claves' }
        await base.withProject(proyecto.id, async (sql) => {
          const t = await sql.maybeOne<{ id: string; version: number }>(
            `select id,version from messaging_threads where id=$1 and account_id=$2 for update`,
            [String(form.get('hilo') ?? ''), a.id],
          )
          if (!t) throw new Error('Conversación no disponible')
          await sql.query(
            `update messaging_messages set state='superseded' where thread_id=$1 and state='draft'`,
            [t.id],
          )
          await sql.query(
            `insert into messaging_messages(project_id,account_id,thread_id,direction,body,state,thread_version) values($1,$2,$3,'out',$4,'draft',$5)`,
            [proyecto.id, a.id, t.id, texto, t.version],
          )
        })
      } else if (tipo === 'enviar') {
        const id = String(form.get('mensaje') ?? ''),
          texto = String(form.get('respuesta') ?? '')
        const pertenece = await base.withProject(proyecto.id, (sql) =>
          sql.maybeOne(`select id from messaging_messages where id=$1 and account_id=$2`, [
            id,
            a.id,
          ]),
        )
        if (!pertenece || detectaSecreto(texto))
          return { mensaje: 'Revisa la respuesta y el número de destino' }
        const result = await enviarRespuesta(base, proyecto.id, id, texto)
        if (result.enviado) {
          const aprendizaje = await base.withProject(proyecto.id, (sql) =>
            sql.maybeOne<{ n: number }>(
              `select count(m.id)::int as n from messaging_accounts a join messaging_messages m on m.account_id=a.id and m.direction='out' and m.source='manual' and m.state='sent' where a.id=$1 and a.learning_enabled group by a.id`,
              [a.id],
            ),
          )
          if (aprendizaje && aprendizaje.n >= 20 && aprendizaje.n % 20 === 0)
            await aprenderDesdeBandeja(base, proyecto.id, a.id).catch(() => undefined)
        }
        revalidatePath(`/projects/${slug}/atencion`)
        return { mensaje: result.mensaje }
      } else return { mensaje: 'Acción no disponible' }
    }
    revalidatePath(`/projects/${slug}/atencion`)
    return { mensaje: 'Guardado. No se ha enviado ningún mensaje' }
  } catch (error) {
    const m = error instanceof Error ? error.message : ''
    return {
      mensaje:
        /^(El envío de WhatsApp|La respuesta ya|Llegó otro|Han pasado 24|Verifica el número|Escribe una respuesta|Indica quién|No se encontró|Usa conversaciones|No se encontraron|No hay respuestas|Todavía no hay|Hay cinco|El JSON)/.test(
          m,
        )
          ? m
          : 'No se pudo completar. Revisa los datos; si hubo un intento de envío, no lo repitas sin comprobar su estado',
    }
  }
}
