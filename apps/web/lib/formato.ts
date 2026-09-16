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
  // Una fecha futura daba segundos negativos y caía en «ahora mismo»: un token
  // con sesenta días por delante se leía como recién caducado, y lo mismo una
  // aprobación que aún tenía horas. Se dice «dentro de», que es lo que es.
  if (seg < -45) return `dentro de ${cuanto(-seg)}`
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

/** Una duración en segundos, en castellano y sin decidir si fue antes o después. */
function cuanto(seg: number): string {
  if (seg < 90) return '1 min'
  const min = Math.round(seg / 60)
  if (min < 60) return `${min} min`
  const h = Math.round(min / 60)
  if (h < 24) return `${h} h`
  const d = Math.round(h / 24)
  if (d === 1) return '1 día'
  if (d < 60) return `${d} días`
  return `${Math.round(d / 30)} meses`
}

export function euros(cents: number): string {
  return (cents / 100).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' })
}

/**
 * La hora de un hueco del plan es una PREVISIÓN, no una programación.
 *
 * `content_plan_slots.hour` existe desde que existe el plan, y la migración
 * `0015` la describe como «hora del día en la zona del proyecto». Esa conversión
 * no existe en ninguna parte: no hay columna con la zona horaria del proyecto, y
 * nadie rellena el `scheduledFor` del envío, que es lo único que una plataforma
 * podría honrar (YouTube lo hace; ver `packages/publish/src/youtube.ts`). La
 * pieza sale cuando se aprueba, no a la hora del hueco.
 *
 * Así que la hora se dice con la palabra que la convierte en lo que es. Un
 * «09:00» a secas promete una salida a las nueve, y eso deja a alguien esperando
 * sentado a que ocurra algo que nadie ha programado. El plan sigue diciendo a
 * qué hora conviene publicar —esa es su recomendación, y vale— pero quien la
 * ejecuta es la aprobación.
 */
export function horaDelHueco(hour: number | null): string {
  return hour === null ? 'sin hora' : `prevista ${String(hour).padStart(2, '0')}:00`
}

/** Se dice una vez por pantalla o respuesta, y solo si hay alguna hora que aclarar. */
export const AVISO_HORA = 'La hora es la que aconseja el plan: la pieza sale cuando la apruebas.'
