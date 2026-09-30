import type { ProjectId } from '@contentos/core'
import { cancelRejectedStep, resumeApprovedStep, tick } from '@contentos/engine'
import { cancelarEnviosDeEjecucion } from '@contentos/agents'
import { cerrarAvisoTelegram } from './avisos-telegram'
import { db, engineDeps, latido } from './engine'

/**
 * Decidir una aprobación, venga de donde venga: la bandeja de la web o un
 * botón de Telegram. Una sola función para las dos puertas, porque dos copias
 * de «qué significa rechazar» acaban diciendo cosas distintas.
 *
 * Aprobar es continuar; rechazar es deshacer lo que ya se había dejado
 * preparado mientras se esperaba la respuesta: el paso, la ejecución y —si era
 * un envío— las publicaciones escritas y el hueco del calendario que las
 * anunciaba.
 */

export type Decision = 'approved' | 'rejected'

export interface ResultadoDecision {
  /** `false` si ya estaba decidida (o caducada) cuando llegó esta decisión. */
  decidida: boolean
  /** El estado en que quedó: el nuevo si se decidió aquí, el que tenía si no. */
  estado: string | null
}

export async function decidirAprobacion(opts: {
  projectId: ProjectId
  approvalId: string
  decision: Decision
  nota?: string | null
  /** Quién decidió, para el registro: `user:alberto`, `telegram:alberto`… */
  quien: string
  /** Dónde, para el mensaje que cierra el aviso de Telegram. */
  desde: 'la web' | 'Telegram'
}): Promise<ResultadoDecision> {
  const { projectId, approvalId, decision, quien } = opts
  const nota = opts.nota?.trim() || null
  const database = await db()

  const hecha = await database.withProject(projectId, (sql) =>
    sql.maybeOne<{ id: string }>(
      `update approvals
          set status = $2, decided_at = now(), decided_by = $3, decision_note = $4
        where id = $1 and status = 'pending'
        returning id`,
      [approvalId, decision, quien, nota],
    ),
  )
  if (!hecha) {
    const actual = await database.withProject(projectId, (sql) =>
      sql.maybeOne<{ status: string }>(`select status from approvals where id = $1`, [approvalId]),
    )
    return { decidida: false, estado: actual?.status ?? null }
  }

  if (decision === 'approved') {
    await resumeApprovedStep(database, projectId, approvalId)
  } else {
    const runId = await cancelRejectedStep(database, projectId, approvalId)
    if (runId) {
      await database.withProject(projectId, async (sql) => {
        const descartados = await cancelarEnviosDeEjecucion(
          sql,
          runId,
          nota || `lo rechazaste desde ${opts.desde}`,
        )
        if (descartados > 0) {
          await sql.query(
            `insert into events (project_id, kind, severity, actor, summary)
             values ($1, 'publish.cancelled', 'info', $2, $3)`,
            [projectId, quien, `${descartados} envío(s) descartados al rechazar la aprobación`],
          )
        }
        // Si era la respuesta a un comentario, el comentario sale de la
        // bandeja de pendientes: rechazar es «a este no se contesta».
        await sql.query(
          `update comments
              set status = 'ignorado', error = jsonb_build_object('motivo', $2::text)
            where run_id = $1 and status in ('nuevo', 'propuesto')`,
          [runId, nota || `no se contestó: lo rechazaste desde ${opts.desde}`],
        )
      })
    }
  }

  // El mensaje de Telegram, si lo hubo, deja de ofrecer botones que ya no
  // deciden nada. Que falle no deshace la decisión: ya está tomada.
  await cerrarAvisoTelegram(approvalId, decision, opts.desde).catch((err) =>
    console.error('[telegram] no se pudo cerrar el aviso', err),
  )

  return { decidida: true, estado: decision }
}

/**
 * Tras aprobar, un latido corto: lo aprobado suele ser un envío y no tiene
 * sentido esperar al reloj para mandarlo.
 */
export async function empujarTrasAprobar(): Promise<void> {
  const deps = await engineDeps()
  await tick(deps, latido({ batch: 5, lanes: ['inline', 'heavy'], budgetMs: 20_000 }))
}
