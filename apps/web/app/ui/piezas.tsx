import Link from 'next/link'
import type { ReactNode } from 'react'
import type { Modulo } from '../../lib/modules'
import { Icon } from './icons'

/**
 * Las piezas que se repiten en todas las pantallas.
 *
 * Sobre todo `Bloqueado`: es la pieza que hace cumplible la regla de no
 * enseñar botones falsos. Cuando algo no se puede hacer todavía, esta pantalla
 * dice QUÉ falta y QUIÉN tiene que hacerlo, en vez de un botón que no responde
 * o —peor— uno que finge.
 */

export function Cabecera({
  titulo,
  migas,
  lede,
  acciones,
}: {
  titulo: string
  migas?: ReactNode
  lede?: ReactNode
  acciones?: ReactNode
}) {
  return (
    <header className="cabecera">
      <div>
        {migas && (
          <div className="migas">
            <Icon name="proyecto" size={14} />
            {migas}
          </div>
        )}
        <h1>{titulo}</h1>
        {lede && <p className="lede">{lede}</p>}
      </div>
      {acciones && <div className="acciones">{acciones}</div>}
    </header>
  )
}

/** Lo que aparece cuando una sección todavía no puede hacer su trabajo. */
export function Bloqueado({
  modulo,
  pasos,
  accion,
}: {
  modulo: Modulo
  /** Qué tiene que pasar para desbloquearlo, en orden. */
  pasos?: string[]
  accion?: ReactNode
}) {
  return (
    <div className="bloqueado">
      <div className="icono">
        <Icon name={modulo.icono} size={30} />
      </div>
      <h2>{modulo.nombre}</h2>
      <p>{modulo.pendiente ?? modulo.descripcion}</p>
      {pasos && pasos.length > 0 && (
        <ol className="pasos-falta">
          {pasos.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ol>
      )}
      {accion && <div style={{ marginTop: 20 }}>{accion}</div>}
    </div>
  )
}

export function Vacio({ children }: { children: ReactNode }) {
  return (
    <div className="empty">
      <Icon name="biblioteca" size={24} />
      <p>{children}</p>
    </div>
  )
}

export function Kpi({
  n,
  et,
  alerta,
  sub,
}: {
  n: ReactNode
  et: string
  alerta?: boolean
  sub?: ReactNode
}) {
  return (
    <div className={`kpi ${alerta ? 'alerta' : ''}`}>
      <div className="n">{n}</div>
      <div className="et">{et}</div>
      {sub}
    </div>
  )
}

/**
 * `hace` y `euros` viven en `lib/formato` desde que GINO redacta sus propias
 * respuestas: él también los necesita y `lib` no puede importar la interfaz. Se
 * reexportan aquí para que las pantallas sigan cogiéndolos de donde siempre.
 */
export { euros, hace } from '../../lib/formato'

/** Cada cuánto, dicho como lo diría una persona. */
export function cadaCuanto(segundos: number): string {
  if (segundos <= 0) return 'desactivada'
  if (segundos < 3600) return `cada ${Math.round(segundos / 60)} min`
  if (segundos < 86400) {
    const h = Math.round(segundos / 3600)
    return h === 1 ? 'cada hora' : `cada ${h} horas`
  }
  const d = Math.round(segundos / 86400)
  return d === 1 ? 'una vez al día' : `cada ${d} días`
}

export function Enlace({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="ghost" style={{ display: 'inline-flex', alignItems: 'center' }}>
      {children}
    </Link>
  )
}
