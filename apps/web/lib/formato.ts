/**
 * Texto con formato humano.
 *
 * Vivían en `app/ui/piezas.tsx` y se movieron aquí cuando GINO necesitó
 * escribirlos: sus respuestas se guardan ya redactadas, y `lib` no puede
 * depender de la capa de interfaz. `piezas` los reexporta, así que ninguna
 * pantalla cambió de import.
 */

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
