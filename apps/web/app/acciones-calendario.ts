'use server'

import { after } from 'next/server'
import { revalidatePath } from 'next/cache'
import { createRunBatch, tick } from '@contentos/engine'
import {
  PUBLICACION_MANUAL_WORKFLOW,
  validarPublicacionManual,
  comprobarPublicacionManual,
} from '@contentos/agents'
import { exigirSesion } from '../lib/auth'
import { db, engineDeps, latido } from '../lib/engine'
import { findProjectBySlug } from '../lib/queries'
import { leerConfig } from '../lib/config'
import { fechaDelFormulario } from '../lib/fecha-publicacion'
import { guardarFotosManuales } from '../lib/material-manual'

export async function crearPublicacionManualAction(
  _estado: { ok: boolean; mensaje: string },
  form: FormData,
): Promise<{ ok: boolean; mensaje: string }> {
  await exigirSesion()
  const slug = String(form.get('slug') ?? '')
  const proyecto = await findProjectBySlug(slug)
  if (!proyecto) return { ok: false, mensaje: 'El proyecto no está disponible' }
  try {
    const token = String(form.get('token') ?? '')
    if (!/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(token))
      throw new Error('Recarga la pantalla para iniciar un encargo')
    const config = await leerConfig(proyecto.id)
    const fecha = fechaDelFormulario(String(form.get('cuando') ?? ''), config.identity.zonaHoraria)
    if (fecha.getTime() < Date.now() + 60_000)
      throw new Error('Elige una hora al menos un minuto en el futuro')
    const archivos = form
      .getAll('archivos')
      .filter((f): f is File => f instanceof File && f.size > 0)
    const database = await db()
    // Validar el encargo antes de guardar bytes para no dejar material por errores del formulario.
    const seleccion = form.getAll('activos').map(String)
    const previo = validarPublicacionManual({
      titulo: form.get('titulo'),
      texto: form.get('texto'),
      canales: form.getAll('canales'),
      activos: seleccion.length
        ? seleccion
        : archivos.map((_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`),
      cuando: fecha.toISOString(),
    })
    if (seleccion.length && archivos.length)
      throw new Error('Elige fotos nuevas o archivos de la Biblioteca, no ambos a la vez')
    const activos = archivos.length
      ? await guardarFotosManuales(database, proyecto.id, archivos)
      : seleccion
    const pedido = validarPublicacionManual({ ...previo, activos })
    await database.withProject(proyecto.id, (sql) => comprobarPublicacionManual(sql, pedido))
    await createRunBatch(database, [
      {
        projectId: proyecto.id,
        spec: PUBLICACION_MANUAL_WORKFLOW,
        trigger: { type: 'manual', detail: { origin: 'user', source: 'calendario' } },
        input: pedido,
        idempotencyKey: `manual:${token}`,
      },
    ])
    after(async () => {
      await tick(await engineDeps(), latido({ batch: 5, lanes: ['inline'], budgetMs: 20_000 }))
    })
    revalidatePath(`/projects/${slug}`, 'layout')
    return {
      ok: true,
      mensaje:
        process.env['PUBLISH_LIVE'] === 'true'
          ? 'Encargo guardado. Revisa su permiso en Aprobaciones; no se enviará antes de la fecha elegida'
          : 'Encargo guardado en modo ensayo. Revisa su permiso en Aprobaciones; el envío real sigue apagado',
    }
  } catch (error) {
    const m = error instanceof Error ? error.message : ''
    return {
      ok: false,
      mensaje:
        /^(Escribe|No incluyas|Selecciona|Elige|Esa hora|El minuto|Recarga|La carga|La selección|La fecha|La cuenta|La publicación|No se pudieron|Alguna foto|Alguna cuenta|Algún archivo|Instagram|YouTube|Para Facebook|Este encargo|Hay veinte)/.test(
          m,
        )
          ? m
          : 'No se pudo guardar. Vuelve a enviar el mismo encargo sin duplicarlo',
    }
  }
}
