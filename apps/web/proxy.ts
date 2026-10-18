import { NextResponse, type NextRequest } from 'next/server'
import { CABECERA_RUTA, COOKIE } from './lib/cookie'
import { testigoFirmado } from './lib/testigo'

/**
 * El cerrojo de fuera.
 *
 * Aquí se mira que la cookie venga FIRMADA por este servidor, no si la sesión
 * sigue abierta: eso exige consultar la base, y esto corre antes de cada
 * petición, incluidas las que no llegan a pintar nada. La documentación de Next
 * lo dice explícitamente —el proxy es para comprobaciones optimistas, no para
 * gestionar la sesión—. Optimista, pero no falsificable.
 *
 * Quien decide de verdad es la base: el layout la consulta en cada carga y cada
 * acción de servidor llama a `exigirSesion()` antes de hacer nada.
 * Este cerrojo existe para lo otro: que una petición sin credencial ninguna se
 * dé la vuelta aquí, barata, sin despertar el cableado del motor.
 *
 * Por defecto se cierra TODO. Lo que se pueda abrir sin sesión se nombra
 * abajo, una ruta cada vez. Al revés —cerrar lo que se te ocurra— la pantalla
 * que olvides queda abierta y no hay nada que te avise.
 */
export function proxy(request: NextRequest) {
  // Hasta el 26/09/2026 aquí bastaba con que HUBIERA cookie, y una inventada
  // entraba hasta el panel. Ahora tiene que venir firmada por este servidor
  // (`lib/testigo.ts`): sigue sin consultar la base, pero ya no se puede fabricar.
  if (testigoFirmado(request.cookies.get(COOKIE)?.value)) {
    // La ruta pedida viaja al layout, que la necesita para saber si está
    // pintando la puerta o una pantalla que exige sesión. Se sobrescribe
    // siempre: la cabecera que traiga el navegador no cuenta.
    const cabeceras = new Headers(request.headers)
    cabeceras.set(CABECERA_RUTA, request.nextUrl.pathname)
    return NextResponse.next({ request: { headers: cabeceras } })
  }

  const destino = new URL('/login', request.url)
  return NextResponse.redirect(destino)
}

export const config = {
  matcher: [
    /*
     * Todo, menos:
     *  - /login          la propia puerta, o no habría forma de llamar
     *  - /api/worker     el latido: lo llama el reloj de la base, que no
     *                    tiene cookie, y se protege con su propio secreto
     *  - /api/media      los archivos que se mandan a publicar: los descarga la
     *                    plataforma, sin cookie; cada URL lleva su firma y caduca
     *  - /api/telegram   el bot: lo llama Telegram, sin cookie; exige el secreto
     *                    que ContentOS le dio al registrarlo y un chat vinculado
     *  - /_next/*        el código y los recursos que pinta el navegador
     *  - favicon, icon.svg y robots: archivos estáticos de la raíz
     *
     * Lo demás no revela datos: son ficheros estáticos del propio programa.
     */
    '/((?!login|api/worker|api/media|api/telegram|api/whatsapp$|api/conector/[^/]+$|_next/static|_next/image|favicon.ico|icon\\.svg$|robots.txt).*)',
  ],
}
