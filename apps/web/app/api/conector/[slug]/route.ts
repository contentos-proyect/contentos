import { after, NextResponse } from 'next/server'
import { autorizarConector, encargoConector } from '../../../../lib/conector'
import { db, engineDeps, latido } from '../../../../lib/engine'
import { tick } from '@contentos/engine'
import { findProjectBySlug } from '../../../../lib/queries'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
type Contexto = { params: Promise<{ slug: string }> }
async function autorizado(request: Request, ctx: Contexto) {
  const auth = request.headers.get('authorization') ?? ''
  if (!/^Bearer \S{32,256}$/.test(auth)) return null
  const { slug } = await ctx.params,
    p = await findProjectBySlug(slug)
  return p && autorizarConector(p.id, request.headers.get('authorization')) ? p : null
}
export async function GET(request: Request, ctx: Contexto) {
  const p = await autorizado(request, ctx)
  if (!p) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const base = await db()
  const datos = await base.withProject(p.id, async (sql) => ({
    proyecto: p.slug,
    cuentas: await sql.query(
      `select id,platform,coalesce(handle,display_name) as nombre,status from channels order by created_at limit 20`,
    ),
    activos: await sql.query(
      `select id,kind,filename,status from assets where status='ready' and kind in ('image','video') order by created_at desc limit 100`,
    ),
    publicaciones: await sql.query(
      `select id,platform,title,state,scheduled_for,external_url from publications order by created_at desc limit 60`,
    ),
  }))
  return NextResponse.json(datos, { headers: { 'Cache-Control': 'no-store' } })
}
export async function POST(request: Request, ctx: Contexto) {
  const p = await autorizado(request, ctx)
  if (!p) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const body = await request.text()
  if (Buffer.byteLength(body) > 16384)
    return NextResponse.json({ error: 'Encargo demasiado grande' }, { status: 413 })
  let raw: unknown
  try {
    raw = JSON.parse(body)
  } catch {
    return NextResponse.json({ error: 'JSON inválido' }, { status: 400 })
  }
  try {
    const ids = await encargoConector(
      await db(),
      p.id,
      request.headers.get('idempotency-key') ?? '',
      raw,
    )
    after(async () => {
      await tick(
        await engineDeps(),
        latido({ batch: 5, lanes: ['inline'], budgetMs: 20_000 }),
      ).catch(() => null)
    })
    return NextResponse.json(
      { encargos: ids, estado: 'pendiente', requiereAprobacion: true },
      { status: 202 },
    )
  } catch {
    return NextResponse.json(
      {
        error:
          'No se pudo aceptar. Revisa formato, fecha, cuentas, archivos y clave de idempotencia; no se ha autorizado ningún envío',
      },
      { status: 400 },
    )
  }
}
