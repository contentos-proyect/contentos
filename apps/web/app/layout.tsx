import type { Metadata } from 'next'
import './globals.css'
import { Sidebar, type ProyectoNav } from './ui/sidebar'
import { estadoGeneral, listProjects, type EstadoGeneral } from '../lib/queries'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { sesionActual } from '../lib/auth'
import { CABECERA_RUTA } from '../lib/cookie'
import { Contexto } from './ui/contexto'

export const metadata: Metadata = {
  title: 'ContentOS',
  description: 'Tu equipo de contenido, trabajando solo',
}

export const dynamic = 'force-dynamic'

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Quién eres, antes que nada. El proxy ya ha devuelto a la puerta a quien no
  // traía cookie; esto es lo que comprueba que la cookie que trae siga siendo
  // válida —que la sesión no se haya cerrado ni caducado—. Es una consulta por
  // carga, y es el precio de poder cerrar una sesión de verdad.
  const usuario = await sesionActual()

  // Sin sesión no se monta la navegación, y solo se pinta la puerta. Hasta el
  // 26/09/2026 aquí se pintaba «lo que venga» dando por hecho que solo podía ser
  // `/login`; con una cookie inventada venía el panel entero, datos incluidos.
  // El proxy no corre en `/login`, así que sin su cabecera es la puerta; con
  // ella, cualquier otra ruta sin sesión vuelve a la puerta.
  if (!usuario) {
    const ruta = (await headers()).get(CABECERA_RUTA)
    if (ruta !== null && ruta !== '/login') redirect('/login')
    return (
      <html lang="es">
        <body>{children}</body>
      </html>
    )
  }

  // La lista de proyectos se lee aquí y no en cada página: es lo que sostiene
  // la navegación entera y cambia poco. Si la base todavía no está migrada, la
  // aplicación tiene que poder pintar la pantalla que EXPLICA eso, así que un
  // fallo aquí no puede tumbar el layout.
  let proyectos: ProyectoNav[] = []
  let animo: EstadoGeneral | undefined
  let arranque: string | null = null
  try {
    const [lista, general] = await Promise.all([listProjects(), estadoGeneral()])
    proyectos = lista.map((p) => ({
      slug: p.slug,
      name: p.name,
      status: p.status,
      pendientes: p.pendingApprovals,
    }))
    animo = general
  } catch (err) {
    arranque = err instanceof Error ? err.message : String(err)
  }

  return (
    <html lang="es">
      <body>
        <a className="saltar" href="#contenido-principal">
          Saltar al contenido
        </a>
        <div className="app">
          <Sidebar proyectos={proyectos} usuario={usuario.email} estado={animo} />
          <div className="espacio">
            <Contexto proyectos={proyectos} />
            <div className="lienzo" id="contenido-principal" tabIndex={-1}>
              {arranque && (
                <div className="aviso err">
                  <b>El sistema no ha podido arrancar.</b>
                  <p className="mono">{arranque}</p>
                  <p>
                    Casi siempre es que falta migrar la base de datos. Para en la terminal donde
                    corre el servidor y ejecuta <code>npm run db:migrate</code>.
                  </p>
                </div>
              )}
              {children}
            </div>
          </div>
        </div>
      </body>
    </html>
  )
}
