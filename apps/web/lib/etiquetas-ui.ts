/** Etiquetas de presentación. Nunca cambian el estado persistido del motor. */
const ESTADOS: Record<string, string> = {
  draft: 'Borrador',
  proposed: 'Propuesta',
  approved: 'Aprobado',
  rejected: 'Rechazado',
  used: 'Utilizado',
  planned: 'Planificado',
  scheduled: 'Programado',
  pending: 'Pendiente',
  awaiting_approval: 'Espera tu aprobación',
  publishing: 'Enviando',
  published: 'Publicado',
  failed: 'Necesita atención',
  cancelled: 'Cancelado',
  ensayo: 'Ensayo',
  simulated: 'Ensayo',
  running: 'En curso',
  succeeded: 'Completado',
  skipped: 'Omitido',
}
export function etiquetaEstado(estado: string) {
  return ESTADOS[estado] ?? estado
}
