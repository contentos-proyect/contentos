import { after, NextResponse } from 'next/server'
import { decidirAprobacion, empujarTrasAprobar } from '../../../lib/aprobar'
import { avisarAprobacionesPorTelegram } from '../../../lib/avisos-telegram'
import { db } from '../../../lib/engine'
import { consultaInformativa } from '../../../lib/gino-consulta'
import { urlBase } from '../../../lib/oauth'
import { clienteTelegram, secretoValido, tokenTelegram } from '../../../lib/telegram'
import { atenderTelegram, type ActualizacionTelegram } from '../../../lib/telegram-webhook'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Donde Telegram avisa de lo que pasa en el bot: un `/start` para vincular el
 * chat o un botón pulsado en un aviso.
 *
 * Dos puertas antes de tocar nada: el secreto que Telegram manda en cada
 * llamada (lo fija ContentOS al registrar esta dirección) y, dentro de
 * `atenderTelegram`, que el chat esté vinculado.
 *
 * Se contesta 200 aunque algo falle por dentro: con un error, Telegram
 * reintenta la misma actualización una y otra vez, y un botón pulsado no
 * debería decidirse dos veces (aunque `decidirAprobacion` ya lo impide).
 */
export async function POST(request: Request): Promise<NextResponse> {
  const token = tokenTelegram()
  if (!token) return NextResponse.json({ error: 'Telegram no configurado' }, { status: 404 })
  if (!secretoValido(request.headers.get('x-telegram-bot-api-secret-token'), token)) {
    return NextResponse.json({ error: 'no autorizado' }, { status: 401 })
  }

  const actualizacion = (await request.json().catch(() => null)) as ActualizacionTelegram | null
  if (!actualizacion) return NextResponse.json({ ok: true })

  try {
    const resultado = await atenderTelegram(actualizacion, {
      database: await db(),
      cliente: clienteTelegram(token),
      decidir: decidirAprobacion,
      // Lo aprobado suele ser un envío: se empuja ya, pero DESPUÉS de
      // contestar, para que el botón no se quede dando vueltas.
      alAprobar: () =>
        after(() =>
          empujarTrasAprobar().catch((err) => console.error('[telegram] latido tras aprobar', err)),
        ),
      urlWeb: urlBase(),
      consultar: (userId, texto) => consultaInformativa(userId, texto),
      diferirConsulta: (trabajo) => after(trabajo),
    })
    // Recién vinculado: lo que ya esperaba aprobación llega ahora, sin
    // esperar al siguiente latido.
    if (resultado === 'vinculado') {
      after(() =>
        avisarAprobacionesPorTelegram().catch((err) => console.error('[telegram] avisos', err)),
      )
    }
  } catch (err) {
    console.error('[telegram] webhook', err)
  }
  return NextResponse.json({ ok: true })
}
