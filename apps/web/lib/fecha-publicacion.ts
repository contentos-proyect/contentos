import { instanteUtc, zonaHorariaValida } from '@contentos/core'
import { fechaParaFormulario } from './fecha-publicacion-formato'
export { fechaParaFormulario } from './fecha-publicacion-formato'

/** Entrada/salida de datetime-local siempre en la zona del negocio, nunca del servidor. */
export function fechaDelFormulario(local: string, zona: string): Date {
  if (!zonaHorariaValida(zona) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local))
    throw new Error('Elige una fecha, hora y zona horaria válidas')
  const hora = Number(local.slice(11, 13)),
    minuto = Number(local.slice(14, 16))
  if (minuto > 59) throw new Error('El minuto debe estar entre 00 y 59')
  const fecha = new Date(instanteUtc(local.slice(0, 10), hora, zona).getTime() + minuto * 60_000)
  if (fechaParaFormulario(fecha, zona) !== local)
    throw new Error('Esa hora no existe en la zona elegida; selecciona otra')
  // Los cambios de horario pueden producir dos instantes con el mismo reloj local.
  if (
    [-60, -30, 30, 60].some(
      (m) => fechaParaFormulario(new Date(fecha.getTime() + m * 60_000), zona) === local,
    )
  )
    throw new Error('Esa hora se repite por el cambio horario; selecciona otra')
  return fecha
}
