import 'server-only'
import type { ProjectId } from '@contentos/core'
import { db } from './engine'
export async function datosEditorCalendario(projectId: ProjectId) {
  const database = await db()
  return database.withProject(projectId, async (sql) => ({
    historial: await sql.query<{ title: string; permalink: string; posted_at: string }>(
      `select title,permalink,posted_at from channel_post_history where posted_at>now()-interval '7 days' order by posted_at desc limit 20`,
    ),
    canales: await sql.query<{ id: string; platform: string; nombre: string }>(
      `select id,platform,coalesce(handle,display_name,external_account_id) as nombre from channels where status='connected' and platform in ('facebook','instagram','youtube') order by platform,created_at`,
    ),
    activos: await sql.query<{ id: string; kind: string; nombre: string; storage_key: string }>(
      `select a.id,a.kind,coalesce(a.filename,'Archivo de biblioteca') as nombre,a.storage_key from assets a join objects o on o.key=a.storage_key where a.status='ready' and a.kind in ('image','video') order by a.created_at desc limit 100`,
    ),
  }))
}
