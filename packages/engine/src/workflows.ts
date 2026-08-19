import { parseWorkflowSpec, type ProjectId, type WorkflowSpec } from '@contentos/core'
import type { Db } from '@contentos/db'

/**
 * Los workflows viven en la base de datos porque son datos, no código: cambiar
 * el pipeline de un proyecto no debe requerir un despliegue.
 *
 * `projectId` nulo publica un workflow global, disponible para todos. Es
 * operación de sistema (la política RLS impide crearlo desde un scope).
 */
export async function registerWorkflow(
  db: Db,
  spec: WorkflowSpec,
  projectId?: ProjectId,
): Promise<void> {
  parseWorkflowSpec(spec) // no se guarda un grafo inválido
  await db.withSystem((sql) =>
    sql.query(
      `insert into workflows (project_id, key, version, spec)
       values ($1, $2, $3, $4)
       on conflict (coalesce(project_id, '00000000-0000-0000-0000-000000000000'::uuid), key, version)
       do update set spec = excluded.spec, enabled = true`,
      [projectId ?? null, spec.key, spec.version, JSON.stringify(spec)],
    ),
  )
}

/**
 * Resuelve un workflow para un proyecto: gana la versión más alta suya, y si no
 * tiene ninguna, la más alta global. Así un proyecto puede sobrescribir un
 * pipeline compartido sin afectar a los demás.
 */
export async function loadWorkflow(
  db: Db,
  projectId: ProjectId,
  key: string,
): Promise<WorkflowSpec | null> {
  const row = await db.withProject(projectId, (sql) =>
    sql.maybeOne<{ spec: unknown }>(
      `select spec from workflows
        where key = $1 and enabled
        order by (project_id is not null) desc, version desc
        limit 1`,
      [key],
    ),
  )
  return row ? parseWorkflowSpec(row.spec) : null
}
