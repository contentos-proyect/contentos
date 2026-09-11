import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { tick } from '@contentos/engine'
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
    return NextResponse.json(report)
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
    const row = await database.withSystem((sql) =>
      sql.maybeOne<{ at: string }>(`select at from system_heartbeat where key = 'tick'`),
    )
    const lastTick = row ? new Date(row.at) : null
    const ageS = lastTick ? Math.round((Date.now() - lastTick.getTime()) / 1000) : null
    return NextResponse.json({
      ok: true,
      lastTick,
      ageSeconds: ageS,
      // Con el reloj bajo demanda, un latido viejo puede ser «no había nada
      // que hacer». Lo que sí delata un fallo es trabajo vencido sin drenar.
      healthy: ageS !== null && ageS < 600,
    })
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 503 },
    )
  }
}
