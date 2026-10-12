'use client'

import Link from 'next/link'
import { Icon } from './ui/icons'

/** No mostramos excepciones, credenciales ni detalles internos al visitante. */
export default function ErrorDePantalla({
  retry,
}: {
  error: Error & { digest?: string }
  retry: () => void
}) {
  return (
    <section className="bloqueado" role="alert">
      <div className="icono">
        <Icon name="nube" size={30} />
      </div>
      <h2>No pudimos cargar esta pantalla</h2>
      <p>
        Tu trabajo guardado sigue ahí. Intenta cargar de nuevo o vuelve al inicio para continuar.
      </p>
      <div className="error-acciones">
        <button type="button" onClick={() => retry()}>
          Volver a intentar
        </button>
        <Link href="/" className="ghost">
          Ir al inicio
        </Link>
      </div>
    </section>
  )
}
