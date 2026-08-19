/**
 * Capacidades (SECURITY.md §4). Separar READ de PUBLISH es lo que permite que
 * una acción de bajo riesgo no cargue con las autorizaciones de una irreversible.
 */
export const CAPABILITIES = ['READ', 'WRITE', 'PUBLISH', 'DELETE', 'FINANCIAL', 'ADMIN'] as const
export type Capability = (typeof CAPABILITIES)[number]

/**
 * Estas tres nunca se automatizan. No es configurable, es código.
 * Son las únicas familias donde un error no tiene vuelta atrás y ninguna
 * ganancia de comodidad compensa el riesgo.
 */
export const ALWAYS_REQUIRE_APPROVAL: readonly Capability[] = ['DELETE', 'FINANCIAL', 'ADMIN']

export function isAlwaysGoverned(cap: Capability): boolean {
  return ALWAYS_REQUIRE_APPROVAL.includes(cap)
}

/**
 * Rampa de confianza (ADR-0013). La autonomía no es un interruptor: es un nivel
 * por proyecto y por tipo de acción que sube con historial y baja de golpe.
 */
export const AUTONOMY_LEVELS = [0, 1, 2, 3] as const
export type AutonomyLevel = (typeof AUTONOMY_LEVELS)[number]

export const AUTONOMY_MEANING: Record<AutonomyLevel, string> = {
  0: 'Propone. El usuario ejecuta.',
  1: 'Prepara y deja en borrador. Aprobación de un clic.',
  2: 'Ejecuta y avisa. Ventana de deshacer.',
  3: 'Ejecuta en silencio. Solo informa en el resumen.',
}

/** Techo por capacidad: PUBLISH puede llegar a 3; las gobernadas jamás pasan de 0. */
export function maxAutonomyFor(cap: Capability): AutonomyLevel {
  return isAlwaysGoverned(cap) ? 0 : 3
}

/**
 * Procedencia de una petición (ADR-0009). La confianza se atribuye al ORIGEN,
 * no a la acción: sin esto, una acción que llegó al nivel 3 por buen historial
 * se auto-ejecutaría aunque la hubiera propuesto una página web maliciosa.
 */
export const ORIGINS = ['user', 'schedule', 'system', 'untrusted'] as const
export type Origin = (typeof ORIGINS)[number]

/** Una cadena que haya tocado contenido no confiable contamina toda la petición. */
export function chainIsTainted(chain: readonly Origin[]): boolean {
  return chain.includes('untrusted')
}
