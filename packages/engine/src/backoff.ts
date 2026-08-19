/**
 * Backoff exponencial con jitter completo.
 *
 * El jitter no es un detalle: sin él, N trabajos que fallan por la misma causa
 * (una API caída) reintentan todos en el mismo instante y vuelven a tumbarla.
 * Es el efecto manada, y es la razón de que las reintentos sincronizados
 * conviertan una incidencia breve en una larga.
 */
export interface BackoffOptions {
  baseMs?: number
  capMs?: number
  /** Inyectable para que las pruebas sean deterministas. */
  random?: () => number
}

export function backoffMs(attempt: number, opts: BackoffOptions = {}): number {
  const base = opts.baseMs ?? 2_000
  const cap = opts.capMs ?? 15 * 60_000
  const random = opts.random ?? Math.random
  const exponential = Math.min(cap, base * 2 ** Math.max(0, attempt - 1))
  // Jitter completo: uniforme en [base, exponential]. Reparte los reintentos
  // en todo el intervalo en vez de amontonarlos al final.
  return Math.round(base + random() * Math.max(0, exponential - base))
}

/** Cuándo volver a intentar, respetando Retry-After si el servidor lo indicó. */
export function nextAttemptAt(
  now: Date,
  attempt: number,
  retryAfterMs: number | null,
  opts?: BackoffOptions,
): Date {
  const delay = retryAfterMs != null && retryAfterMs > 0 ? retryAfterMs : backoffMs(attempt, opts)
  return new Date(now.getTime() + delay)
}
