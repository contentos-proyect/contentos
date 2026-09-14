import type { StepHandler } from '@contentos/engine'

/**
 * El camino de un hueco, hasta el final.
 *
 * La migración `0015` lo dejó escrito en un comentario:
 *
 * ```
 * planned → ideated → scripted → scheduled → published
 * ```
 *
 * y el sistema solo recorría los tres primeros tramos. `plan.bind` movía el
 * hueco a `scheduled` o `published` **si ya existía la publicación**, y nunca
 * existía: `bind` corre dentro del ciclo del plan y la publicación nace después,
 * en el ciclo de publicación. Los dos últimos estados eran código muerto. El
 * calendario decía «guion escrito» para una pieza que estaba esperando el visto
 * bueno, y seguía diciéndolo cuando ya estaba publicada —para siempre, porque
 * `plan.advance` solo vuelve a mirar los huecos en `planned`.
 *
 * Por eso quien mueve el hueco es quien mueve la publicación, y estas dos
 * funciones viven aquí y no en `publish/handlers.ts`: lo que un estado del plan
 * significa es asunto del plan. El publicador solo avisa de lo que hizo.
 */

type Ctx = Parameters<StepHandler>[0]

/**
 * El hueco cuya pieza ya tiene envío escrito.
 *
 * Se elige la publicación de la red que el plan había decidido para ese hueco;
 * si no la hay —el hueco dice Instagram y lo conectado es otra cosa— vale la
 * primera, que es la única que existe. Preferir en vez de exigir importa: un
 * hueco atado a la publicación equivocada enseñaría en el calendario un envío
 * que no es el suyo.
 *
 * Solo se tocan los huecos en `scripted`. Uno que ya esté `published` no vuelve
 * atrás porque alguien relance el planificador, y uno en `failed` no resucita.
 */
export async function marcarHuecoProgramado(ctx: Ctx, scriptId: string): Promise<string | null> {
  const elegida = await ctx.db.run((sql) =>
    sql.maybeOne<{ id: string; slot_id: string }>(
      `select p.id, s.id as slot_id
         from content_plan_slots s
         join publications p on p.script_id = s.script_id
        where s.script_id = $1 and s.status = 'scripted'
        order by (p.platform = s.platform) desc, p.created_at
        limit 1`,
      [scriptId],
    ),
  )
  if (!elegida) return null

  await ctx.db.run((sql) =>
    sql.query(
      `update content_plan_slots
          set status = 'scheduled', publication_id = $2
        where id = $1 and status = 'scripted'`,
      [elegida.slot_id, elegida.id],
    ),
  )
  return elegida.slot_id
}

/**
 * El hueco cuya pieza ya salió.
 *
 * Por publicación y no por guion: cuando llegue el día en que una pieza vaya a
 * dos sitios, el hueco que se cierra es el de la que de verdad se publicó.
 */
export async function marcarHuecoPublicado(ctx: Ctx, publicationId: string): Promise<void> {
  await ctx.db.run((sql) =>
    sql.query(
      `update content_plan_slots set status = 'published'
        where publication_id = $1 and status <> 'published'`,
      [publicationId],
    ),
  )
}
