import type { Db, Sql } from '@contentos/db'
import type { JsonValue } from '@contentos/core'

export async function recordIntegration(
  sql: Sql,
  uses: string,
  projectId: string,
  output: JsonValue | null,
  error?: string,
): Promise<void> {
  const monitored = [
    'channels.discover',
    'comments.collect',
    'library.stock',
    'analytics.collect',
    'competencia.vigilar',
    'trends.collect',
  ]
  if (!monitored.includes(uses)) return
  const dato = output && typeof output === 'object' && !Array.isArray(output) ? output : {}
  const fallos = [dato['errores'], dato['fallos']].filter(Array.isArray).flat()
  const motivo = typeof dato['motivo'] === 'string' ? dato['motivo'] : ''
  const omitido =
    /sin |falta |no est[aá] conectado|no hay cuenta|omitido/i.test(motivo) &&
    !/no hay nada publicado|no hay cuentas de Instagram en Ajustes/i.test(motivo)
  const status =
    error || fallos.length || Number(dato['sinDatos'] ?? 0) > 0
      ? 'degraded'
      : omitido
        ? 'needs_auth'
        : 'ok'
  // Nunca guardar respuestas externas o tokens: el detalle está en eventos privados.
  const message = error
    ? 'La llamada falló; revisar actividad'
    : fallos.length
      ? `${fallos.length} integración(es) no respondieron correctamente`
      : omitido
        ? motivo.slice(0, 200)
        : null
  await sql.query(
    `insert into integration_health(project_id,provider,status,last_ok_at,last_error,consecutive_failures)
    values($1,$2,$3,case when $3='ok' then now() else null end,$4,case when $3='ok' then 0 else 1 end)
    on conflict(project_id,provider) do update set status=excluded.status,
      last_ok_at=coalesce(excluded.last_ok_at,integration_health.last_ok_at),last_error=excluded.last_error,
      consecutive_failures=case when excluded.status='ok' then 0 else integration_health.consecutive_failures+1 end,updated_at=now()`,
    [projectId, uses, status, message ? JSON.stringify({ message }) : null],
  )
}

export async function systemHealth(db: Db) {
  const r = await db.withSystem((sql) =>
    sql.one<{
      at: string | null
      vencidos: string
      dead: string
      plan_failures: string
      integrations: string
      heavy: string
      backup: string | null
    }>(
      `select (select at from system_heartbeat where key='tick') as at,
      ((select count(*) from jobs j join projects p on p.id=j.project_id where p.status='active' and j.state='ready' and j.queue<>'heavy' and j.run_after<now()-interval '30 minutes')+
       (select count(*) from schedules s join projects p on p.id=s.project_id where p.status='active' and s.enabled and s.next_run_at<now()-interval '45 minutes'))::text as vencidos,
      (select count(*) from jobs j join projects p on p.id=j.project_id where p.status='active' and j.state='dead' and j.created_at>now()-interval '7 days'
        and not exists(select 1 from runs o join runs x on x.project_id=o.project_id and x.workflow_key=o.workflow_key where o.id::text=j.payload->>'runId' and x.status='succeeded' and x.created_at>o.created_at))::text as dead,
      (select count(*) from runs r join projects p on p.id=r.project_id where p.status='active' and r.workflow_key='plan.cycle' and r.status='failed' and r.created_at>now()-interval '48 hours'
        and not exists(select 1 from runs x where x.project_id=r.project_id and x.workflow_key=r.workflow_key and x.status='succeeded' and x.created_at>r.created_at))::text as plan_failures,
      ((select count(*) from integration_health h join projects p on p.id=h.project_id where p.status='active' and not (h.provider='library.stock' and h.status='needs_auth') and (h.status<>'ok' or h.updated_at<now()-interval '8 days'))+
       (select count(*) from projects p where p.status='active' and not exists(select 1 from integration_health h where h.project_id=p.id)))::text as integrations,
      (select count(*) from jobs where queue='heavy' and state='ready' and run_after<now()-interval '2 hours')::text as heavy,
      (select at from system_heartbeat where key='backup_verified') as backup`,
    ),
  )
  // Dos matices para no gritar por lo que no es avería: un trabajo muerto deja
  // de contar cuando su flujo vuelve a salir bien, y los bancos de material son
  // opcionales: sin su clave el vídeo sale igual, con fondos de color.
  const lastTick = r.at ? new Date(r.at) : null
  // El reloj limita llamadas a 15 min (inline) o 60 min (heavy).
  // Una ventana de 10 min marcaría fallo durante pausas deliberadas de ahorro.
  // Los trabajos vencidos se evalúan por separado y nunca quedan ocultos.
  const clockHealthy =
    !!lastTick && Date.now() - lastTick.getTime() < 75 * 60_000 && Number(r.vencidos) === 0
  const productionHealthy =
    Number(r.plan_failures) === 0 && Number(r.dead) === 0 && Number(r.heavy) === 0
  const integrationsHealthy = Number(r.integrations) === 0
  const backupHealthy = !!r.backup && Date.now() - new Date(r.backup).getTime() < 48 * 3600_000
  return {
    ok: true,
    lastTick,
    ageSeconds: lastTick ? Math.round((Date.now() - lastTick.getTime()) / 1000) : null,
    vencidos: Number(r.vencidos),
    clockHealthy,
    productionHealthy,
    integrationsHealthy,
    backupHealthy,
    recentDeadJobs: Number(r.dead),
    consecutivePlanFailures: Number(r.plan_failures),
    delayedHeavyJobs: Number(r.heavy),
    healthy: clockHealthy && productionHealthy && integrationsHealthy && backupHealthy,
  }
}
