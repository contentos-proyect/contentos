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
    <div className="cabecera">
      <div>
        {migas && <div className="migas">{migas}</div>}
        <h1>{titulo}</h1>
        {lede && <p className="lede">{lede}</p>}
      </div>
      {acciones && <div className="acciones">{acciones}</div>}
    </div>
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
  return <p className="empty">{children}</p>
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
 * Tiempo relativo en castellano.
 *
 * Se calcula en el servidor, así que no parpadea al hidratar. La contrapartida
 * es que «hace 2 min» se congela hasta la siguiente carga, y en una pantalla
 * que se refresca sola eso no se nota.
 */
export function hace(fecha: string | Date | null | undefined): string {
  if (!fecha) return '—'
  const t = typeof fecha === 'string' ? new Date(fecha) : fecha
  const seg = Math.round((Date.now() - t.getTime()) / 1000)
  if (!Number.isFinite(seg)) return '—'
  if (seg < 45) return 'ahora mismo'
  if (seg < 90) return 'hace 1 min'
  const min = Math.round(seg / 60)
  if (min < 60) return `hace ${min} min`
  const h = Math.round(min / 60)
  if (h < 24) return `hace ${h} h`
  const d = Math.round(h / 24)
  if (d === 1) return 'ayer'
  if (d < 30) return `hace ${d} días`
  return t.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })
}

export function euros(cents: number): string {
  return (cents / 100).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' })
}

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
