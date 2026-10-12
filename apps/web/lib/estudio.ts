import 'server-only'
import type { ProjectId } from '@contentos/core'
import type { EncargoVideo } from '@contentos/agents'
import { separarEncargos, validarEncargoVideo, ESTUDIO_WORKFLOW } from '@contentos/agents'
import { createRunBatch } from '@contentos/engine'
import type { Db } from '@contentos/db'

export function encargosDelFormulario(form: FormData): EncargoVideo[] {
  if (form.get('modo') !== 'guion' && form.get('modo') !== 'tema')
    throw new Error('Elige tema o guion propio')
  const modo = form.get('modo') === 'guion' ? 'guion' : 'tema'
  return separarEncargos(String(form.get('texto') ?? ''), modo).map((texto) =>
    validarEncargoVideo({
      texto,
      modo,
      durationS: Number(form.get('durationS')),
      estilo: form.get('estilo'),
      voz: form.get('voz') === 'sin' ? false : form.get('voz'),
      subtitulos: form.get('subtitulos') === 'on',
      musica: form.get('musica') === 'on',
      material: form.get('material'),
      formato: form.get('formato'),
      plataformas: form.getAll('plataformas'),
    }),
  )
}

export async function encolarEstudio(
  database: Db,
  projectId: ProjectId,
  token: string,
  encargos: EncargoVideo[],
) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token))
    throw new Error('Recarga la pantalla para iniciar un encargo válido')
  return createRunBatch(
    database,
    encargos.map((input, i) => ({
      projectId,
      spec: ESTUDIO_WORKFLOW,
      trigger: { type: 'manual', detail: { origin: 'user', source: 'estudio' } },
      input,
      idempotencyKey: `studio:${token}:${i}`,
    })),
  )
}

export interface EncargoFila {
  id: string
  status: string
  created_at: string
  input: EncargoVideo
  steps: {
    key: string
    status: string
    error: string | null
    output: Record<string, unknown> | null
  }[]
}
export async function encargosDelProyecto(
  database: Db,
  projectId: ProjectId,
): Promise<EncargoFila[]> {
  return database.withProject(projectId, (sql) =>
    sql.query<EncargoFila>(
      `select r.id,r.status,r.created_at,r.trigger->'input' as input,
      coalesce((select jsonb_agg(jsonb_build_object('key',s.step_key,'status',s.status,'error',s.error->>'message','output',s.output) order by s.step_key) from run_steps s where s.run_id=r.id),'[]') as steps
     from runs r where r.workflow_key='video.studio' order by r.created_at desc limit 20`,
    ),
  )
}
