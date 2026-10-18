import 'server-only'
import type { Db } from '@contentos/db'
import type { ProjectId } from '@contentos/core'
import {
  analizarConversaciones,
  huellaAprendizaje,
  type EjemploAtencion,
  type MemoriaAtencion,
} from './aprendizaje-chat'

export async function proponerMemoriaAtencion(
  base: Db,
  project: ProjectId,
  account: string,
  ejemplos: EjemploAtencion[],
  source: 'export' | 'inbox',
) {
  const memoria = analizarConversaciones(ejemplos),
    digest = huellaAprendizaje(memoria)
  return base.withProject(project, async (sql) => {
    if (
      !(await sql.maybeOne(`select id from messaging_accounts where id=$1 for update`, [account]))
    )
      throw new Error('El número no está disponible')
    const anterior = await sql.maybeOne<{ id: string }>(
      `select id from messaging_learning where account_id=$1 and digest=$2`,
      [account, digest],
    )
    if (anterior) return anterior.id
    const n = await sql.one<{ n: number }>(
      `select count(*)::int as n from messaging_learning where account_id=$1 and created_at>now()-interval '1 day'`,
      [account],
    )
    if (n.n >= 5)
      throw new Error(
        'Hay cinco análisis recientes de este número. Revisa los pendientes antes de añadir otro',
      )
    return (
      await sql.one<{ id: string }>(
        `insert into messaging_learning(project_id,account_id,source,digest,report) values($1,$2,$3,$4,$5) returning id`,
        [project, account, source, digest, JSON.stringify(memoria)],
      )
    ).id
  })
}
export async function aprenderDesdeBandeja(base: Db, project: ProjectId, account: string) {
  const ejemplos = await base.withProject(project, (sql) =>
    sql.query<EjemploAtencion>(
      `select o.thread_id::text as conversacion,i.body as pregunta,o.body as respuesta from messaging_messages o
     join lateral(select body from messaging_messages where thread_id=o.thread_id and direction='in' and created_at<=o.created_at order by created_at desc limit 1) i on true
     where o.account_id=$1 and o.direction='out' and o.state='sent' and o.source='manual' and coalesce(o.delivery_state,'')<>'failed'
     order by o.created_at desc limit 3000`,
      [account],
    ),
  )
  if (!ejemplos.length) throw new Error('Todavía no hay respuestas humanas enviadas que analizar')
  return proponerMemoriaAtencion(base, project, account, ejemplos.reverse(), 'inbox')
}
export async function aprobarMemoriaAtencion(
  base: Db,
  project: ProjectId,
  account: string,
  id: string,
  aceptarHechos: boolean,
) {
  return base.withProject(project, async (sql) => {
    if (
      !(await sql.maybeOne(`select id from messaging_accounts where id=$1 for update`, [account]))
    )
      return false
    const aprendizaje = await sql.maybeOne<{ report: MemoriaAtencion }>(
      `select report from messaging_learning where id=$1 and account_id=$2 and state='pending' for update`,
      [id, account],
    )
    if (!aprendizaje) return false
    const v = await sql.one<{ n: number }>(
      `select coalesce(max(revision),0)::int+1 as n from messaging_style_revisions where account_id=$1`,
      [account],
    )
    await sql.query(
      `insert into messaging_style_revisions(project_id,account_id,learning_id,revision,memory) values($1,$2,$3,$4,$5)`,
      [project, account, id, v.n, JSON.stringify(aprendizaje.report)],
    )
    if (aceptarHechos)
      for (const f of aprendizaje.report.conocimiento)
        await sql.query(
          `insert into messaging_faq(project_id,account_id,question,answer) values($1,$2,$3,$4) on conflict(account_id,question) do nothing`,
          [project, account, f.pregunta, f.respuesta],
        )
    await sql.query(`update messaging_learning set state='approved',decided_at=now() where id=$1`, [
      id,
    ])
    await sql.query(
      `insert into events(project_id,kind,actor,summary,data) values($1,'attention.learned','user:alberto','Memoria del asistente revisada y aprobada',$2)`,
      [
        project,
        JSON.stringify({
          accountId: account,
          learningId: id,
          revision: v.n,
          knowledgeConfirmed: aceptarHechos,
        }),
      ],
    )
    return true
  })
}
