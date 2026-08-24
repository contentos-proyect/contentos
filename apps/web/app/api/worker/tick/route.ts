import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { buildHeavyDispatcher, tick } from '@contentos/engine'
import { db, engineDeps } from '../../../../lib/engine'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

/**
 * El latido del sistema.
 *
 * En producción lo invoca `pg_cron` cada minuto vía `pg_net`, desde dentro de
 * la base de datos. Eso lo hace independiente del plan de Vercel y de sus
 * límites de cron, y hace que sobreviva a un despliegue roto del frontend.
 *
 * Nunca hace el trabajo: lo reparte y drena un lote acotado.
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
  const batch = Number(url.searchParams.get('batch') ?? 5)

  try {
    const deps = await engineDeps()

    // Esta función NO puede hacer el trabajo pesado —no cabe en su límite de
    // tiempo— pero sí es la única que mira la cola cada minuto. Así que es
    // quien despierta a quien sí puede. Sin configurar, no despierta a nadie
    // y el carril pesado espera a que lo drene otro.
    const dispatcher = buildHeavyDispatcher(process.env)

    const report = await tick(deps, {
      lanes,
      batch,
      ...(dispatcher ? { heavy: { dispatcher } } : {}),
      // Margen amplio dentro del límite de la función: el tick debe terminar
      // siempre por su cuenta, nunca por timeout de la plataforma.
      budgetMs: 240_000,
    })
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
      // Diez minutos sin latido significa que el sistema dejó de trabajar en
      // silencio, que es el fallo más difícil de notar de todo el diseño.
      healthy: ageS !== null && ageS < 600,
    })
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 503 },
    )
  }
}
