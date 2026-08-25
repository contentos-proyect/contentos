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
            Un proyecto es una marca con su propia cabeza: su memoria, sus cuentas, su presupuesto y
            sus reglas. Nada de lo que aprenda aquí se filtra a los demás.
          </p>
        </div>
      </div>

      <Asistente action={crearProyectoCompleto} />
    </main>
  )
}
