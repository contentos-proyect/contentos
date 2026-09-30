/**
 * Los ritmos de las programaciones, contados contra el reloj de producción.
 *
 * `app.reloj_latir` despierta al servidor como mucho 48 veces al día, y cada
 * programación con su propio ritmo gasta sus propias llamadas. Con estos
 * suelos, lo programado se queda en unas 34 al día —investigación 8, avisos
 * 12, comentarios 6, mantenimiento 4, plan 2, aprendizaje 1, competencia 1— y
 * queda sitio para lo que despiertan las ejecuciones sueltas. Por debajo, un
 * solo ajuste agota el día: los 900 s de investigación que trae la configuración por
 * defecto son 96 llamadas, el doble del tope, y a media tarde ya no se movería
 * nada, ni siquiera los avisos que dirían que no se mueve nada.
 */

export const RITMO_MINIMO_INVESTIGACION_S = 3 * 3600
export const RITMO_AVISOS_S = 2 * 3600
/** La bandeja de comentarios: cada cuatro horas basta para contestar en el día. */
export const RITMO_COMENTARIOS_S = 4 * 3600

/** El ritmo real de la investigación: el pedido, pero nunca por debajo del suelo. */
export function ritmoDeInvestigacion(pedidoS: number | null | undefined): number {
  return Math.max(RITMO_MINIMO_INVESTIGACION_S, Number(pedidoS) || 0)
}
