import { timingSafeEqual } from 'node:crypto'
import { after, NextResponse } from 'next/server'
import { db } from '../../../lib/engine'
import { firmaWhatsApp, recibirWhatsApp } from '../../../lib/atencion'
import { procesarAtencion } from '../../../lib/atencion-procesar'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(request: Request) {
  const u = new URL(request.url),
    token = process.env['WHATSAPP_VERIFY_TOKEN'],
    recibido = u.searchParams.get('hub.verify_token') ?? ''
  if (!token) return new Response('No configurado', { status: 404 })
  if (
    u.searchParams.get('hub.mode') !== 'subscribe' ||
    Buffer.byteLength(recibido) !== Buffer.byteLength(token) ||
    !timingSafeEqual(Buffer.from(recibido), Buffer.from(token))
  )
    return new Response('No autorizado', { status: 401 })
  const challenge = u.searchParams.get('hub.challenge') ?? ''
  if (!/^\d{1,100}$/.test(challenge)) return new Response('Petición inválida', { status: 400 })
  return new Response(challenge, { headers: { 'Content-Type': 'text/plain' } })
}

export async function POST(request: Request) {
  const secret = process.env['WHATSAPP_APP_SECRET']
  if (!secret) return new Response('No configurado', { status: 404 })
  if (!request.body) return new Response('Petición inválida', { status: 400 })
  const lector = request.body.getReader(),
    trozos: Uint8Array[] = []
  let total = 0
  while (true) {
    const { done, value } = await lector.read()
    if (done) break
    total += value.byteLength
    if (total > 262144) {
      await lector.cancel()
      return new Response('Carga demasiado grande', { status: 413 })
    }
    trozos.push(value)
  }
  const raw = Buffer.concat(trozos).toString('utf8')
  if (!firmaWhatsApp(raw, request.headers.get('x-hub-signature-256'), secret))
    return new Response('No autorizado', { status: 401 })
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return new Response('Petición inválida', { status: 400 })
  }
  try {
    await recibirWhatsApp(await db(), parsed)
    after(async () => {
      await procesarAtencion().catch(() => null)
    })
    return NextResponse.json({ ok: true })
  } catch {
    // No registrar cuerpos, teléfonos ni credenciales. 503 permite que Meta
    // reentregue; la clave única evita duplicar lo ya guardado.
    return NextResponse.json({ error: 'No se pudo guardar la actualización' }, { status: 503 })
  }
}
