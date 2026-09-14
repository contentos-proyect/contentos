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
  let arranque = false
  let detalle: string | null = null
  try {
    primeraVez = !(await hayUsuarios())
  } catch (err) {
    // Si la base no responde no se puede saber si hay cuentas, y ante la duda
    // NO se ofrece crear una: sería una puerta abierta cada vez que la base
    // tenga un mal minuto.
    arranque = true
    // El detalle va SIEMPRE al registro del servidor y solo a la pantalla fuera
    // de producción. Esta página la ve cualquiera que abra la dirección sin
    // haber entrado, y un error de base de datos trae dentro el anfitrión y el
    // usuario con los que se intentó conectar. Diagnosticar en local no cuesta
    // nada; enseñárselo a un desconocido, sí.
    console.error('[login] no se pudo comprobar si hay cuentas', err)
    if (process.env['NODE_ENV'] !== 'production') {
      detalle = err instanceof Error ? err.message : String(err)
    }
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
            {detalle ? (
              <p className="mono">{detalle}</p>
            ) : (
              <p className="muted">El detalle está en los registros del servidor.</p>
            )}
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
