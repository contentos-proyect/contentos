'use server'

import { revalidatePath } from 'next/cache'
import { asProjectId } from '@contentos/core'
import { exigirSesion } from '../lib/auth'
import { db } from '../lib/engine'
import { analizarEnlace, type Proposito } from '../lib/analizar-enlace'
import type { Imagen } from '../lib/vision'

const PROPOSITOS: Proposito[] = ['competencia', 'propia', 'referencia']

function idDe(formData: FormData) {
  const bruto = String(formData.get('projectId') ?? '')
  if (!bruto) throw new Error('falta el proyecto')
  return asProjectId(bruto)
}

export async function analizarEnlaceAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const projectId = idDe(formData)
  const url = String(formData.get('url') ?? '').trim()
  const bruto = String(formData.get('purpose') ?? '')
  const proposito = (PROPOSITOS as string[]).includes(bruto) ? (bruto as Proposito) : 'referencia'
  const notas = String(formData.get('notes') ?? '').trim()

  // Máximo 5 imágenes y 4 MB cada una: es lo que admite el modelo de visión.
  const capturas: Imagen[] = []
  for (const f of formData.getAll('capturas')) {
    if (!(f instanceof File) || f.size === 0 || !f.type.startsWith('image/')) continue
    if (f.size > 4 * 1024 * 1024 || capturas.length >= 5) continue
    capturas.push({ mime: f.type, base64: Buffer.from(await f.arrayBuffer()).toString('base64') })
  }

  if (!url && capturas.length === 0) return
  // Una URL mal escrita no debe tumbar la pantalla.
  if (url) {
    try {
      new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`)
    } catch {
      return
    }
  }
  try {
    await analizarEnlace(projectId, url, proposito, notas, capturas)
  } catch (err) {
    // Un fallo inesperado no debe acabar en la pantalla de error genérica:
    // se guarda como análisis fallido, con el motivo a la vista.
    const motivo = err instanceof Error ? err.message : String(err)
    const database = await db()
    await database.withProject(projectId, (sql) =>
      sql.query(
        `insert into link_analyses (project_id, url, purpose, platform, fetched, notes, status, error)
         values ($1,$2,$3,$4,$5,$6,'failed',$7)`,
        [
          projectId,
          url,
          proposito,
          url ? 'web' : 'capturas',
          JSON.stringify({ capturas: capturas.length }),
          notas || null,
          `Error inesperado: ${motivo}`.slice(0, 500),
        ],
      ),
    )
  }
  revalidatePath('/', 'layout')
}

/** Borra el análisis y el hallazgo que generó: lo borrado deja de enseñar. */
export async function borrarAnalisisAction(formData: FormData): Promise<void> {
  await exigirSesion()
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
