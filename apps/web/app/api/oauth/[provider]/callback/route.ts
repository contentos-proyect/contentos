import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import { asProjectId, igualSeguro } from '@contentos/core'
import { CHANNELS_WORKFLOW } from '@contentos/agents'
import { createRun, tick } from '@contentos/engine'
import {
  COOKIE_ESTADO,
  canjearCodigo,
  guardarCredencial,
  leerEstado,
  PROVEEDORES,
} from '../../../../../lib/oauth'
import { db, engineDeps, latido } from '../../../../../lib/engine'
import { sesionActual } from '../../../../../lib/auth'

export const dynamic = 'force-dynamic'

/** Vuelve a la pantalla de conexiones con un mensaje entendible. */
function volver(origen: string, slug: string, params: Record<string, string>): NextResponse {
  const u = new URL(`${origen}/projects/${slug || ''}/conexiones`)
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v)
  return NextResponse.redirect(u.toString())
}

/**
 * La vuelta de la plataforma.
 *
 * Orden deliberado: primero se comprueba el estado, y solo después se toca el
 * código. Canjear antes de validar significaría que cualquiera que fabrique una
 * vuelta consigue que el sistema haga una petición con las credenciales de la
 * app — y en el peor caso, que se guarde en este proyecto un token de una
 * cuenta que no es de nadie de aquí.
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
  const origen = url.origin

  const tarro = await cookies()
  const guardado = tarro.get(COOKIE_ESTADO)?.value ?? ''
  // La cookie se quema pase lo que pase: un estado de un solo uso que sobrevive
  // al primer intento deja de ser de un solo uso.
  tarro.delete(COOKIE_ESTADO)

  const info = leerEstado(guardado)
  const slug = info?.slug ?? ''

  if (!PROVEEDORES[provider]) {
    return volver(origen, slug, { error: 'proveedor-desconocido' })
  }

  // El usuario dijo que no, o la plataforma se quejó.
  const rechazo = url.searchParams.get('error')
  if (rechazo) {
    return volver(origen, slug, { error: 'rechazado', detalle: rechazo.slice(0, 80) })
  }

  const recibido = url.searchParams.get('state') ?? ''
  if (!guardado || !info || !igualSeguro(guardado, recibido)) {
    return volver(origen, slug, { error: 'estado-invalido' })
  }

  const code = url.searchParams.get('code') ?? ''
  if (!code) return volver(origen, slug, { error: 'sin-codigo' })

  const projectId = asProjectId(info.projectId)

  try {
    const token = await canjearCodigo(provider, code)
    if (!token.accessToken) return volver(origen, slug, { error: 'sin-token' })

    await guardarCredencial(projectId, provider, token)

    const database = await db()
    await database.withProject(projectId, (sql) =>
      sql.query(
        `insert into events (project_id, kind, severity, actor, summary, data)
         values ($1, 'oauth.connected', 'info', 'user:alberto', $2, $3)`,
        [
          projectId,
          `Cuenta de ${PROVEEDORES[provider]!.nombre} conectada`,
          JSON.stringify({ provider, scopes: token.scope, renovable: Boolean(token.refreshToken) }),
        ],
      ),
    )

    // Conectar la cuenta no basta para poder publicar: hace falta saber QUÉ
    // canal hay detrás. Se pregunta ahora y no en el próximo mantenimiento
    // porque, hasta que exista el canal, el plan cree que no hay a dónde
    // publicar y no propone nada. Si falla, la conexión sigue siendo buena: el
    // mantenimiento lo reintenta solo cada seis horas.
    if (provider === 'google' || provider === 'meta') {
      try {
        await createRun(database, {
          projectId,
          spec: CHANNELS_WORKFLOW,
          trigger: { type: 'event', detail: { origin: 'system', source: 'oauth.connected' } },
          idempotencyKey: `channels:${provider}:${Date.now()}`,
        })
        await tick(await engineDeps(), latido({ batch: 3, lanes: ['inline'], budgetMs: 15_000 }))
      } catch {
        // Ver arriba: no es motivo para decir que la conexión falló.
      }
    }

    // Si el acceso caduca pronto y no hay forma de renovarlo, el sistema dejará
    // de trabajar de noche. Se avisa aquí porque el síntoma —«dejó de
    // publicar»— aparecería mucho después y sin pista de por qué.
    //
    // No basta con mirar el refresh token: Meta no da ninguno nunca, y aun así
    // el acceso dura sesenta días porque el canje se cambia por uno largo. Con
    // la regla anterior toda conexión de Meta nacía con una alarma falsa.
    const duradero = Boolean(token.refreshToken) || (token.expiresInS ?? 0) >= 24 * 3600
    return volver(origen, slug, {
      ok: provider,
      ...(duradero ? {} : { aviso: 'sin-refresco' }),
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return volver(origen, slug, { error: 'canje-fallido', detalle: msg.slice(0, 120) })
  }
}
