/**
 * Entrada interna. SOLO el motor de workflows puede importar de aquí.
 * La regla de lint (eslint.config.mjs, FRONTERA 2) lo impide en agents,
 * adapters y apps.
 */
import { ProjectScope, __scopeGuard, type ScopeInit } from './scope.js'

export function createProjectScope(init: ScopeInit): ProjectScope {
  return new ProjectScope(__scopeGuard, init)
}

export { __scopeGuard }
