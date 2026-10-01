'use server'

import { after } from 'next/server'
import { revalidatePath } from 'next/cache'
import { asProjectId } from '@contentos/core'
import { createRun, tick } from '@contentos/engine'
import { LIBRARY_WORKFLOW } from '@contentos/agents'
import { exigirSesion } from '../lib/auth'
import { db, engineDeps, latido } from '../lib/engine'

/**
 * «Buscar material ahora», desde la Biblioteca.
 *
 * Buscar, mirar y descargar tarda un minuto o dos, más de lo que alguien
 * espera mirando un botón. Así que se arranca la ejecución, se contesta, y el
 * trabajo sigue después de la respuesta (`after`), dentro del plazo de la
 * función. Si no diera tiempo, el reloj la recoge en su vuelta siguiente.
 */
export async function buscarMaterialAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const bruto = String(formData.get('projectId') ?? '')
  if (!bruto) throw new Error('falta el proyecto')
  const projectId = asProjectId(bruto)
  const slug = String(formData.get('slug') ?? '')

  await createRun(await db(), {
    projectId,
    spec: LIBRARY_WORKFLOW,
    trigger: { type: 'manual', detail: { origin: 'user', source: 'biblioteca' } },
    idempotencyKey: `library.stock:manual:${Date.now()}`,
  })
  after(async () => {
    const deps = await engineDeps()
    await tick(deps, latido({ batch: 3, lanes: ['inline'], budgetMs: 200_000 }))
  })
  revalidatePath(`/projects/${slug}/biblioteca`)
}
