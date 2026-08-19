import {
  type AutonomyLevel,
  type Capability,
  type Origin,
  chainIsTainted,
  isAlwaysGoverned,
  maxAutonomyFor,
} from './capabilities.js'
import type { JsonObject } from './json.js'
import type { ProjectScope } from './scope.js'

export interface AutonomyState {
  level: AutonomyLevel
  /** Aprobaciones consecutivas sin corrección desde la última promoción. */
  streak: number
}

export interface AutonomyPolicy {
  /** Nivel por capacidad. Lo que no esté aquí usa DEFAULT_AUTONOMY. */
  levels: Partial<Record<Capability, AutonomyState>>
  /** Aprobaciones consecutivas necesarias para subir un nivel. */
  promoteAfter: number
  /** Cuánto vale una aprobación antes de caducar (ms). */
  approvalTtlMs: number
}

/**
 * Por defecto: leer y escribir borradores es libre; publicar prepara y espera un
 * clic; borrar, gastar y administrar siempre paran. Ese reparto es el que hace
 * que el sistema sea útil desde el día uno sin ser peligroso.
 */
export const DEFAULT_AUTONOMY: Record<Capability, AutonomyState> = {
  READ: { level: 3, streak: 0 },
  WRITE: { level: 3, streak: 0 },
  PUBLISH: { level: 1, streak: 0 },
  DELETE: { level: 0, streak: 0 },
  FINANCIAL: { level: 0, streak: 0 },
  ADMIN: { level: 0, streak: 0 },
}

export const DEFAULT_POLICY: AutonomyPolicy = {
  levels: {},
  promoteAfter: 10,
  approvalTtlMs: 7 * 24 * 60 * 60 * 1000,
}

export interface AuthzRequest {
  action: string
  capability: Capability
  scope: ProjectScope
  /** Cadena de procedencia, de la más antigua a la más reciente. */
  originChain: readonly Origin[]
  payload?: JsonObject | undefined
}

export type Decision =
  | { kind: 'allow'; reason: string }
  | { kind: 'deny'; reason: string }
  | { kind: 'require_approval'; reason: string; expiresInMs: number }

export function levelFor(policy: AutonomyPolicy, cap: Capability): AutonomyLevel {
  const configured = policy.levels[cap] ?? DEFAULT_AUTONOMY[cap]
  const ceiling = maxAutonomyFor(cap)
  return (configured.level > ceiling ? ceiling : configured.level) as AutonomyLevel
}

/**
 * El orden de las comprobaciones es la política. De más restrictivo a menos:
 * una capacidad ausente gana sobre todo lo demás, y el origen contaminado gana
 * sobre cualquier nivel de confianza acumulado.
 */
export function authorize(req: AuthzRequest, policy: AutonomyPolicy = DEFAULT_POLICY): Decision {
  const { capability: cap, scope } = req

  // 1. ¿Tiene siquiera la capacidad? Un agente investigador no publica.
  if (!scope.has(cap)) {
    return { kind: 'deny', reason: `El scope de ${scope.actor} no tiene la capacidad ${cap}` }
  }

  // 2. Las tres irreversibles nunca se automatizan. Ni en el nivel máximo.
  if (isAlwaysGoverned(cap)) {
    return {
      kind: 'require_approval',
      reason: `${cap} siempre requiere autorización humana (SECURITY.md §4)`,
      expiresInMs: policy.approvalTtlMs,
    }
  }

  // 3. Origen contaminado: la confianza es del origen, no de la acción.
  //    Sin esto, una acción promovida a nivel 3 se auto-ejecutaría aunque la
  //    hubiera propuesto una página web maliciosa (ADR-0009).
  if (chainIsTainted(req.originChain) && cap !== 'READ') {
    return {
      kind: 'require_approval',
      reason:
        'La petición nace de contenido no confiable; arranca en nivel 0 sea cual sea su historial (ADR-0009)',
      expiresInMs: policy.approvalTtlMs,
    }
  }

  // 4. Nivel de la rampa de confianza.
  const level = levelFor(policy, cap)
  if (level >= 2) {
    return { kind: 'allow', reason: `Autonomía nivel ${level} para ${cap}` }
  }
  return {
    kind: 'require_approval',
    reason: `Autonomía nivel ${level} para ${cap}: requiere confirmación`,
    expiresInMs: policy.approvalTtlMs,
  }
}

/** Sube un peldaño tras `promoteAfter` aprobaciones consecutivas sin corrección. */
export function recordApproval(
  state: AutonomyState,
  cap: Capability,
  policy: AutonomyPolicy = DEFAULT_POLICY,
): AutonomyState {
  const ceiling = maxAutonomyFor(cap)
  const streak = state.streak + 1
  if (streak >= policy.promoteAfter && state.level < ceiling) {
    return { level: (state.level + 1) as AutonomyLevel, streak: 0 }
  }
  return { level: state.level, streak }
}

/** Baja de golpe. La confianza se pierde de una vez, no gradualmente. */
export function recordRejection(): AutonomyState {
  return { level: 0, streak: 0 }
}
