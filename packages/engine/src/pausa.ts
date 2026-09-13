import { asProjectId, type ProjectId } from '@contentos/core'
import type { Db } from '@contentos/db'

/**
 * La parada global: un interruptor por proyecto.
 *
 * Un sistema que trabaja solo necesita una forma de decirle «para ahora mismo»
 * que no dependa de que alguien acierte a apagar el agente correcto. Eso es
 * esto: `projects.status = 'paused'` y dos sitios que lo respetan —la
 * reclamación de trabajos (`claim`) y el disparo de programaciones
 * (`runDueSchedules`)—. Ninguno de los dos cancela nada.
 *
 * Por qué parar NO es cancelar:
 *
 * - Los trabajos encolados se quedan en `ready`. Al reanudar, el sistema sigue
 *   donde estaba; no hay que volver a pedir nada.
 * - Lo que ya está en vuelo termina. Matar un paso a mitad deja escrituras a
 *   medias, y una parada que rompe cosas no se usa cuando hace falta.
 * - Las programaciones no se reprograman mientras está parado, así que al
 *   volver cada una dispara una vez. Ni se pierden vueltas ni saltan todas.
 *
 * El estado vive en `projects`, que `app_worker` solo puede LEER: cambiarlo es
 * operación de sistema. Es deliberado — el propio sistema no debería poder
 * quitarse el freno de mano.
 */

export interface CambioDePausa {
  /** `true` si este llamado cambió el estado; `false` si ya estaba así. */
  cambiado: boolean
  estado: 'active' | 'paused' | 'archived'
}

interface FilaProyecto {
  status: 'active' | 'paused' | 'archived'
}

async function estado(db: Db, projectId: ProjectId): Promise<FilaProyecto['status'] | null> {
  const fila = await db.withSystem((sql) =>
    sql.maybeOne<FilaProyecto>(`select status from projects where id = $1`, [projectId]),
  )
  return fila?.status ?? null
}

async function anotar(
  db: Db,
  projectId: ProjectId,
  kind: string,
  summary: string,
  actor: string,
  data: Record<string, unknown>,
): Promise<void> {
  await db.withProject(projectId, (sql) =>
    sql.query(
      `insert into events (project_id, kind, severity, actor, summary, data)
       values ($1, $2, 'warn', $3, $4, $5)`,
      [projectId, kind, actor, summary, JSON.stringify(data)],
    ),
  )
}

/**
 * Para el proyecto. Un proyecto archivado no se toca: no está trabajando.
 */
export async function pausarProyecto(
  db: Db,
  projectId: ProjectId,
  opts: { motivo?: string; actor?: string } = {},
): Promise<CambioDePausa> {
  const antes = await estado(db, projectId)
  if (antes !== 'active') return { cambiado: false, estado: antes ?? 'archived' }

  await db.withSystem((sql) =>
    sql.query(`update projects set status = 'paused' where id = $1 and status = 'active'`, [
      projectId,
    ]),
  )
  await anotar(
    db,
    projectId,
    'project.paused',
    opts.motivo ? `Proyecto en pausa: ${opts.motivo}` : 'Proyecto en pausa',
    opts.actor ?? 'user:alberto',
    { motivo: opts.motivo ?? null },
  )
  return { cambiado: true, estado: 'paused' }
}

/** Lo vuelve a poner en marcha. Lo encolado sigue donde estaba. */
export async function reanudarProyecto(
  db: Db,
  projectId: ProjectId,
  opts: { actor?: string } = {},
): Promise<CambioDePausa> {
  const antes = await estado(db, projectId)
  if (antes !== 'paused') return { cambiado: false, estado: antes ?? 'archived' }

  await db.withSystem((sql) =>
    sql.query(`update projects set status = 'active' where id = $1 and status = 'paused'`, [
      projectId,
    ]),
  )
  await anotar(
    db,
    projectId,
    'project.resumed',
    'Proyecto reanudado',
    opts.actor ?? 'user:alberto',
    {
      trabajosEnEspera: await enEspera(db, projectId),
    },
  )
  return { cambiado: true, estado: 'active' }
}

/** Cuántos trabajos esperan a que se reanude. Es lo que hace la pausa legible. */
export async function enEspera(db: Db, projectId: ProjectId): Promise<number> {
  const fila = await db.withProject(projectId, (sql) =>
    sql.one<{ n: string }>(`select count(*)::text as n from jobs where state = 'ready'`),
  )
  return Number(fila.n)
}

export async function estaEnPausa(db: Db, projectId: ProjectId): Promise<boolean> {
  return (await estado(db, projectId)) === 'paused'
}

/**
 * Para TODOS los proyectos activos. Es el «para todo» de verdad: lo que se pide
 * cuando algo va mal y no hay tiempo de averiguar qué proyecto lo está haciendo.
 */
export async function pausarTodo(
  db: Db,
  opts: { motivo?: string; actor?: string } = {},
): Promise<ProjectId[]> {
  const activos = await db.withSystem((sql) =>
    sql.query<{ id: string }>(`select id from projects where status = 'active'`),
  )
  const parados: ProjectId[] = []
  for (const fila of activos) {
    const projectId = asProjectId(fila.id)
    const r = await pausarProyecto(db, projectId, opts)
    if (r.cambiado) parados.push(projectId)
  }
  return parados
}
