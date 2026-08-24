import type { Db } from '@contentos/db'
import type { JsonObject } from '@contentos/core'

/**
 * El carril pesado, drenado desde la nube.
 *
 * Sondar un vídeo, extraer su audio o codificar un render dura minutos y no
 * cabe en el presupuesto de una función serverless. Durante un tiempo eso se
 * resolvió mandándolo al ordenador de casa, y era la respuesta equivocada: el
 * sistema tiene que trabajar con esa máquina apagada.
 *
 * La respuesta correcta es que el trabajo largo también viva en la nube. Aquí
 * eso significa GitHub Actions, que da minutos gratis y una máquina con CPU de
 * verdad. Pero sondear la cola desde un cron cada pocos minutos se comería la
 * cuota entera sin haber hecho nada: quince minutos de intervalo son casi seis
 * mil minutos de facturación al mes contra un límite de dos mil.
 *
 * Así que el disparo es BAJO DEMANDA. El latido barato —el que ya corre cada
 * minuto— mira si hay trabajo pesado esperando y, solo entonces, despierta al
 * corredor. Se paga por trabajo hecho, no por preguntar si lo hay.
 */

export const HEAVY_LANE = 'heavy'
const DISPATCH_KEY = 'heavy_dispatch'

export interface HeavyDispatcher {
  readonly name: string
  /** Despierta al drenador. Recibe cuántos trabajos esperan, para el registro. */
  dispatch(pending: number): Promise<void>
}

export interface DispatchOptions {
  lane?: string
  /**
   * Silencio mínimo entre disparos.
   *
   * Sin esto, cada latido dispararía otra vez mientras el corredor anterior
   * sigue arrancando —tarda cerca de un minuto en estar listo— y una cola de
   * cinco trabajos encendería cinco máquinas para el trabajo de una.
   */
  minIntervalS?: number
}

export interface DispatchReport {
  pending: number
  dispatched: boolean
  reason: string
}

/** Trabajos listos en un carril, contados por encima de todos los proyectos. */
export async function pendingInLane(db: Db, lane = HEAVY_LANE): Promise<number> {
  const row = await db.withSystem((sql) =>
    sql.one<{ n: string }>(
      `select count(*)::text as n
         from jobs
        where state = 'ready' and queue = $1 and run_after <= now()`,
      [lane],
    ),
  )
  return Number(row.n)
}

/**
 * Despierta al drenador del carril pesado si hace falta.
 *
 * Nunca lanza: que el disparo falle no debe tumbar el latido. Un corredor que
 * no arranca retrasa el trabajo pesado; un latido que revienta detiene TODO,
 * incluida la programación de lo demás.
 */
export async function dispatchHeavy(
  db: Db,
  dispatcher: HeavyDispatcher,
  opts: DispatchOptions = {},
): Promise<DispatchReport> {
  const lane = opts.lane ?? HEAVY_LANE
  const minIntervalS = opts.minIntervalS ?? 300

  const pending = await pendingInLane(db, lane)
  if (pending === 0) return { pending, dispatched: false, reason: 'no hay trabajo pesado' }

  const previo = await db.withSystem((sql) =>
    sql.maybeOne<{ edad: string }>(
      `select extract(epoch from (now() - at))::text as edad
         from system_heartbeat where key = $1`,
      [DISPATCH_KEY],
    ),
  )
  const edadS = previo ? Number(previo.edad) : Infinity
  if (edadS < minIntervalS) {
    return {
      pending,
      dispatched: false,
      reason: `disparado hace ${Math.round(edadS)}s; se espera a ${minIntervalS}s`,
    }
  }

  // La marca se pone ANTES de disparar, no después. Si se pusiera después y el
  // disparo tardara o fallara a medias, el siguiente latido volvería a
  // encontrar el hueco abierto y encendería otra máquina.
  await marcarDisparo(db, { lane, pending, dispatcher: dispatcher.name })

  try {
    await dispatcher.dispatch(pending)
    return { pending, dispatched: true, reason: `${dispatcher.name}: ${pending} en espera` }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    await marcarDisparo(db, { lane, pending, dispatcher: dispatcher.name, error: msg })
    return { pending, dispatched: false, reason: `falló el disparo: ${msg}` }
  }
}

async function marcarDisparo(db: Db, detail: JsonObject): Promise<void> {
  await db.withSystem((sql) =>
    sql.query(
      `insert into system_heartbeat (key, at, detail) values ($1, now(), $2)
       on conflict (key) do update set at = now(), detail = excluded.detail`,
      [DISPATCH_KEY, JSON.stringify(detail)],
    ),
  )
}

export interface GithubConfig {
  /** `usuario/repositorio`. */
  repository: string
  token: string
  /** Tipo de evento que escucha el workflow. */
  eventType?: string
  apiBase?: string
  fetchImpl?: typeof fetch
}

/**
 * Despierta un workflow de GitHub Actions vía `repository_dispatch`.
 *
 * Se eligió `repository_dispatch` y no `workflow_dispatch` porque el primero
 * no necesita saber el nombre del fichero del workflow ni la rama: el
 * despliegue puede renombrar o mover el workflow sin romper el disparador.
 */
export class GithubActionsDispatcher implements HeavyDispatcher {
  readonly name = 'github-actions'
  private readonly eventType: string
  private readonly apiBase: string
  private readonly fetchImpl: typeof fetch

  constructor(private readonly config: GithubConfig) {
    this.eventType = config.eventType ?? 'contentos-heavy'
    this.apiBase = config.apiBase ?? 'https://api.github.com'
    this.fetchImpl = config.fetchImpl ?? fetch
  }

  async dispatch(pending: number): Promise<void> {
    const res = await this.fetchImpl(`${this.apiBase}/repos/${this.config.repository}/dispatches`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.config.token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        event_type: this.eventType,
        client_payload: { pending },
      }),
    })
    if (!res.ok) {
      const cuerpo = await res.text().catch(() => '')
      throw new Error(`GitHub respondió ${res.status}: ${cuerpo.slice(0, 200)}`)
    }
  }
}

/**
 * Construye el disparador desde el entorno, o `null` si no está configurado.
 *
 * Devolver `null` en vez de fallar es deliberado: sin configurar, el carril
 * pesado simplemente espera a que alguien lo drene —un worker de casa, un
 * contenedor, una ejecución manual— y el resto del sistema sigue igual.
 */
export function buildHeavyDispatcher(
  env: Record<string, string | undefined> = process.env,
): HeavyDispatcher | null {
  const repository = env['GITHUB_REPOSITORY']
  const token = env['GITHUB_DISPATCH_TOKEN']
  if (!repository || !token) return null
  return new GithubActionsDispatcher({
    repository,
    token,
    ...(env['GITHUB_HEAVY_EVENT'] ? { eventType: env['GITHUB_HEAVY_EVENT'] } : {}),
  })
}
