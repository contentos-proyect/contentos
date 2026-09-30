'use client'

import { useActionState } from 'react'
import { enviarRespuestaAction, type EstadoRespuesta } from '../../../acciones-comentarios'

/**
 * El cuadro de respuesta de un comentario. Cliente para poder decir en el
 * sitio por qué no se envió (vacía, demasiado larga, ya contestado) sin
 * recargar la pantalla entera y perder lo escrito.
 */
export function Responder({
  projectId,
  slug,
  commentId,
  inicial,
  enVivo,
}: {
  projectId: string
  slug: string
  commentId: string
  inicial: string
  enVivo: boolean
}) {
  const [estado, accion, pendiente] = useActionState<EstadoRespuesta | null, FormData>(
    enviarRespuestaAction,
    null,
  )
  return (
    <form action={accion} className="stack" style={{ marginTop: 8 }}>
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="commentId" value={commentId} />
      <textarea
        name="texto"
        defaultValue={inicial}
        rows={3}
        maxLength={1000}
        placeholder="Escribe la respuesta…"
        style={{
          font: 'inherit',
          fontSize: 13.5,
          padding: '8px 10px',
          borderRadius: 7,
          border: '1px solid var(--border)',
          background: 'var(--surface)',
          color: 'var(--text)',
          width: '100%',
          resize: 'vertical',
        }}
      />
      <div className="between" style={{ gap: 8 }}>
        <span className="muted" style={{ fontSize: 12.5 }}>
          {enVivo
            ? 'Sale en nombre de la marca en cuanto la envíes.'
            : 'Modo ensayo: se registra, pero no sale de verdad.'}
        </span>
        <span className="spacer" />
        <button type="submit" className="principal" disabled={pendiente}>
          {pendiente ? 'Enviando…' : 'Enviar'}
        </button>
      </div>
      {estado?.error && (
        <p className="aviso err" role="alert">
          {estado.error}
        </p>
      )}
      {estado?.ok && <p className="aviso ok">{estado.ok}</p>}
    </form>
  )
}
