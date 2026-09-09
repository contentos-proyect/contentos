import { redirect } from 'next/navigation'
import { hayUsuarios, sesionActual } from '../../lib/auth'
import { Formulario } from './formulario'

export const dynamic = 'force-dynamic'

/**
 * La puerta.
 *
 * Tiene dos caras según el estado de la instalación: si no hay ninguna cuenta,
 * ofrece crear la primera; si ya la hay, pide entrar. No es un modo de
 * instalación aparte porque un modo aparte hay que acordarse de cerrarlo, y
 * esto se cierra solo en cuanto existe el primer usuario.
 */
export default async function Login() {
  if (await sesionActual()) redirect('/')

  let primeraVez = false
  let arranque: string | null = null
  try {
    primeraVez = !(await hayUsuarios())
  } catch (err) {
    // Si la base no responde no se puede saber si hay cuentas, y ante la duda
    // NO se ofrece crear una: sería una puerta abierta cada vez que la base
    // tenga un mal minuto.
    arranque = err instanceof Error ? err.message : String(err)
  }

  return (
    <main className="puerta">
      <div className="card puerta-caja">
        <h1 className="brand">ContentOS</h1>

        {arranque ? (
          <>
            <p className="aviso err">
              <b>No se puede comprobar quién eres.</b>
            </p>
            <p className="mono">{arranque}</p>
            <p className="muted">
              Casi siempre es que falta migrar la base de datos: <code>npm run db:migrate</code>.
            </p>
          </>
        ) : (
          <Formulario primeraVez={primeraVez} />
        )}
      </div>
    </main>
  )
}
