import 'server-only'
import { notFound } from 'next/navigation'
import { findProjectBySlug, type ProjectSummary } from './queries'
import { leerConfig, type ProjectConfig } from './config'

/**
 * Carga el proyecto de la URL, o 404.
 *
 * Todas las secciones pasan por aquí. Que sea un único sitio importa más de lo
 * que parece: es donde se garantiza que el `projectId` con el que se va a
 * consultar sale del slug de la URL y de ninguna otra parte. Sin este embudo,
 * cualquier página podría acabar leyendo un id que le llegó por otro camino, y
 * ese es exactamente el error que rompe el aislamiento sin dar la cara.
 */
export async function cargarProyecto(
  slug: string,
): Promise<{ proyecto: ProjectSummary; config: ProjectConfig }> {
  const proyecto = await findProjectBySlug(slug)
  if (!proyecto) notFound()
  const config = await leerConfig(proyecto.id)
  return { proyecto, config }
}

export type ParamsProyecto = { params: Promise<{ slug: string }> }
