'use server'

import { after } from 'next/server'
import { revalidatePath } from 'next/cache'
import { MUESTRA_VOZ_WORKFLOW, VOCES_ESTUDIO } from '@contentos/agents'
import { createRunBatch, retryStudioRun, tick } from '@contentos/engine'
import { exigirSesion } from '../lib/auth'
import { db, engineDeps, latido } from '../lib/engine'
import { findProjectBySlug } from '../lib/queries'
import { encargosDelFormulario, encolarEstudio } from '../lib/estudio'
import { urlObjeto } from '../lib/url-objeto'

export async function crearVideosAction(
  _estado: { mensaje: string; ok: boolean },
  form: FormData,
): Promise<{ mensaje: string; ok: boolean }> {
  await exigirSesion()
  const slug = String(form.get('slug') ?? '')
  const proyecto = await findProjectBySlug(slug)
  if (!proyecto) return { mensaje: 'El proyecto no existe', ok: false }
  try {
    const encargos = encargosDelFormulario(form)
    await encolarEstudio(await db(), proyecto.id, String(form.get('token') ?? ''), encargos)
    after(async () => {
      await tick(
        await engineDeps(),
        latido({ batch: 8, lanes: ['inline', 'heavy'], budgetMs: 200_000 }),
      )
    })
    revalidatePath(`/projects/${slug}/crear-videos`)
    return {
      mensaje: `${encargos.length} vídeo(s) en cola. Puedes cerrar la pantalla; no se publicarán automáticamente.`,
      ok: true,
    }
  } catch (e) {
    // Los errores de infraestructura no se devuelven crudos: pueden contener conexiones.
    const mensaje =
      e instanceof Error &&
      /^(Escribe|No incluyas|Elige|Opciones|Destinos|Introduce|Hay temas|El lote|Recarga|Reanuda|Hay veinte|Este encargo)/.test(
        e.message,
      )
        ? e.message
        : 'No se pudo guardar el encargo. Puedes volver a enviarlo sin duplicarlo'
    return { mensaje, ok: false }
  }
}

export async function reintentarVideoAction(
  _estado: { mensaje: string; ok: boolean },
  form: FormData,
): Promise<{ mensaje: string; ok: boolean }> {
  await exigirSesion()
  const slug = String(form.get('slug') ?? '')
  const proyecto = await findProjectBySlug(slug)
  const id = String(form.get('runId') ?? '')
  if (!proyecto || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
    return { mensaje: 'Encargo no válido', ok: false }
  const ok = await retryStudioRun(await db(), proyecto.id, id)
  if (ok)
    after(async () => {
      await tick(
        await engineDeps(),
        latido({ batch: 8, lanes: ['inline', 'heavy'], budgetMs: 200_000 }),
      )
    })
  revalidatePath(`/projects/${slug}/crear-videos`)
  return {
    ok,
    mensaje: ok
      ? 'El paso fallido vuelve a la cola. Se conservan los pasos completados'
      : 'No se puede reintentar: revisa el proyecto o el límite de tres recuperaciones',
  }
}

export async function muestraVozAction(
  _estado: { mensaje: string; url: string | null },
  form: FormData,
): Promise<{ mensaje: string; url: string | null }> {
  await exigirSesion()
  const slug = String(form.get('slug') ?? '')
  const proyecto = await findProjectBySlug(slug)
  const voz = String(form.get('voz') ?? '')
  if (!proyecto || !VOCES_ESTUDIO.includes(voz as (typeof VOCES_ESTUDIO)[number]))
    return { mensaje: 'Elige una voz de la lista', url: null }
  // Una síntesis por voz, proyecto y día. Repetir «Escuchar» reutiliza la misma ejecución.
  await createRunBatch(await db(), [
    {
      projectId: proyecto.id,
      spec: MUESTRA_VOZ_WORKFLOW,
      trigger: { type: 'manual', detail: { origin: 'user', source: 'estudio' } },
      input: { voz },
      idempotencyKey: `voice:${voz}:${new Date().toISOString().slice(0, 10)}`,
    },
  ])
  // No llamar modelos dentro de la respuesta. Se completa mediante el reloj/after.
  after(async () => {
    await tick(await engineDeps(), latido({ batch: 3, lanes: ['inline'], budgetMs: 45_000 }))
  })
  revalidatePath(`/projects/${slug}/crear-videos`)
  const fila = await (
    await db()
  ).withProject(proyecto.id, (sql) =>
    sql.maybeOne<{ key: string | null; status: string }>(
      `select s.output->>'objectKey' as key,s.status from runs r join run_steps s on s.run_id=r.id
      where r.workflow_key='voice.preview' and r.trigger->'input'->>'voz'=$1 order by r.created_at desc limit 1`,
      [voz],
    ),
  )
  return {
    mensaje:
      fila?.status === 'failed'
        ? 'No se pudo preparar la muestra. Comprueba Cloudflare y su cuota; no se ha sustituido por otra voz'
        : fila?.key
          ? 'Muestra disponible'
          : 'Muestra en cola. Actualiza el seguimiento cuando termine; requiere Cloudflare y cuota disponible',
    url: fila?.key ? urlObjeto(slug, fila.key) : null,
  }
}
