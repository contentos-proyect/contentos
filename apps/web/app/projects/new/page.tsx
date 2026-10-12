import { crearProyectoCompleto } from '../../actions'
import { Asistente } from './asistente'

export const metadata = { title: 'Nuevo proyecto · ContentOS' }

export default function NuevoProyecto() {
  return (
    <main>
      <div className="cabecera">
        <div>
          <div className="migas">Proyectos</div>
          <h1>Crear un proyecto</h1>
          <p className="lede">
            Dale a tu marca un espacio propio. Su información, cuentas, presupuesto e instrucciones
            se mantienen separados de los demás proyectos. Puedes completar los detalles después.
          </p>
        </div>
      </div>

      <Asistente action={crearProyectoCompleto} />
    </main>
  )
}
