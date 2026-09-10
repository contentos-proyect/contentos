'use client'

import { useEffect, useRef, useState, type ButtonHTMLAttributes } from 'react'
import { useFormStatus } from 'react-dom'

/**
 * El botón de enviar de todos los formularios.
 *
 * Una acción de servidor sin nada que se mueva en pantalla es indistinguible
 * de un botón roto, y la respuesta natural a un botón roto es pulsarlo otra
 * vez: cada pulsación era un ciclo nuevo. Aquí el botón se bloquea mientras
 * la acción corre y, al terminar, confirma durante un momento.
 *
 * Si el formulario tiene varios botones con `name`/`value` (aprobar/rechazar),
 * solo el pulsado dice «Trabajando…»; todos quedan bloqueados igual.
 * Un error no llega aquí: lo recoge la pantalla de error de Next.
 */
export function BotonEnviar({
  children,
  disabled,
  confirmar,
  ...resto
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  /** Pregunta antes de enviar. Para lo que no se puede deshacer. */
  confirmar?: string
}) {
  const { pending, data } = useFormStatus()
  const [hecho, setHecho] = useState(false)
  const antes = useRef(false)

  useEffect(() => {
    if (antes.current && !pending) {
      setHecho(true)
      const t = setTimeout(() => setHecho(false), 2500)
      antes.current = pending
      return () => clearTimeout(t)
    }
    antes.current = pending
  }, [pending])

  const nombre = typeof resto.name === 'string' ? resto.name : undefined
  const esEste = pending && (!nombre || !data || data.get(nombre) === String(resto.value ?? ''))

  return (
    <button
      {...resto}
      type="submit"
      disabled={disabled || pending}
      aria-busy={pending || undefined}
      onClick={
        confirmar
          ? (e) => {
              if (!window.confirm(confirmar)) e.preventDefault()
            }
          : undefined
      }
    >
      {esEste ? 'Trabajando…' : hecho && !pending ? '✓ Hecho' : children}
    </button>
  )
}
