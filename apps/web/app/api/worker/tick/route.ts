import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { tick } from '@contentos/engine'
import { avisarAprobacionesPorTelegram } from '../../../../lib/avisos-telegram'
import { db, engineDeps, latido } from '../../../../lib/engine'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

/**
 * El latido del sistema.
 *
 * Lo llama el reloj de la base (`app.reloj_latir`, con pg_cron y pg_net) y
 * SOLO cuando hay trabajo. Preguntar «¿hay algo?» cuesta una consulta en
 * Postgres; cada llamada aquí arranca una función que Vercel factura como CPU
 * activa, y en Hobby son 4 horas al mes. Nunca un cron que llame cada minuto
 * «por si acaso»: eso se comió en días la cuota de otro proyecto (ADR-0023).
 *
 * Nunca hace el trabajo largo: drena un lote acotado del carril `inline` y
 * despierta a GitHub Actions para el pesado.
 */
function autorizado(request: Request): boolean {
  const expected = process.env['WORKER_SECRET']
  // Sin secreto configurado, solo se permite en desarrollo local. En producción
  // un endpoint de worker abierto es una invitación a que te agoten el
  // presupuesto desde fuera.
  if (!expected) return process.env['NODE_ENV'] !== 'production'

  const header = request.headers.get('authorization') ?? ''
  const provided = header.startsWith('Bearer ') ? header.slice(7) : header
  const a = Buffer.from(provided)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

export async function POST(request: Request): Promise<NextResponse> {
  if (!autorizado(request)) {
    return NextResponse.json({ error: 'no autorizado' }, { status: 401 })
  }

  const url = new URL(request.url)
  const lanes = (url.searchParams.get('lanes') ?? 'inline').split(',').filter(Boolean)
  // Acotado: un parámetro mal puesto no convierte un latido en un drenaje sin fin.
  const batch = Math.min(10, Math.max(1, Number(url.searchParams.get('batch')) || 5))

  try {
    const deps = await engineDeps()
    // En Vercel, `latido` deja fuera el carril pesado aunque se pida y, si hay
    // trabajo de ese carril, despierta a quien sí puede hacerlo.
    const report = await tick(deps, latido({ lanes, batch, budgetMs: 240_000 }))
    // Lo que este latido dejó esperando aprobación sale ya al móvil. Que
    // Telegram falle no tumba el latido: la aprobación queda sin avisar y el
    // siguiente lo reintenta.
    const telegram = await avisarAprobacionesPorTelegram().catch((err: unknown) => ({
      error: err instanceof Error ? err.message : String(err),
    }))
    return NextResponse.json({ ...report, telegram })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    )
  }
}

/** Sonda de salud: no requiere secreto y no toca la cola. */
export async function GET(): Promise<NextResponse> {
  try {
    const database = await db()
    // Con el reloj bajo demanda, un latido viejo suele ser «no había nada que
    // hacer»: el reloj solo despierta a la web cuando hay trabajo. Hasta el
    // 27/09/2026 esto decía `healthy: false` a la hora de silencio con todo en
    // orden. Lo que sí delata un fallo es trabajo vencido sin drenar: trabajos
    // listos o programaciones de proyectos activos que llevan esperando más de
    // lo que el reloj tarda en recogerlos (15 min entre llamadas, con margen).
    // El carril pesado no cuenta: lo drena GitHub Actions, no este reloj.
    const row = await database.withSystem((sql) =>
      sql.one<{ at: string | null; vencidos: string }>(
        `select (select at from system_heartbeat where key = 'tick') as at,
                ((select count(*) from jobs j join projects p on p.id = j.project_id
                   where p.status = 'active' and j.state = 'ready' and j.queue <> 'heavy'
                     and j.run_after < now() - interval '30 minutes')
               + (select count(*) from schedules s join projects p on p.id = s.project_id
                   where p.status = 'active' and s.enabled
                     and s.next_run_at < now() - interval '45 minutes'))::text as vencidos`,
      ),
    )
    const lastTick = row.at ? new Date(row.at) : null
    const ageS = lastTick ? Math.round((Date.now() - lastTick.getTime()) / 1000) : null
    const vencidos = Number(row.vencidos)
    return NextResponse.json({
      ok: true,
      lastTick,
      ageSeconds: ageS,
      vencidos,
      healthy: lastTick !== null && vencidos === 0,
    })
  } catch (err) {
    console.error('[sonda]', err)
    return NextResponse.json(
      // El motivo va al registro, no a una ruta pública sin sesión.
      { ok: false, error: 'la base no responde' },
      { status: 503 },
    )
  }
}
