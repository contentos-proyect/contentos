/**
 * Freno de presupuesto (COSTS.md §7).
 *
 * La regla que importa: al agotarse, el sistema se queda QUIETO, no ROTO.
 * Las prioridades bajas se pausan de forma recuperable; lo que impide perder
 * datos o dejar una publicación a medias nunca se corta.
 */

export const PRIORITY = {
  critical: 0, // salud, renovación de credenciales, reconciliación de publicaciones
  high: 3, // peticiones del usuario, publicaciones programadas
  normal: 5, // investigación, análisis, generación
  low: 8, // reprocesado, backfill, mantenimiento
} as const

export interface BudgetSnapshot {
  limitCents: number
  spentCents: number
}

export interface BudgetThresholds {
  /** A partir de este % se avisa. */
  notifyAtPct: number
  /** A partir de este %, se pausan prioridades >= al valor. */
  pauseAtPct: number
  pausePriorityGte: number
  /** Al 100%, se pausan prioridades >= al valor. */
  hardPriorityGte: number
}

export const DEFAULT_THRESHOLDS: BudgetThresholds = {
  notifyAtPct: 80,
  pauseAtPct: 90,
  pausePriorityGte: PRIORITY.normal,
  hardPriorityGte: PRIORITY.high,
}

export type BudgetDecision =
  | { kind: 'allow'; usedPct: number; notify: boolean }
  | { kind: 'defer'; usedPct: number; reason: string }

/** Sin límite configurado (0 o negativo) no hay freno: se permite todo. */
export function evaluateBudget(
  snapshot: BudgetSnapshot,
  priority: number,
  estimatedCents = 0,
  thresholds: BudgetThresholds = DEFAULT_THRESHOLDS,
): BudgetDecision {
  if (snapshot.limitCents <= 0) return { kind: 'allow', usedPct: 0, notify: false }

  const projected = snapshot.spentCents + estimatedCents
  const usedPct = (projected / snapshot.limitCents) * 100

  if (usedPct >= 100 && priority >= thresholds.hardPriorityGte) {
    return {
      kind: 'defer',
      usedPct,
      reason: `Presupuesto agotado (${usedPct.toFixed(0)}%). Solo continúa la prioridad crítica.`,
    }
  }
  if (usedPct >= thresholds.pauseAtPct && priority >= thresholds.pausePriorityGte) {
    return {
      kind: 'defer',
      usedPct,
      reason: `Presupuesto al ${usedPct.toFixed(0)}%. Prioridad ${priority} pausada.`,
    }
  }
  return { kind: 'allow', usedPct, notify: usedPct >= thresholds.notifyAtPct }
}
