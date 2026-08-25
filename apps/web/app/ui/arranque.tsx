import Link from 'next/link'
import type { PuestaEnMarcha } from '../../lib/puesta-en-marcha'
import { Icon } from './icons'

/**
 * La lista de puesta en marcha.
 *
 * Se enseña completa mientras falte algo y desaparece sola cuando está todo.
 * No hay forma de descartarla: si vuelve a faltar un paso —porque se apagó un
 * agente o se borraron las fuentes— reaparece. Una lista que se puede ocultar
 * con algo pendiente deja de avisar justo cuando hace falta.
 */
export function Arranque({ estado }: { estado: PuestaEnMarcha }) {
  if (estado.listo) return null

  return (
    <div className="arranque">
      <div className="between" style={{ marginBottom: 4 }}>
        <b>Puesta en marcha</b>
        <span className="muted mono" style={{ fontSize: 12 }}>
          {estado.hechos} de {estado.total}
        </span>
      </div>
      <div className="barra" style={{ marginBottom: 16 }}>
        <span style={{ width: `${(estado.hechos / estado.total) * 100}%` }} />
      </div>

      {estado.pasos.map((p) => {
        const esSiguiente = p.clave === estado.siguiente?.clave
        return (
          <div
            key={p.clave}
            className={`paso ${p.hecho ? 'hecho' : ''} ${esSiguiente ? 'ahora' : ''}`}
          >
            <span className="marca">
              {p.hecho ? <Icon name="aprobar" size={13} /> : <Icon name={p.icono} size={14} />}
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <b>{p.titulo}</b>
              {esSiguiente && <p>{p.porQue}</p>}
            </div>
            {esSiguiente && (
              <Link href={p.href} className="ghost principal" style={{ flex: 'none' }}>
                {p.cta}
              </Link>
            )}
          </div>
        )
      })}
    </div>
  )
}
