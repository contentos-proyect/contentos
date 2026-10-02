import 'server-only'
import type { ProjectId } from '@contentos/core'
import { upsertSchedule } from '@contentos/engine'
import {
  ALERTS_WORKFLOW,
  COMMENTS_WORKFLOW,
  COMPETITORS_WORKFLOW,
  CONTENT_WORKFLOW,
  LEARNING_WORKFLOW,
  LIBRARY_WORKFLOW,
  TRENDS_WORKFLOW,
  MAINTENANCE_WORKFLOW,
  PLAN_WORKFLOW,
  RESEARCH_WORKFLOW,
} from '@contentos/agents'
import { db } from './engine'
import { guardarConfig, leerConfig } from './config'
import { RITMO_AVISOS_S, RITMO_COMENTARIOS_S, ritmoDeInvestigacion } from './ritmos'

/**
 * El piloto automático.
 *
 * Vive en `lib` y no en `app/acciones.ts` porque lo encienden dos sitios que no
 * comparten módulo de servidor: el botón «encárgate» y GINO (los dos desde
 * `apps/web/app/acciones.ts`), y desde ahora también el asistente de creación
 * de proyectos (`apps/web/app/actions.ts`). Repetirlo sería la forma más
 * segura de que un día se editara uno y no el otro.
 */

/**
 * Enciende el piloto automático. Lo comparten el botón «encárgate», GINO y el
 * asistente de creación, para que pedirlo con una frase, pulsarlo o marcar la
 * casilla al crear el proyecto sean exactamente lo mismo.
 *
 * El plan y el aprendizaje ya NO dependen de que haya fuentes activas. Antes sí,
 * y con la única fuente del proyecto apagada, pulsar «encárgate» programaba el
 * mantenimiento y nada más: el plan no arrancaba nunca y nadie se enteraba. El
 * plan trabaja con la ficha de la marca y con lo ya investigado; las fuentes lo
 * alimentan, no lo habilitan. Lo único que sigue esperando a las fuentes es la
 * investigación, que sin ellas no tiene dónde mirar.
 *
 * `horizonteDias`, si se pasa, ES el horizonte con el que trabaja el plan a
 * partir de ahora: se guarda en la ficha (una revisión más, con su motivo) ANTES
 * de programar el ciclo, así que la programación 'plan' sale ya con el payload
 * correcto y Ajustes deja de contar una cosa distinta de la que el piloto usa.
 * Sin argumento, se respeta el horizonte que el proyecto ya tuviera.
 */
export async function encenderPiloto(
  projectId: ProjectId,
  actor: string,
  horizonteDias?: number,
  /**
   * Cuándo termina la campaña (fecha local `YYYY-MM-DD`), si la orden traía un
   * número de días concreto. `undefined` respeta lo que la ficha ya tuviera;
   * `null` la borra explícitamente (un «encárgate» sin fecha de fin).
   */
  finCampana?: string | null,
): Promise<{ hayFuentes: boolean; horizonteDias: number }> {
  const database = await db()
  let config = await leerConfig(projectId)

  const cambiaHorizonte =
    horizonteDias !== undefined && horizonteDias !== config.piloto.horizonteDias
  const cambiaFin = finCampana !== undefined && finCampana !== config.piloto.finCampana
  if (cambiaHorizonte || cambiaFin) {
    config = {
      ...config,
      piloto: {
        horizonteDias: horizonteDias ?? config.piloto.horizonteDias,
        finCampana: finCampana === undefined ? config.piloto.finCampana : finCampana,
      },
    }
    await guardarConfig(
      projectId,
      config,
      cambiaHorizonte
        ? `horizonte del plan a ${config.piloto.horizonteDias} día(s)`
        : 'fin de campaña',
      actor,
    )
  }

  const fuentes = await database.withProject(projectId, (sql) =>
    sql.one<{ n: string }>(`select count(*)::text as n from sources where enabled`),
  )
  const hayFuentes = Number(fuentes.n) > 0

  // Con suelo: la configuración por defecto pide 900 s, y a ese ritmo el reloj
  // agotaría sus 48 llamadas diarias a media tarde (`lib/ritmos`).
  const intervalo = ritmoDeInvestigacion(config.research.baseIntervalSeconds)

  await upsertSchedule(database, {
    projectId,
    key: 'mantenimiento',
    workflowKey: MAINTENANCE_WORKFLOW.key,
    intervalSeconds: 6 * 3600,
    jitterSeconds: 60,
    priority: 8,
  })
  // Los avisos al móvil: lo que se rompe o caduca, en dos horas y no en seis.
  // Cada hora serían 24 despertares más al día para el reloj, que tiene 48.
  await upsertSchedule(database, {
    projectId,
    key: 'avisos',
    workflowKey: ALERTS_WORKFLOW.key,
    intervalSeconds: RITMO_AVISOS_S,
    jitterSeconds: 120,
    priority: 2,
  })
  // La competencia, una vez al día. Sin cuentas en Ajustes o sin Meta, la
  // vuelta sale gratis y dice por qué no miró.
  await upsertSchedule(database, {
    projectId,
    key: 'competencia',
    workflowKey: COMPETITORS_WORKFLOW.key,
    intervalSeconds: 24 * 3600,
    jitterSeconds: 1800,
    priority: 7,
  })

  // La bandeja de comentarios: leer y proponer respuestas. Sin cuentas
  // conectadas la vuelta sale gratis; sin modelo, deja los comentarios para
  // contestarlos a mano. Contestar nunca va aquí: cada respuesta pide permiso.
  await upsertSchedule(database, {
    projectId,
    key: 'comentarios',
    workflowKey: COMMENTS_WORKFLOW.key,
    intervalSeconds: RITMO_COMENTARIOS_S,
    jitterSeconds: 300,
    priority: 5,
  })

  // Material libre para los vídeos, una vez por semana: unos pocos clips y
  // fotos que encajen con la marca. Cada vídeo busca además los suyos al
  // montarse; esto es para que la Biblioteca nunca esté vacía.
  await upsertSchedule(database, {
    projectId,
    key: 'biblioteca',
    workflowKey: LIBRARY_WORKFLOW.key,
    intervalSeconds: 7 * 24 * 3600,
    jitterSeconds: 3600,
    priority: 7,
  })

  await upsertSchedule(database, {
    projectId,
    key: 'tendencias',
    workflowKey: TRENDS_WORKFLOW.key,
    intervalSeconds: 24 * 3600,
    jitterSeconds: 1800,
    priority: 7,
  })
  if (hayFuentes) {
    await upsertSchedule(database, {
      projectId,
      key: 'investigacion',
      workflowKey: RESEARCH_WORKFLOW.key,
      intervalSeconds: intervalo,
      jitterSeconds: Math.min(60, Math.round(intervalo / 10)),
      priority: 5,
    })
  }
  {
    // El ciclo del PLAN es quien dirige la generación en modo autónomo: traza
    // el horizonte elegido, saca el hueco que toca, escribe su guion y sus
    // textos, y lo deja atado al calendario con su porqué. Dos veces al día
    // basta: incluso en el horizonte más corto —un día— la mayoría de vueltas
    // no tendrán nada que hacer y saldrán gratis.
    //
    // El payload es lo que hace que el horizonte de Ajustes llegue hasta
    // `plan.draft`: el motor mete `payload` en `ctx.input` de cada paso del
    // run (`packages/engine/src/scheduler.ts`), y `plan.draft` lo lee ANTES
    // que el `days: 30` fijo de `PLAN_WORKFLOW` (`packages/agents/src/plan/handlers.ts`).
    await upsertSchedule(database, {
      projectId,
      key: 'plan',
      workflowKey: PLAN_WORKFLOW.key,
      intervalSeconds: 12 * 3600,
      jitterSeconds: 600,
      priority: 6,
      payload: { days: config.piloto.horizonteDias },
    })
    // Y el redactor suelto se apaga, porque escribiría UNA PIEZA MÁS por vuelta
    // sobre los mismos hallazgos: el mismo gasto de modelo para algo que no
    // cuelga de ningún hueco ni tiene fecha. Se queda encendible a mano desde
    // Agentes, para quien quiera ideas fuera del plan.
    await upsertSchedule(database, {
      projectId,
      key: 'contenido',
      workflowKey: CONTENT_WORKFLOW.key,
      intervalSeconds: 6 * 3600,
      jitterSeconds: 600,
      priority: 6,
      enabled: false,
    })
    // Medir y aprender cierra el circuito: el analista es también quien adapta
    // el plan cuando lo medido contradice lo que el plan suponía. Sin esto, el
    // plan de los próximos treinta días sería el mismo que el de hace un mes.
    await upsertSchedule(database, {
      projectId,
      key: 'aprendizaje',
      workflowKey: LEARNING_WORKFLOW.key,
      intervalSeconds: 24 * 3600,
      jitterSeconds: 1800,
      priority: 7,
    })
  }

  await database.withProject(projectId, async (sql) => {
    await sql.query(
      `insert into events (project_id, kind, severity, actor, summary, data)
       values ($1, 'project.autopilot', 'info', $4, $2, $3)`,
      [
        projectId,
        hayFuentes
          ? 'Modo autónomo activado: investigación, plan y análisis en marcha'
          : 'Modo autónomo activado: plan y análisis en marcha; la investigación espera a que haya fuentes',
        JSON.stringify({ hayFuentes, intervalo, horizonteDias: config.piloto.horizonteDias }),
        actor,
      ],
    )
  })

  await guardarConfig(
    projectId,
    { ...config, research: { ...config.research, enabled: hayFuentes } },
    'modo autónomo activado',
    actor,
  )
  return { hayFuentes, horizonteDias: config.piloto.horizonteDias }
}

/**
 * Si el piloto está encendido: si la programación `plan` del proyecto existe
 * y está activa. No mira `mantenimiento` ni ninguna otra —esa sí se programa
 * sola en cuanto existe el proyecto (`actions.ts`)— y `plan` es la única que
 * de verdad distingue «este proyecto trabaja solo» de «este proyecto espera a
 * que alguien le pida cosas».
 */
export async function pilotoEncendido(projectId: ProjectId): Promise<boolean> {
  const database = await db()
  const fila = await database.withProject(projectId, (sql) =>
    sql.maybeOne<{ enabled: boolean }>(`select enabled from schedules where key = 'plan' limit 1`),
  )
  return fila?.enabled === true
}

/**
 * Si la investigación corre de verdad: la programación `investigacion`, que es
 * lo que el motor ejecuta. La ficha también guarda `research.enabled`, y las dos
 * se desincronizaron en producción: el 27/09/2026 la tarjeta decía «apagada»
 * con 228 hallazgos esa semana. La pantalla tiene que enseñar lo que pasa, no lo
 * que dice un campo que el motor no lee.
 */
export async function investigacionProgramada(projectId: ProjectId): Promise<boolean> {
  const database = await db()
  const fila = await database.withProject(projectId, (sql) =>
    sql.maybeOne<{ enabled: boolean }>(
      `select enabled from schedules where key = 'investigacion' limit 1`,
    ),
  )
  return fila?.enabled === true
}

/**
 * Cambia el horizonte de la programación `plan` sin tocar nada más suyo.
 *
 * A propósito NO pasa por `upsertSchedule`: esa función reescribe la fila
 * entera —intervalo, prioridad, `enabled`— y aquí solo hace falta el payload.
 * Si el proyecto nunca encendió el piloto no hay fila que actualizar y el
 * UPDATE no toca nada, que es justo lo que pide Ajustes («si existe la
 * programación, actualiza su payload»): no la crea, no enciende nada.
 */
export async function actualizarHorizontePlan(
  projectId: ProjectId,
  horizonteDias: number,
): Promise<void> {
  const database = await db()
  await database.withProject(projectId, (sql) =>
    sql.query(`update schedules set payload = $1 where key = 'plan'`, [
      JSON.stringify({ days: horizonteDias }),
    ]),
  )
}
