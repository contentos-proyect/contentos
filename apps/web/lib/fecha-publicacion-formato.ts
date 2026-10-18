/** Sólo Intl: puede compartirse con el navegador sin arrastrar criptografía del servidor. */
export function fechaParaFormulario(instante: string | Date, zona: string): string {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: zona,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(instante))
  const p = Object.fromEntries(partes.map(({ type, value }) => [type, value]))
  return `${p['year']}-${p['month']}-${p['day']}T${p['hour']}:${p['minute']}`
}
