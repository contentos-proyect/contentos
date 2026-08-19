import type { JsonObject } from './json.js'

/**
 * Clasificación de errores del motor (WORKFLOW_ENGINE.md §3).
 *
 * Distinguir `rate_limited` de `retryable` no es cosmético: con una cuota diaria
 * como la de YouTube, un reintento ciego la quema en minutos.
 */
export type ErrorClass =
  | 'retryable' // 5xx, red, timeout → backoff exponencial
  | 'rate_limited' // 429 → esperar lo que diga Retry-After, no adivinar
  | 'terminal' // 4xx, validación, datos corruptos → no reintentar
  | 'needs_auth' // 401/403 → pausar integración y avisar
  | 'needs_approval' // la política exige autorización humana
  | 'budget' // no cabe en el presupuesto restante

export interface StepErrorShape extends JsonObject {
  class: ErrorClass
  message: string
  provider: string | null
  status: number | null
  retryAfterMs: number | null
  detail: JsonObject | null
}

export class ContentOsError extends Error {
  readonly class: ErrorClass
  readonly provider: string | null
  readonly status: number | null
  readonly retryAfterMs: number | null
  readonly detail: JsonObject | null

  constructor(
    message: string,
    opts: {
      class: ErrorClass
      provider?: string | null
      status?: number | null
      retryAfterMs?: number | null
      detail?: JsonObject | null
      cause?: unknown
    },
  ) {
    super(message, opts.cause !== undefined ? { cause: opts.cause } : undefined)
    this.name = 'ContentOsError'
    this.class = opts.class
    this.provider = opts.provider ?? null
    this.status = opts.status ?? null
    this.retryAfterMs = opts.retryAfterMs ?? null
    this.detail = opts.detail ?? null
  }

  toShape(): StepErrorShape {
    return {
      class: this.class,
      message: this.message,
      provider: this.provider,
      status: this.status,
      retryAfterMs: this.retryAfterMs,
      detail: this.detail,
    }
  }

  get isRetryable(): boolean {
    return this.class === 'retryable' || this.class === 'rate_limited'
  }
}

/** Un error desconocido se trata como reintentable: es el fallo seguro. */
export function toStepError(err: unknown): ContentOsError {
  if (err instanceof ContentOsError) return err
  if (err instanceof Error) {
    return new ContentOsError(err.message, { class: 'retryable', cause: err })
  }
  return new ContentOsError(String(err), { class: 'retryable' })
}

export class IsolationError extends ContentOsError {
  constructor(message: string, detail?: JsonObject) {
    super(message, { class: 'terminal', detail: detail ?? null })
    this.name = 'IsolationError'
  }
}

export class PolicyError extends ContentOsError {
  constructor(message: string, detail?: JsonObject) {
    super(message, { class: 'needs_approval', detail: detail ?? null })
    this.name = 'PolicyError'
  }
}

export class BudgetError extends ContentOsError {
  constructor(message: string, detail?: JsonObject) {
    super(message, { class: 'budget', detail: detail ?? null })
    this.name = 'BudgetError'
  }
}
