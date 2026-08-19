import type { Capability } from '@contentos/core'
import { ContentOsError } from '@contentos/core'
import type { StepHandler } from './context.js'

export interface HandlerDefinition {
  handler: StepHandler
  /** Capacidad que el paso necesita. Determina qué recibe el scope y si pasa por política. */
  capability?: Capability
  description?: string
}

/**
 * Mapea el `uses` del spec a código ejecutable.
 *
 * Que sea un registro explícito y no una importación dinámica es a propósito:
 * el conjunto de acciones posibles del sistema es enumerable y auditable. Un
 * spec no puede invocar código arbitrario por tener una cadena distinta.
 */
export class HandlerRegistry {
  private readonly handlers = new Map<string, HandlerDefinition>()

  register(uses: string, definition: HandlerDefinition | StepHandler): this {
    const def = typeof definition === 'function' ? { handler: definition } : definition
    if (this.handlers.has(uses)) {
      throw new Error(`Ya hay un handler registrado para "${uses}"`)
    }
    this.handlers.set(uses, def)
    return this
  }

  get(uses: string): HandlerDefinition {
    const def = this.handlers.get(uses)
    if (!def) {
      throw new ContentOsError(`No hay handler registrado para "${uses}"`, {
        class: 'terminal',
        detail: { uses, disponibles: [...this.handlers.keys()] },
      })
    }
    return def
  }

  has(uses: string): boolean {
    return this.handlers.has(uses)
  }

  keys(): string[] {
    return [...this.handlers.keys()].sort()
  }
}
