import { NextResponse, type NextRequest } from 'next/server'
import { COOKIE } from './lib/cookie'

/**
 * El cerrojo de fuera.
 *
 * Aquí solo se mira si HAY cookie, no si vale: comprobarla exige consultar la
 * base, y esto corre antes de cada petición, incluidas las que no llegan a
 * pintar nada. La documentación de Next lo dice explícitamente —el proxy es
 * para comprobaciones optimistas, no para gestionar la sesión—.
 *
 * Quien decide de verdad es el layout, que sí consulta la base en cada carga.
 * Este cerrojo existe para lo otro: que una petición sin credencial ninguna se
 * dé la vuelta aquí, barata, sin despertar el cableado del motor.
 *
 * Por defecto se cierra TODO. Lo que se pueda abrir sin sesión se nombra
 * abajo, una ruta cada vez. Al revés —cerrar lo que se te ocurra— la pantalla
 * que olvides queda abierta y no hay nada que te avise.
 */
export function proxy(request: NextRequest) {
  if (request.cookies.get(COOKIE)) return NextResponse.next()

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
     *  - /_next/*        el código y los recursos que pinta el navegador
     *  - favicon, robots archivos sueltos de la raíz
     *
     * Lo demás no revela datos: son ficheros estáticos del propio programa.
     */
    '/((?!login|api/worker|api/media|_next/static|_next/image|favicon.ico|robots.txt).*)',
  ],
}
