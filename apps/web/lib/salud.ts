/** Una explicación común para la web y GINO; nunca confunde reloj con fábrica. */
export function explicarSalud(s: {
  healthy: boolean
  clockHealthy: boolean
  productionHealthy: boolean
  integrationsHealthy: boolean
  backupHealthy: boolean
  vencidos: number
  recentDeadJobs: number
  consecutivePlanFailures: number
  delayedHeavyJobs: number
}) {
  const lineas: string[] = []
  if (!s.clockHealthy)
    lineas.push(
      s.vencidos > 0
        ? `${s.vencidos} trabajos u horarios atrasados.`
        : 'El reloj no tiene una comprobación reciente; puede estar en reposo.',
    )
  if (!s.productionHealthy)
    lineas.push(
      `Producción: ${s.recentDeadJobs} trabajos muertos recientes, ${s.consecutivePlanFailures} fallos del plan sin éxito posterior y ${s.delayedHeavyJobs} trabajos pesados atrasados.`,
    )
  if (!s.integrationsHealthy)
    lineas.push('Hay integraciones fallidas, pendientes de acceso o sin comprobación reciente.')
  if (!s.backupHealthy)
    lineas.push('No hay una copia almacenada y restaurada verificada en las últimas 48 horas.')
  return {
    titular: s.healthy
      ? 'Todo en orden.'
      : 'El sistema necesita atención; no todas las comprobaciones están completas.',
    lineas,
  }
}
