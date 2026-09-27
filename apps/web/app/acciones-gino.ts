'use server'

import { revalidatePath } from 'next/cache'
import { exigirSesion, sesionActual } from '../lib/auth'
import { descartar, ejecutar, hablar, type RespuestaGino } from '../lib/gino-orden'

/**
 * Las acciones de GINO desde la pantalla.
 *
 * `sesionActual()` se vuelve a llamar después de `exigirSesion()` —que ya
 * comprobó que hay una— porque `gino-orden.ts` necesita el usuario entero
 * (`id`, para `gino_turnos.user_id`), y el resto de acciones del producto no
 * lo necesitaban: bastaba con saber que ALGUIEN había entrado.
 */

function comoUsuario(u: Awaited<ReturnType<typeof sesionActual>>) {
  if (!u) throw new Error('sesión perdida a mitad de la petición')
  return u
}

/** El turno de GINO: para `useActionState`, así que devuelve lo que hay que pintar. */
export async function ginoHablarAction(
  _previo: RespuestaGino | null,
  formData: FormData,
): Promise<RespuestaGino> {
  await exigirSesion()
  const usuario = comoUsuario(await sesionActual())
  const texto = String(formData.get('pregunta') ?? '')
  const proyecto = String(formData.get('proyecto') ?? '').trim() || undefined

  const respuesta = await hablar(usuario, texto, proyecto)
  revalidatePath('/', 'layout')
  return respuesta
}

/** Confirma una propuesta guardada («Hazlo»): ejecuta sus pasos en orden. */
export async function ginoConfirmarAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const usuario = comoUsuario(await sesionActual())
  const turnoId = String(formData.get('turnoId') ?? '')
  if (!turnoId) return
  try {
    await ejecutar(usuario, turnoId)
  } catch (err) {
    // El segundo «Hazlo» de un doble clic, o un turno ajeno o ya decidido: no
    // hay nada que ejecutar, y una página de error no ayuda a nadie. El hilo,
    // al recargarse, enseña el estado real del turno.
    console.warn('[gino] confirmar:', err instanceof Error ? err.message : err)
  }
  revalidatePath('/', 'layout')
}

/** Descarta una propuesta sin tocar nada («Descartar»). */
export async function ginoDescartarAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const usuario = comoUsuario(await sesionActual())
  const turnoId = String(formData.get('turnoId') ?? '')
  if (!turnoId) return
  await descartar(usuario, turnoId)
  revalidatePath('/', 'layout')
}
