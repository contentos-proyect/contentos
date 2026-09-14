import type { Sql } from '@contentos/db'

/**
 * Lo que hay que recoger cuando una ejecución de publicación se cancela.
 *
 * El envío se escribe ANTES de pedir permiso —esa es la idea de `publish.plan`:
 * dejarlo todo listo y parar en la puerta—. Así que cuando el permiso se
 * deniega, en la base queda una fila de `publications` en `planned` que nadie
 * toca. Y ahí estaba el agujero de verdad:
 *
 * `publish.send` coge **todo** lo pendiente del proyecto, no lo de su propia
 * ejecución. La pieza rechazada era la más antigua de la lista, así que la
 * siguiente vez que Alberto aprobara CUALQUIER envío, lo primero que saldría
 * sería justo lo que había dicho que no. El rechazo no solo no cerraba nada:
 * lo aplazaba hasta el próximo sí.
 *
 * De ahí las dos mitades de este fichero: cancelar los envíos de la ejecución
 * que se canceló, y —en `publish.send`— no mirar siquiera los envíos de una
 * ejecución cancelada. La primera arregla lo que se ve; la segunda es la que
 * impide que salga, y sigue de pie aunque la primera no llegue a correr.
 */

/** El motivo que se guarda en la fila cuando se cancela sin que nada fallara. */
const MOTIVO_POR_DEFECTO = 'la ejecución que lo planificó se canceló'

/**
 * Cancela los envíos escritos por una ejecución, y descarta su hueco del plan.
 *
 * Solo `planned` y `approved`: lo que está en `publishing` puede haber llegado
 * ya a la plataforma y eso no se decide aquí —lo decide `publish.reconcile`
 * preguntando—, y lo `published` no vuelve atrás por mucho que se cancele el
 * run que lo mandó.
 *
 * El motivo va a `last_error` porque es la única columna donde la fila se
 * explica sola. No falló nada, pero quien mire por qué ese envío no salió tiene
 * que encontrar la respuesta en la propia fila y no en el historial de otra tabla.
 */
export async function cancelarEnviosDeEjecucion(
  sql: Sql,
  runId: string,
  motivo: string = MOTIVO_POR_DEFECTO,
): Promise<number> {
  const cancelados = await sql.query<{ id: string }>(
    `update publications
        set state = 'cancelled', last_error = $2
      where run_id = $1 and state in ('planned', 'approved')
    returning id`,
    [runId, JSON.stringify({ motivo })],
  )
  if (cancelados.length === 0) return 0

  // El hueco del plan también deja de mentir. Decía «en cola para salir» de una
  // pieza que ya no va a salir, y como `plan.advance` solo vuelve a mirar los
  // huecos en `planned`, se habría quedado diciéndolo el mes entero.
  await sql.query(
    `update content_plan_slots set status = 'skipped'
      where status = 'scheduled'
        and publication_id in (select id from publications where run_id = $1 and state = 'cancelled')`,
    [runId],
  )
  return cancelados.length
}

/**
 * Los envíos que quedaron colgando de una ejecución cancelada.
 *
 * La interfaz ya limpia lo suyo en el mismo gesto del rechazo, pero un run se
 * puede cancelar por otras tres vías que no pasan por ahí: la aprobación que
 * caduca, el paro global y una cancelación pedida a mano. Ninguna de las tres
 * sabe nada de publicaciones —son del motor, y el motor no conoce esta tabla—,
 * así que el repaso tiene que existir igual.
 *
 * Solo ejecuciones `cancelled`, nunca `failed`. Cancelado es una decisión;
 * fallado es un accidente, y un envío que se quedó escrito porque el paso reventó
 * a mitad sigue siendo un envío que se quería hacer.
 */
export async function cancelarEnviosHuerfanos(sql: Sql, limite = 50): Promise<number> {
  const huerfanos = await sql.query<{ run_id: string }>(
    `select distinct p.run_id
       from publications p
       join runs r on r.id = p.run_id
      where p.state in ('planned', 'approved') and r.status = 'cancelled'
      limit $1`,
    [limite],
  )

  let total = 0
  for (const fila of huerfanos) {
    total += await cancelarEnviosDeEjecucion(sql, fila.run_id)
  }
  return total
}
