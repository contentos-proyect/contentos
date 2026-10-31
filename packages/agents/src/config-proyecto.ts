import { ZONA_HORARIA_POR_DEFECTO, zonaHorariaValida } from '@contentos/core'
import type { StepHandler } from '@contentos/engine'

/**
 * La zona horaria del proyecto, leída donde la puede leer un paso del motor.
 *
 * `apps/web/lib/config.ts` es el dueño de la ficha del proyecto (`ProjectConfig`,
 * con su `normalizarConfig` y su historial de revisiones), pero este paquete no
 * puede importar de `apps/web` —los paquetes no dependen de la web, es al
 * revés—. Así que aquí se lee la MISMA columna a mano
 * (`project_config.config->'identity'->>'zonaHoraria'`) con la MISMA
 * validación (`Intl.DateTimeFormat`, en `zonaHorariaValida`) y el MISMO
 * defecto. Los dos sitios tienen que coincidir exactamente: si no, un proyecto
 * sin configurar vería una hora en la pantalla de Ajustes y otra distinta en el
 * envío real, que es justo el error que esto viene a cerrar (RETOMAR §14, E1).
 */
/** ¿El proyecto es un canal para niños? Solo el `true` estricto de la ficha cuenta. */
export async function paraNinosDelProyecto(ctx: Pick<Parameters<StepHandler>[0], 'db'>) {
  const fila = await ctx.db.run((sql) =>
    sql.maybeOne<{ ninos: boolean | null }>(
      `select (config->'video'->'paraNinos') = 'true'::jsonb as ninos from project_config limit 1`,
    ),
  )
  return fila?.ninos === true
}

export async function zonaHorariaDelProyecto(ctx: Parameters<StepHandler>[0]): Promise<string> {
  const fila = await ctx.db.run((sql) =>
    sql.maybeOne<{ zona: string | null }>(
      `select config->'identity'->>'zonaHoraria' as zona from project_config limit 1`,
    ),
  )
  const zona = fila?.zona ?? ''
  return zonaHorariaValida(zona) ? zona : ZONA_HORARIA_POR_DEFECTO
}
