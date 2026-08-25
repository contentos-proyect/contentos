import type { Metadata } from 'next'
import './globals.css'
import { Sidebar, type ProyectoNav } from './ui/sidebar'
import { listProjects } from '../lib/queries'

export const metadata: Metadata = {
  title: 'ContentOS',
  description: 'Tu equipo de contenido, trabajando solo',
}

export const dynamic = 'force-dynamic'

export default async function RootLayout({ children }: { children: React.ReactNode }) {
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
          <Sidebar proyectos={proyectos} />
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
