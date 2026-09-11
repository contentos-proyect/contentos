'use server'

import { revalidatePath } from 'next/cache'
import { asProjectId } from '@contentos/core'
import { db } from '../lib/engine'
import { analizarEnlace, type Proposito } from '../lib/analizar-enlace'

const PROPOSITOS: Proposito[] = ['competencia', 'propia', 'referencia']

function idDe(formData: FormData) {
  const bruto = String(formData.get('projectId') ?? '')
  if (!bruto) throw new Error('falta el proyecto')
  return asProjectId(bruto)
}

export async function analizarEnlaceAction(formData: FormData): Promise<void> {
  const projectId = idDe(formData)
  const url = String(formData.get('url') ?? '').trim()
  const bruto = String(formData.get('purpose') ?? '')
  const proposito = (PROPOSITOS as string[]).includes(bruto) ? (bruto as Proposito) : 'referencia'
  const notas = String(formData.get('notes') ?? '').trim()
  if (!url) return
  // Una URL mal escrita no debe tumbar la pantalla: se guarda como fallo legible.
  try {
    new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`)
  } catch {
    return
  }
  await analizarEnlace(projectId, url, proposito, notas)
  revalidatePath('/', 'layout')
}

/** Borra el análisis y el hallazgo que generó: lo borrado deja de enseñar. */
export async function borrarAnalisisAction(formData: FormData): Promise<void> {
  const projectId = idDe(formData)
  const analisisId = String(formData.get('analisisId') ?? '')
  if (!analisisId) return
  const database = await db()
  await database.withProject(projectId, async (sql) => {
    const fila = await sql.maybeOne<{ knowledge_item_id: string | null }>(
      `delete from link_analyses where id = $1 returning knowledge_item_id`,
      [analisisId],
    )
    if (fila?.knowledge_item_id) {
      await sql.query(`delete from knowledge_items where id = $1`, [fila.knowledge_item_id])
    }
  })
  revalidatePath('/', 'layout')
}
