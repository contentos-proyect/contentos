import type { Capability } from './capabilities.js'
import { IsolationError } from './errors.js'
import type { ProjectId, RunId, StepId } from './ids.js'

/**
 * Guarda de construcción. Vive solo en este módulo y se pasa desde
 * `internal.ts`, que a su vez está restringido por regla de lint a `engine`.
 *
 * Es enforcement en tiempo de EJECUCIÓN, no solo de tipos: un `as any` no
 * fabrica un scope. Y ese es justo el punto — un `project_id` suelto es fácil
 * de pasar mal; un objeto que solo el motor puede construir, no (ADR-0005).
 */
const SCOPE_GUARD: unique symbol = Symbol('contentos.project-scope')
export type ScopeGuard = typeof SCOPE_GUARD
export const __scopeGuard: ScopeGuard = SCOPE_GUARD

export interface ScopeInit {
  projectId: ProjectId
  capabilities: readonly Capability[]
  runId?: RunId | undefined
  stepId?: StepId | undefined
  /** Etiqueta de quién actúa: 'user:alberto', 'agent:research', 'system'. */
  actor: string
}

export class ProjectScope {
  readonly projectId: ProjectId
  readonly capabilities: ReadonlySet<Capability>
  readonly runId: RunId | null
  readonly stepId: StepId | null
  readonly actor: string

  constructor(guard: ScopeGuard, init: ScopeInit) {
    if (guard !== SCOPE_GUARD) {
      throw new IsolationError(
        'ProjectScope no se puede construir directamente. Solo el motor lo fabrica (ADR-0005).',
      )
    }
    this.projectId = init.projectId
    this.capabilities = new Set(init.capabilities)
    this.runId = init.runId ?? null
    this.stepId = init.stepId ?? null
    this.actor = init.actor
  }

  has(cap: Capability): boolean {
    return this.capabilities.has(cap)
  }

  /** Lanza si falta la capacidad. Se usa en las fronteras, no dentro del bucle. */
  require(cap: Capability): void {
    if (!this.has(cap)) {
      throw new IsolationError(`El scope no tiene la capacidad ${cap}`, {
        projectId: this.projectId,
        actor: this.actor,
        required: cap,
      })
    }
  }

  /**
   * Deriva un scope con MENOS capacidades. Nunca con más: es el mecanismo por el
   * que un agente investigador no puede recibir PUBLISH aunque el run lo tenga.
   */
  narrow(caps: readonly Capability[]): ProjectScope {
    for (const c of caps) {
      if (!this.has(c)) {
        throw new IsolationError(`No se puede ampliar un scope: ${c} no estaba concedida`, {
          projectId: this.projectId,
          requested: c,
        })
      }
    }
    return new ProjectScope(SCOPE_GUARD, {
      projectId: this.projectId,
      capabilities: caps,
      runId: this.runId ?? undefined,
      stepId: this.stepId ?? undefined,
      actor: this.actor,
    })
  }

  toString(): string {
    return `ProjectScope(${this.projectId}, [${[...this.capabilities].join(',')}], ${this.actor})`
  }
}
