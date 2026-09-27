import { asJobId, asProjectId, type JobId, type JsonObject, type ProjectId } from '@contentos/core'
import type { ContentOsError } from '@contentos/core'
import type { Db, Sql } from '@contentos/db'
import { nextAttemptAt } from './backoff'

export interface EnqueueOptions {
  projectId: ProjectId
  queue?: string
  priority?: number
  payload: JsonObject
  runAfter?: Date
  maxAttempts?: number
  /** Si ya existe un trabajo con esta clave en el proyecto, no se encola otro. */
  idempotencyKey?: string
}

/**
 * Encolar ocurre en la MISMA transacción que el cambio de estado que lo motiva.
 * Es la razón de tener la cola en Postgres y no en un servicio aparte: sin dos
 * sistemas no hay estado dividido, y no existe el "el job se encoló pero la
 * fila no se escribió" (ADR-0004).
 */
export async function enqueue(sql: Sql, opts: EnqueueOptions): Promise<JobId | null> {
  const row = await sql.maybeOne<{ id: string }>(
    `insert into jobs (project_id, queue, priority, payload, run_after, max_attempts, idempotency_key)
     values ($1, $2, $3, $4, coalesce($5, now()), $6, $7)
     on conflict do nothing
     returning id`,
    [
      opts.projectId,
      opts.queue ?? 'inline',
      opts.priority ?? 5,
      JSON.stringify(opts.payload),
      opts.runAfter ?? null,
      opts.maxAttempts ?? 3,
      opts.idempotencyKey ?? null,
    ],
  )
  return row ? asJobId(row.id) : null
}

export interface LeasedJob {
  id: JobId
  projectId: ProjectId
  queue: string
  priority: number
  payload: JsonObject
  attempts: number
  maxAttempts: number
}

export interface ClaimOptions {
  queue?: string
  batch?: number
  leaseSeconds?: number
  worker: string
  /**
   * Trabajos simultáneos como máximo por proyecto. Es lo que impide que un
   * proyecto que renderiza cinco vídeos deje sin CPU a los demás.
   */
  concurrencyPerProject?: number
}

interface JobRow {
  id: string
  project_id: string
  queue: string
  priority: number
  payload: JsonObject
  attempts: number
  max_attempts: number
}

/**
 * Reclama trabajos. Es una operación de SISTEMA porque cruza proyectos: la cola
 * es infraestructura. Cada trabajo se EJECUTA después dentro del scope de su
 * propio proyecto, que es donde vive el aislamiento.
 */
export async function claim(db: Db, opts: ClaimOptions): Promise<LeasedJob[]> {
  const queue = opts.queue ?? 'inline'
  const batch = opts.batch ?? 10
  const lease = opts.leaseSeconds ?? 120
  const limit = opts.concurrencyPerProject ?? 2

  const rows = await db.withSystem((sql) =>
    sql.query<JobRow>(
      // El cupo se calcula por proyecto contando lo que YA está en vuelo Y lo
      // que este mismo lote le asignaría. Sin la ventana, una sola reclamación
      // de 10 se llevaba los 10 trabajos del proyecto más ruidoso y la equidad
      // solo existía entre lotes — que es como no existir.
      `with en_vuelo as (
         select project_id, count(*) as n
           from jobs
          where state = 'running' and lease_until > now()
          group by project_id
       ),
       ordenados as (
         select j.id, j.project_id,
                row_number() over (
                  partition by j.project_id
                  order by j.priority asc, j.run_after asc, j.id asc
                ) as rn
           from jobs j
          where j.state = 'ready' and j.queue = $1 and j.run_after <= now()
            -- LA PARADA GLOBAL, y vive aquí por una razón: un proyecto en pausa
            -- deja de consumir trabajos sin que nada se cancele ni se pierda.
            -- Sus trabajos siguen en 'ready' y al reanudar continúan donde
            -- estaban. Pararlo cancelando dejaría pasos a medias, que es peor
            -- que no haber parado.
            and exists (
              select 1 from projects p
               where p.id = j.project_id and p.status = 'active'
            )
       ),
       con_cupo as (
         select o.id
           from ordenados o
           left join en_vuelo v on v.project_id = o.project_id
          where o.rn <= ($4 - coalesce(v.n, 0))
       ),
       elegibles as (
         -- FOR UPDATE no se puede combinar con funciones de ventana, así que
         -- el bloqueo va en un nivel aparte sobre los ids ya filtrados.
         select j.id
           from jobs j
          where j.id in (select id from con_cupo)
          order by j.priority asc, j.run_after asc, j.id asc
          limit $2
            for update skip locked
       )
       update jobs j
          set state = 'running',
              attempts = j.attempts + 1,
              lease_until = now() + make_interval(secs => $3::int),
              locked_by = $5
         from elegibles e
        where j.id = e.id
       returning j.id, j.project_id, j.queue, j.priority, j.payload, j.attempts, j.max_attempts`,
      [queue, batch, lease, limit, opts.worker],
    ),
  )

  return rows.map((r) => ({
    id: asJobId(r.id),
    projectId: asProjectId(r.project_id),
    queue: r.queue,
    priority: r.priority,
    payload: r.payload,
    attempts: r.attempts,
    maxAttempts: r.max_attempts,
  }))
}

export async function ack(db: Db, job: LeasedJob): Promise<void> {
  await db.withProject(job.projectId, (sql) =>
    sql.query(
      `update jobs set state = 'done', finished_at = now(), lease_until = null, locked_by = null
        where id = $1`,
      [job.id],
    ),
  )
}

/** Renueva el lease de un trabajo largo. Sin esto, el reaper lo daría por muerto. */
export async function extendLease(db: Db, job: LeasedJob, seconds: number): Promise<void> {
  await db.withProject(job.projectId, (sql) =>
    sql.query(
      `update jobs set lease_until = now() + make_interval(secs => $2::int)
        where id = $1 and state = 'running'`,
      [job.id, seconds],
    ),
  )
}

export interface FailOutcome {
  /** 'retry' vuelve a la cola; 'dead' agotó intentos y va a la DLQ. */
  disposition: 'retry' | 'dead'
  nextAttemptAt: Date | null
}

/**
 * Un fallo terminal no espera a agotar reintentos: no tiene sentido reintentar
 * un 400 tres veces. Solo lo reintentable y lo limitado por cuota vuelven.
 */
export async function fail(
  db: Db,
  job: LeasedJob,
  err: ContentOsError,
  now = new Date(),
): Promise<FailOutcome> {
  const agotado = job.attempts >= job.maxAttempts
  const reintentable = err.isRetryable && !agotado

  if (!reintentable) {
    await db.withProject(job.projectId, async (sql) => {
      await sql.query(
        `update jobs set state = 'dead', finished_at = now(), lease_until = null,
                         locked_by = null, last_error = $2
          where id = $1`,
        [job.id, JSON.stringify(err.toShape())],
      )
      await sql.query(
        `insert into dead_letters (project_id, job_id, queue, payload, error, attempts)
         values ($1, $2, $3, $4, $5, $6)`,
        [
          job.projectId,
          job.id,
          job.queue,
          JSON.stringify(job.payload),
          JSON.stringify(err.toShape()),
          job.attempts,
        ],
      )
    })
    return { disposition: 'dead', nextAttemptAt: null }
  }

  const at = nextAttemptAt(now, job.attempts, err.retryAfterMs)
  await db.withProject(job.projectId, (sql) =>
    sql.query(
      `update jobs set state = 'ready', run_after = $2, lease_until = null,
                       locked_by = null, last_error = $3
        where id = $1`,
      [job.id, at, JSON.stringify(err.toShape())],
    ),
  )
  return { disposition: 'retry', nextAttemptAt: at }
}

/**
 * Devuelve a la cola los trabajos cuyo lease venció: el worker murió a mitad.
 * Es lo que hace que un despliegue en caliente no pierda trabajo.
 */
export async function reapExpiredJobs(db: Db): Promise<number> {
  const rows = await db.withSystem((sql) =>
    sql.query<{ id: string }>(
      `update jobs
          set state = 'ready', lease_until = null, locked_by = null
        where state = 'running' and lease_until < now()
       returning id`,
    ),
  )
  return rows.length
}

/**
 * Deja el trabajo listo para su instante exacto, sin gastar un intento y sin
 * tocar el paso como si hubiera terminado.
 *
 * Hasta ahora un paso que no tenía nada que hacer solo podía `ack()` —contar
 * como acabado, y entonces nada vuelve a mirarlo cuando de verdad llegue el
 * momento— o `fail()` —contar como intento fallido, que para un paso con
 * `retries: 0` (como `publish.send`, a propósito: reintentar sin querer una
 * acción irreversible es la forma más rápida de publicar dos veces) lo manda
 * derecho a la cola de fallidos por no haber hecho nada malo—.
 *
 * Por eso esto NO pasa por `fail()`: no cuenta contra `max_attempts` ni deja
 * fila en `dead_letters`. Solo mueve `run_after` al futuro y devuelve el
 * trabajo a `ready` — la MISMA columna que ya vigila `app.reloj_hay_trabajo()`
 * (`jobs where state = 'ready' and run_after <= now()`), así que el reloj de
 * producción despierta a la web exactamente cuando toca, sin bucles de espera
 * activa y sin que haya que enseñarle nada nuevo (packages/db/migrations/0014).
 */
export async function deferJob(db: Db, job: LeasedJob, runAfter: Date): Promise<void> {
  await db.withProject(job.projectId, (sql) =>
    sql.query(
      `update jobs
          set state = 'ready', run_after = $2, lease_until = null, locked_by = null,
              -- Se descuenta el intento que claim() sumó al reclamarlo: aplazar
              -- no es intentar y fallar, es darse cuenta de que todavía no tocaba.
              attempts = greatest(attempts - 1, 0)
        where id = $1`,
      [job.id, runAfter],
    ),
  )
}

export interface QueueStats {
  ready: number
  running: number
  dead: number
}

export async function queueStats(db: Db, queue = 'inline'): Promise<QueueStats> {
  const row = await db.withSystem((sql) =>
    sql.one<{ ready: string; running: string; dead: string }>(
      `select count(*) filter (where state = 'ready')::text   as ready,
              count(*) filter (where state = 'running')::text as running,
              count(*) filter (where state = 'dead')::text    as dead
         from jobs where queue = $1`,
      [queue],
    ),
  )
  return { ready: Number(row.ready), running: Number(row.running), dead: Number(row.dead) }
}
