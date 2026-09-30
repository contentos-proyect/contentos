'use server'

import { revalidatePath } from 'next/cache'
import { asProjectId } from '@contentos/core'
import { createRun, tick } from '@contentos/engine'
import { COMMENTS_WORKFLOW } from '@contentos/agents'
import { exigirSesion, sesionActual } from '../lib/auth'
import { db, engineDeps, latido } from '../lib/engine'
import { enviarRespuestaDesdeLaBandeja, ignorarComentario } from '../lib/comentarios'

/**
 * Las acciones de la bandeja de comentarios. El `projectId` llega por
 * formulario y se valida con `asProjectId`, igual que en `acciones.ts`.
 */

/** Mismo patrón que `acciones-telegram.ts`: aquí sí hace falta saber QUIÉN decide. */
function comoUsuario(u: Awaited<ReturnType<typeof sesionActual>>) {
  if (!u) throw new Error('sesión perdida a mitad de la petición')
  return u
}

const quienEs = (email: string) => `user:${email.split('@')[0] ?? email}`

function datosDe(formData: FormData) {
  const bruto = String(formData.get('projectId') ?? '')
  if (!bruto) throw new Error('falta el proyecto')
  return {
    projectId: asProjectId(bruto),
    commentId: String(formData.get('commentId') ?? ''),
    slug: String(formData.get('slug') ?? ''),
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface EstadoRespuesta {
  ok?: string
  error?: string
}

export async function enviarRespuestaAction(
  _previo: EstadoRespuesta | null,
  formData: FormData,
): Promise<EstadoRespuesta> {
  await exigirSesion()
  const usuario = comoUsuario(await sesionActual())
  const { projectId, commentId, slug } = datosDe(formData)
  if (!UUID.test(commentId)) return { error: 'Comentario desconocido.' }
  const r = await enviarRespuestaDesdeLaBandeja({
    projectId,
    commentId,
    texto: String(formData.get('texto') ?? ''),
    quien: quienEs(usuario.email),
  })
  revalidatePath(`/projects/${slug}/comentarios`)
  revalidatePath('/aprobaciones')
  return r
}

export async function ignorarComentarioAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const usuario = comoUsuario(await sesionActual())
  const { projectId, commentId, slug } = datosDe(formData)
  if (!UUID.test(commentId)) return
  await ignorarComentario({ projectId, commentId, quien: quienEs(usuario.email) })
  revalidatePath(`/projects/${slug}/comentarios`)
  revalidatePath('/aprobaciones')
}

/** Leer ahora, sin esperar a la vuelta de cada cuatro horas. */
export async function revisarComentariosAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const { projectId, slug } = datosDe(formData)
  await createRun(await db(), {
    projectId,
    spec: COMMENTS_WORKFLOW,
    trigger: { type: 'manual', detail: { origin: 'user', source: 'bandeja' } },
    idempotencyKey: `comments:manual:${Date.now()}`,
  })
  const deps = await engineDeps()
  await tick(deps, latido({ batch: 10, lanes: ['inline'], budgetMs: 25_000 }))
  revalidatePath(`/projects/${slug}/comentarios`)
}
