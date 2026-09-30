'use client'

import { useActionState } from 'react'
import {
  conectarTelegramAction,
  probarTelegramAction,
  type EstadoConexionTelegram,
  type EstadoPruebaTelegram,
} from '../acciones-telegram'

/**
 * Cliente por lo mismo que el formulario de entrada: el enlace de
 * vinculación es de un solo uso y caduca, así que se enseña en pantalla al
 * pedirlo y no viaja en la URL ni se guarda en ningún sitio visible.
 */
export function ConectarTelegram({ vinculado }: { vinculado: boolean }) {
  const [estado, accion, pendiente] = useActionState<EstadoConexionTelegram | null, FormData>(
    conectarTelegramAction,
    null,
  )

  return (
    <div className="stack">
      <form action={accion}>
        <button type="submit" className="principal" disabled={pendiente}>
          {pendiente
            ? 'Preparando el enlace…'
            : vinculado
              ? 'Vincular otro chat'
              : 'Conectar Telegram'}
        </button>
      </form>

      {estado?.error && (
        <p className="aviso err" role="alert">
          {estado.error}
        </p>
      )}

      {estado?.enlace && (
        <div className="aviso ok">
          <b>Abre este enlace en el móvil y pulsa «Iniciar».</b>
          <p>
            Vale durante 15 minutos y una sola vez.{' '}
            <a href={estado.enlace} target="_blank" rel="noreferrer">
              Abrir @{estado.bot} en Telegram
            </a>
          </p>
        </div>
      )}
    </div>
  )
}

export function ProbarTelegram() {
  const [estado, accion, pendiente] = useActionState<EstadoPruebaTelegram | null, FormData>(
    probarTelegramAction,
    null,
  )
  return (
    <form action={accion} className="stack">
      <button type="submit" className="ghost" disabled={pendiente}>
        {pendiente ? 'Enviando…' : 'Enviar un mensaje de prueba'}
      </button>
      {estado?.ok && <p className="aviso ok">{estado.ok}</p>}
      {estado?.error && (
        <p className="aviso err" role="alert">
          {estado.error}
        </p>
      )}
    </form>
  )
}
