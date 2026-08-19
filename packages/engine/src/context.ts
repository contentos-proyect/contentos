import type {
  Capability,
  DomainEvent,
  JsonObject,
  JsonValue,
  Logger,
  ProjectId,
  ProjectScope,
} from '@contentos/core'
import type { Db, Sql } from '@contentos/db'

/**
 * Acceso a base de datos ya acotado al proyecto.
 *
 * Cada `run()` abre su propia transacción corta. Es deliberado: un paso puede
 * durar minutos (una transcripción, un render) y mantener una transacción
 * abierta todo ese rato bloquea filas y agota el pool.
 */
export interface ScopedDb {
  run<T>(fn: (sql: Sql) => Promise<T>): Promise<T>
}

export function scopedDb(db: Db, projectId: ProjectId): ScopedDb {
  return { run: (fn) => db.withProject(projectId, fn) }
}

export interface CostEntry {
  category: 'llm' | 'search' | 'transcription' | 'render' | 'storage' | 'api'
  provider: string
  model?: string
  units: number
  unitType: 'tokens_in' | 'tokens_out' | 'seconds' | 'requests' | 'gb_month'
  costCents: number
  free?: boolean
  meta?: JsonObject
}

export interface StepContext {
  scope: ProjectScope
  db: ScopedDb
  /** Payload con el que se creó el run. */
  input: JsonObject
  /** Salidas de los pasos de los que este depende, por clave de paso. */
  outputs: Readonly<Record<string, JsonValue>>
  /** Parámetros del propio paso (`with` en el spec). */
  params: JsonObject
  emit(event: DomainEvent): Promise<void>
  spend(entry: CostEntry): Promise<void>
  logger: Logger
  signal: AbortSignal
}

export type StepHandler = (ctx: StepContext) => Promise<JsonValue>

export async function emitEvent(
  sql: Sql,
  scope: ProjectScope,
  event: DomainEvent,
): Promise<void> {
  await sql.query(
    `insert into events (project_id, kind, severity, actor, subject_type, subject_id, summary, data, run_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      scope.projectId,
      event.kind,
      event.severity,
      scope.actor,
      event.subjectType ?? null,
      event.subjectId ?? null,
      event.summary,
      event.data === undefined ? null : JSON.stringify(event.data),
      scope.runId,
    ],
  )
}

export async function recordCost(
  sql: Sql,
  scope: ProjectScope,
  entry: CostEntry,
  agentKey?: string,
): Promise<void> {
  await sql.query(
    `insert into cost_ledger
       (project_id, run_id, step_id, agent_key, category, provider, model, units, unit_type, cost_cents, free, meta)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      scope.projectId,
      scope.runId,
      scope.stepId,
      agentKey ?? null,
      entry.category,
      entry.provider,
      entry.model ?? null,
      entry.units,
      entry.unitType,
      entry.costCents,
      entry.free ?? entry.costCents === 0,
      entry.meta ? JSON.stringify(entry.meta) : null,
    ],
  )
}

/**
 * Capacidades que recibe un paso.
 *
 * READ y WRITE siempre; lo demás, solo si el paso lo declara en el spec. Un
 * paso de investigación no tiene PUBLISH en su contexto, así que una inyección
 * de prompt con éxito total tampoco puede publicar (ADR-0009 §2).
 */
export function capabilitiesForStep(declared: Capability | undefined): Capability[] {
  const base: Capability[] = ['READ', 'WRITE']
  if (declared && !base.includes(declared)) base.push(declared)
  return base
}

export const nullLogger: Logger = {
  log: () => undefined,
  child: () => nullLogger,
}

export function consoleLogger(fields: JsonObject = {}): Logger {
  return {
    log(level, message, extra) {
      const payload = { ...fields, ...extra }
      const line = `[${level}] ${message}${Object.keys(payload).length ? ' ' + JSON.stringify(payload) : ''}`
      if (level === 'error') console.error(line)
      else if (level === 'warn') console.warn(line)
      else console.warn(line)
    },
    child: (extra) => consoleLogger({ ...fields, ...extra }),
  }
}
