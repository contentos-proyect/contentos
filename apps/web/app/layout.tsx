import type { Metadata } from 'next'
import './globals.css'
import { Sidebar, type ProyectoNav } from './ui/sidebar'
import { listProjects } from '../lib/queries'
import { sesionActual } from '../lib/auth'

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

  // Sin sesión no se monta la navegación: se pinta lo que venga —que solo
  // puede ser la puerta— y se acabó. Así la pantalla de entrada no enseña de
  // refilón la lista de proyectos por el borde del marco.
  if (!usuario) {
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
  let arranque: string | null = null
  try {
    proyectos = (await listProjects()).map((p) => ({
      slug: p.slug,
      name: p.name,
      status: p.status,
      pendientes: p.pendingApprovals,
    }))
  } catch (err) {
    arranque = err instanceof Error ? err.message : String(err)
  }

  return (
    <html lang="es">
      <body>
        <div className="app">
          <Sidebar proyectos={proyectos} usuario={usuario.email} />
          <div className="lienzo">
            {arranque && (
              <div className="aviso err">
                <b>El sistema no ha podido arrancar.</b>
                <p className="mono">{arranque}</p>
                <p>
                  Casi siempre es que falta migrar la base de datos. Para en la terminal donde corre
                  el servidor y ejecuta <code>npm run db:migrate</code>.
                </p>
              </div>
            )}
            {children}
          </div>
        </div>
      </body>
    </html>
  )
}
