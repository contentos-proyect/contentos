/**
 * La zona horaria DEL PROYECTO, para lo único que la necesita de verdad:
 * convertir «el martes a las nueve» de un hueco del plan en un instante real.
 *
 * Es la mitad que le faltaba a `content_plan_slots.hour` (migración `0015`,
 * documentada como «hora del día en la zona del proyecto, no en UTC»): sin
 * columna de zona y sin esta conversión, esa hora se guardaba, se enseñaba en
 * pantalla y no la ejecutaba nadie —RETOMAR.md §14, error E1—. El envío salía
 * en cuanto alguien lo aprobaba, nunca a la hora que decía el calendario.
 *
 * Esto es DELIBERADAMENTE lo contrario de `dia.ts`: `diaDeCuota` no mira
 * ninguna zona porque la cuota es del proveedor y el proveedor no vive en
 * ningún sitio. El «hoy» del plan sí vive en un sitio —el negocio de
 * Alberto—, y por eso aquí la zona SÍ importa: publicar la pieza del lunes en
 * lugar de la del domingo, o a las nueve de la noche en vez de las nueve de la
 * mañana, es exactamente el error que esto existe para no volver a cometer.
 *
 * Solo `Intl`, sin dependencias nuevas: `Intl.DateTimeFormat` con `timeZone`
 * conoce el desfase de cualquier zona IANA en cualquier instante, DST
 * incluido, porque lo trae el propio motor de JavaScript (la base de datos
 * `tzdata` del sistema). No hace falta traer una librería para lo que el
 * lenguaje ya sabe hacer.
 */

/** El proyecto que todavía no ha elegido zona. América/Caracas no tiene horario de verano: es la opción menos sorprendente para quien no ha tocado el ajuste. */
export const ZONA_HORARIA_POR_DEFECTO = 'America/Caracas'

/**
 * ¿Es una zona IANA de verdad? `Intl.DateTimeFormat` lanza `RangeError` con
 * cualquier cosa que no reconozca, así que preguntárselo a él es más fiable
 * que mantener una lista propia que se quedaría corta o se desactualizaría.
 */
export function zonaHorariaValida(zona: string): boolean {
  if (!zona) return false
  try {
    // eslint-disable-next-line no-new -- solo se usa por el efecto de validar
    new Intl.DateTimeFormat('en-US', { timeZone: zona })
    return true
  } catch {
    return false
  }
}

/**
 * Los componentes de un instante, tal y como se leerían en un reloj de pared
 * puesto en esa zona. `hourCycle: 'h23'` evita el `24` que `Intl` devuelve
 * para la medianoche con el ciclo de 12 horas mal detectado en algunos
 * entornos, que `Date.UTC` interpretaría como la una del día siguiente.
 */
function partesEnZona(
  instante: Date,
  zona: string,
): { anio: number; mes: number; dia: number; hora: number; minuto: number; segundo: number } {
  const formateador = new Intl.DateTimeFormat('en-US', {
    timeZone: zona,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
  const partes: Record<string, string> = {}
  for (const { type, value } of formateador.formatToParts(instante)) {
    if (type !== 'literal') partes[type] = value
  }
  return {
    anio: Number(partes['year']),
    mes: Number(partes['month']),
    dia: Number(partes['day']),
    hora: Number(partes['hour']) % 24, // el '24:00' de medianoche se lee como 0
    minuto: Number(partes['minute']),
    segundo: Number(partes['second']),
  }
}

const ES_FECHA_LOCAL = /^(\d{4})-(\d{2})-(\d{2})$/

/**
 * La fecha local de HOY en una zona, como `YYYY-MM-DD`.
 *
 * Reemplaza a `current_date` en el «hoy» del plan (RETOMAR §14, E1b): en
 * Supabase la sesión de Postgres habla en UTC, así que preguntarle a la base
 * qué día es cambiaba de fecha a medianoche UTC —19:00 en Caracas, por
 * ejemplo—, no a medianoche del proyecto. Esta función pregunta por la zona
 * del proyecto, no por la de quien ejecuta el proceso ni la de la base.
 */
export function fechaLocalDeHoy(zona: string, ahora: Date = new Date()): string {
  const { anio, mes, dia } = partesEnZona(ahora, zona)
  return `${String(anio).padStart(4, '0')}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`
}

/**
 * El instante UTC exacto de una fecha local y una hora en punto, en una zona
 * IANA. Es la conversión que le faltaba a `content_plan_slots.hour`.
 *
 * El algoritmo son dos vueltas de aproximación, el mismo truco que usan las
 * librerías de zonas horarias (`date-fns-tz`, Luxon):
 *
 * 1. Se trata la fecha+hora deseada como si ya fuera UTC (una primera
 *    aproximación, típicamente errada por el desfase de la zona).
 * 2. Se pregunta qué hora marcaría un reloj de esa zona en ese instante, y la
 *    diferencia con lo que se pedía ES el desfase real. Se resta ese desfase
 *    a la aproximación.
 * 3. Se repite una vez más: cerca de un cambio de horario (DST) el desfase de
 *    la primera vuelta puede ser el de ANTES del cambio, y una segunda vuelta
 *    lo corrige. Con esto basta —el desfase de una zona nunca cambia dos
 *    veces en un mismo día—, y así se sostiene sin tabla de transiciones
 *    propia: `Intl` ya sabe cuándo cambia cada zona.
 *
 * `hora` son horas en punto (0-23), que es todo lo que guarda el plan; los
 * minutos y segundos del resultado son siempre cero.
 */
export function instanteUtc(fechaLocal: string, hora: number, zona: string): Date {
  const coincidencia = ES_FECHA_LOCAL.exec(fechaLocal)
  if (!coincidencia) {
    throw new Error(`fecha local inválida, se esperaba YYYY-MM-DD: «${fechaLocal}»`)
  }
  if (!Number.isInteger(hora) || hora < 0 || hora > 23) {
    throw new Error(`hora inválida, se esperaba 0-23: ${hora}`)
  }
  const [, anioTxt, mesTxt, diaTxt] = coincidencia
  const anio = Number(anioTxt)
  const mes = Number(mesTxt)
  const dia = Number(diaTxt)

  const objetivoMs = Date.UTC(anio, mes - 1, dia, hora, 0, 0)
  let candidatoMs = objetivoMs
  for (let vuelta = 0; vuelta < 2; vuelta++) {
    const leido = partesEnZona(new Date(candidatoMs), zona)
    const leidoComoUtcMs = Date.UTC(
      leido.anio,
      leido.mes - 1,
      leido.dia,
      leido.hora,
      leido.minuto,
      leido.segundo,
    )
    const desfaseMs = leidoComoUtcMs - candidatoMs
    candidatoMs = objetivoMs - desfaseMs
  }
  return new Date(candidatoMs)
}
