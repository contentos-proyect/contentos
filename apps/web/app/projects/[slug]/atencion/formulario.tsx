'use client'
import { useActionState } from 'react'
import { atencionAction } from '../../../acciones-atencion'
import type { ReactNode } from 'react'
export function FormularioAtencion({
  slug,
  tipo,
  cuenta,
  hilo,
  mensaje,
  children,
  boton,
  desactivado = false,
}: {
  slug: string
  tipo: string
  cuenta?: string
  hilo?: string
  mensaje?: string
  children?: ReactNode
  boton: string
  desactivado?: boolean
}) {
  const [estado, accion, pendiente] = useActionState(atencionAction, { mensaje: '' })
  return (
    <form action={accion}>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="tipo" value={tipo} />
      {cuenta && <input type="hidden" name="cuenta" value={cuenta} />}
      {hilo && <input type="hidden" name="hilo" value={hilo} />}
      {mensaje && <input type="hidden" name="mensaje" value={mensaje} />}
      {children}
      <button disabled={pendiente || desactivado}>{pendiente ? 'Procesando…' : boton}</button>
      {estado.mensaje && (
        <p className="aviso" role="status">
          {estado.mensaje}
        </p>
      )}
    </form>
  )
}
