import 'server-only'
import { createRouter } from '@contentos/adapters'
import { db, usageStore } from './engine'
import { responderPendientesAutomaticas } from './atencion'
import { proponerPendientesIA } from './atencion-ia'

export async function procesarAtencion() {
  const base = await db()
  await base.withSystem((sql) =>
    sql.query(
      `insert into system_heartbeat(key,at,detail) values('whatsapp_runtime',now(),$1) on conflict(key) do update set at=excluded.at,detail=excluded.detail`,
      [JSON.stringify({ enabled: process.env['WHATSAPP_LIVE'] === 'true' })],
    ),
  )
  await responderPendientesAutomaticas(base)
  const permiso = await base.withSystem((sql) =>
    sql.maybeOne(`select id from messaging_accounts where ai_allowed and mode<>'off' limit 1`),
  )
  if (!permiso) return
  const router = createRouter({
    env: { ...process.env, ALLOW_PAID_MODELS: 'false' },
    usage: await usageStore(),
  })
  await proponerPendientesIA(base, router)
}
