import Link from 'next/link'
import { Icon } from './ui/icons'

export default function NoEncontrado() {
  return (
    <main className="bloqueado">
      <div className="icono">
        <Icon name="lupa" size={30} />
      </div>
      <h1>Este espacio no está disponible</h1>
      <p>
        El enlace puede haber cambiado o el contenido ya no existe. Vuelve al inicio para encontrar
        tus proyectos.
      </p>
      <div className="error-acciones">
        <Link href="/" className="principal">
          Volver al inicio
        </Link>
      </div>
    </main>
  )
}
