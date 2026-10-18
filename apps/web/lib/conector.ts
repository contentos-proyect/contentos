import 'server-only'
import { timingSafeEqual } from 'node:crypto'
import type { Db } from '@contentos/db'
import type { ProjectId } from '@contentos/core'
import { createRunBatch } from '@contentos/engine'
import {
  PUBLICACION_MANUAL_WORKFLOW,
  validarPublicacionManual,
  comprobarPublicacionManual,
} from '@contentos/agents'

export const variableConector = (id: string) =>
  'CONTENTOS_CONNECTOR_' + id.replaceAll('-', '').toUpperCase()
export function autorizarConector(
  project: ProjectId,
  authorization: string | null,
  env: Record<string, string | undefined> = process.env,
) {
  const esperado = env[variableConector(project)],
    recibido = authorization?.startsWith('Bearer ') ? authorization.slice(7) : ''
  if (
    !esperado ||
    esperado.length < 32 ||
    Buffer.byteLength(recibido) !== Buffer.byteLength(esperado)
  )
    return false
  return timingSafeEqual(Buffer.from(recibido), Buffer.from(esperado))
}
export async function encargoConector(database: Db, project: ProjectId, key: string, raw: unknown) {
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(key))
    throw new Error('Se necesita una clave de idempotencia UUID')
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Encargo inválido')
  const pedido = validarPublicacionManual(raw as Record<string, unknown>)
  if (Date.parse(pedido.cuando) < Date.now() + 60_000)
    throw new Error('Elige una hora al menos un minuto en el futuro')
  // Validación de propiedad antes de encolar. El handler la repite al ejecutar.
  await database.withProject(project, (sql) => comprobarPublicacionManual(sql, pedido))
  return createRunBatch(database, [
    {
      projectId: project,
      spec: PUBLICACION_MANUAL_WORKFLOW,
      trigger: { type: 'manual', detail: { origin: 'untrusted', source: 'conector' } },
      input: pedido,
      idempotencyKey: `conector:${key}`,
    },
  ])
}
