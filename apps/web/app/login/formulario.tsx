'use client'

import { useActionState } from 'react'
import { crearPrimeraCuenta, entrar } from './acciones'

/**
 * Cliente por una sola razón: enseñar el error sin recargar y sin perder lo
 * escrito. `useActionState` sostiene el mensaje que devuelve la acción del
 * servidor, que es donde de verdad se decide si entras.
 */
export function Formulario({ primeraVez }: { primeraVez: boolean }) {
  const [error, accion, enviando] = useActionState<string | null, FormData>(
    primeraVez ? crearPrimeraCuenta : entrar,
    null,
  )

  return (
    <form action={accion} className="stack">
      <p className="lede">
        {primeraVez
          ? 'No hay ninguna cuenta todavía. Crea la tuya: será la única que pueda entrar.'
          : 'Inicia sesión para continuar con tus proyectos.'}
      </p>

      <label>
        Correo electrónico
        <input name="email" type="email" autoComplete="username" autoFocus required />
      </label>

      <label>
        Contraseña
        <input
          name="contrasena"
          type="password"
          autoComplete={primeraVez ? 'new-password' : 'current-password'}
          required
          minLength={primeraVez ? 12 : undefined}
        />
      </label>

      {primeraVez && (
        <label>
          Repite la contraseña
          <input name="repetida" type="password" autoComplete="new-password" required />
        </label>
      )}

      {error && (
        <p className="aviso err" role="alert">
          {error}
        </p>
      )}

      <button type="submit" disabled={enviando}>
        {enviando ? 'Verificando…' : primeraVez ? 'Crear mi espacio' : 'Entrar a ContentOS'}
      </button>

      {primeraVez && (
        <p className="muted">
          Mínimo 12 caracteres. Guárdala en tu gestor de contraseñas: detrás de esta puerta están
          las credenciales de tus cuentas reales.
        </p>
      )}
    </form>
  )
}
