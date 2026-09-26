import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import {
  COOKIE_ESTADO,
  estadoProveedor,
  nuevoEstado,
  urlDeConsentimiento,
} from '../../../../../lib/oauth'
import { findProjectBySlug } from '../../../../../lib/queries'
import { sesionActual } from '../../../../../lib/auth'

export const dynamic = 'force-dynamic'

/**
 * Manda al usuario a dar permiso.
 *
 * El estado que viaja a la plataforma lleva un aleatorio, y ese mismo aleatorio
 * queda en una cookie httpOnly. Al volver se comparan: si no coinciden, alguien
 * ha fabricado la vuelta y no se canjea nada. Es el ataque clásico de OAuth —
 * conseguir que conectes TU cuenta a la sesión de OTRO— y la cookie es lo único
 * que lo impide.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ provider: string }> },
): Promise<NextResponse> {
  // Conectar una cuenta es escribir un token en un proyecto: solo con sesión
  // abierta de verdad, no con una cookie que solo pasó el proxy.
  if (!(await sesionActual())) return NextResponse.redirect(new URL('/login', request.url))
  const { provider } = await params
  const url = new URL(request.url)
  const slug = url.searchParams.get('proyecto') ?? ''

  const estado = estadoProveedor(provider)
  if (!estado) {
    return NextResponse.json({ error: `Proveedor desconocido: ${provider}` }, { status: 404 })
  }

  const proyecto = slug ? await findProjectBySlug(slug) : null
  if (!proyecto) {
    return NextResponse.json({ error: 'Falta el proyecto o no existe' }, { status: 400 })
  }

  if (!estado.configurado) {
    // No se manda al usuario a una pantalla de error de Google: se le devuelve
    // a la página que explica qué falta.
    return NextResponse.redirect(`${url.origin}/projects/${slug}/conexiones?falta=${provider}`)
  }

  const state = nuevoEstado(proyecto.id, slug)
  // `?permiso=publicar`: el botón que además pide poder publicar.
  const consentimiento = urlDeConsentimiento(
    provider,
    state,
    url.searchParams.get('permiso') === 'publicar',
  )
  if (!consentimiento) {
    return NextResponse.json({ error: 'No se pudo construir la autorización' }, { status: 500 })
  }

  const tarro = await cookies()
  tarro.set(COOKIE_ESTADO, state, {
    httpOnly: true,
    sameSite: 'lax',
    secure: url.protocol === 'https:',
    path: '/',
    // Diez minutos: lo que tarda una persona en autorizar sin prisa. Más
    // tiempo solo amplía la ventana en la que la cookie sirve de algo.
    maxAge: 600,
  })

  return NextResponse.redirect(consentimiento)
}
