'use server'

import { revalidatePath } from 'next/cache'
import { asProjectId, type JsonObject, type ProjectId, type WorkflowSpec } from '@contentos/core'
import {
  cancelRejectedStep,
  createRun,
  enEspera,
  estaEnPausa,
  pausarProyecto,
  pausarTodo,
  reanudarProyecto,
  resumeApprovedStep,
  tick,
  upsertSchedule,
} from '@contentos/engine'
import {
  cancelarEnviosDeEjecucion,
  ALERTS_WORKFLOW,
  COMPETITORS_WORKFLOW,
  CONTENT_WORKFLOW,
  CHANNELS_WORKFLOW,
  DRIVE_WORKFLOW,
  entender,
  esAccion,
  IMAGE_CARD_WORKFLOW,
  IMAGE_FORMAT_WORKFLOW,
  IMAGE_WORKFLOW,
  MAINTENANCE_WORKFLOW,
  RESEARCH_WORKFLOW,
  LEARNING_WORKFLOW,
  lienzosDelRotulo,
  MEDIA_STYLE_WORKFLOW,
  MEDIA_UNDERSTAND_WORKFLOW,
  nombreDeLienzo,
  PLAN_WORKFLOW,
  PUBLISH_WORKFLOW,
  suficiente,
  traducir,
  VIDEO_DIGEST_WORKFLOW,
  VIDEO_WORKFLOW,
  type Accion,
  type Intencion,
} from '@contentos/agents'
import { guardarObjeto, huellaDe } from '@contentos/db'
import { formatoDe, medirImagen } from '@contentos/media'
import { exigirSesion } from '../lib/auth'
import { db, engineDeps, latido, modelRouter } from '../lib/engine'
import { aLista, guardarConfig, leerConfig, type ProjectConfig } from '../lib/config'
import { aTurno, describirAccion, noEntiendo, responderLectura, type Respuesta } from '../lib/gino'
import { hace } from '../lib/formato'
import { RITMO_AVISOS_S, ritmoDeInvestigacion } from '../lib/ritmos'
import { findProjectBySlug, ultimaImagenOriginal, ultimoGuionMontable } from '../lib/queries'
import { revisar, tamano, type ResultadoSubida } from '../lib/subida'

/**
 * Las acciones del producto.
 *
 * Todas reciben un `projectId` por formulario y lo primero que hacen es
 * convertirlo con `asProjectId`, que valida. Ninguna acepta un identificador
 * que venga de otro sitio, y ninguna acepta un slug: el aislamiento se sostiene
 * porque el id viaja explícito y validado, no porque nadie se equivoque.
 */

function idDe(formData: FormData) {
  const bruto = String(formData.get('projectId') ?? '')
  if (!bruto) throw new Error('falta el proyecto')
  return asProjectId(bruto)
}

/** Drena la cola ahora mismo. En producción lo hace el reloj de la base, solo si hay trabajo. */
export async function trabajarProyectoAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const deps = await engineDeps()
  await tick(deps, latido({ batch: 10, lanes: ['inline', 'heavy'], budgetMs: 25_000 }))
  revalidatePath('/', 'layout')
  void formData
}

/**
 * El modo «encárgate de esto».
 *
 * Enciende TODOS los ciclos recurrentes que el proyecto puede ejecutar, y
 * deliberadamente **no toca los permisos**. Si publicar está en «pide permiso»,
 * sigue pidiéndolo: este botón dice «trabaja sin que yo te empuje», no «haz lo
 * que quieras». Confundir las dos cosas convertiría un botón cómodo en la
 * forma más rápida de que algo salga a internet sin querer.
 *
 * Lo que enciende depende de lo que el proyecto tenga: sin fuentes no programa
 * investigación, porque un ciclo que no puede encontrar nada solo genera ruido
 * en el registro.
 *
 * El publicador no aparece aquí y no es un olvido. No se le pone horario: correr
 * cada seis horas «por si hay algo» crearía una aprobación vacía cada vuelta,
 * porque la puerta se abre ANTES de mirar si hay algo que enviar. Quien lo lanza
 * es el ciclo del plan, una vez por pieza terminada y solo si hay canal y vídeo
 * (`plan.propose`). El resultado es el que se pedía: lo que el sistema termina
 * aparece en la bandeja sin que nadie entre a buscarlo, y sigue sin salir nada
 * hasta que alguien lo aprueba.
 */
export async function encargateAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const projectId = idDe(formData)
  const slug = String(formData.get('slug') ?? '')
  await encenderPiloto(projectId, 'user:alberto')
  revalidatePath(`/projects/${slug}`, 'layout')
}

/**
 * Enciende el piloto automático. Lo comparten el botón «encárgate» y GINO,
 * para que pedirlo con una frase y pulsarlo sean exactamente lo mismo.
 *
 * El plan y el aprendizaje ya NO dependen de que haya fuentes activas. Antes sí,
 * y con la única fuente del proyecto apagada, pulsar «encárgate» programaba el
 * mantenimiento y nada más: el plan no arrancaba nunca y nadie se enteraba. El
 * plan trabaja con la ficha de la marca y con lo ya investigado; las fuentes lo
 * alimentan, no lo habilitan. Lo único que sigue esperando a las fuentes es la
 * investigación, que sin ellas no tiene dónde mirar.
 */
async function encenderPiloto(
  projectId: ProjectId,
  actor: string,
): Promise<{ hayFuentes: boolean }> {
  const database = await db()
  const config = await leerConfig(projectId)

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
    // los treinta días, saca el hueco que toca, escribe su guion y sus textos, y
    // lo deja atado al calendario con su porqué. Dos veces al día basta: en
    // treinta días hay trece huecos, así que la mayoría de vueltas no tendrán
    // nada que hacer y saldrán gratis.
    await upsertSchedule(database, {
      projectId,
      key: 'plan',
      workflowKey: PLAN_WORKFLOW.key,
      intervalSeconds: 12 * 3600,
      jitterSeconds: 600,
      priority: 6,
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
          ? 'Modo autónomo activado: investigación, plan de treinta días y análisis en marcha'
          : 'Modo autónomo activado: plan de treinta días y análisis en marcha; la investigación espera a que haya fuentes',
        JSON.stringify({ hayFuentes, intervalo }),
        actor,
      ],
    )
  })

  await guardarConfig(
    projectId,
    { ...config, research: { ...config.research, enabled: hayFuentes } },
    'modo autónomo activado',
  )
  return { hayFuentes }
}

// ---------------------------------------------------------------------------
// El freno de mano
// ---------------------------------------------------------------------------

/**
 * Para el proyecto entero.
 *
 * Es el contrario exacto de «encárgate»: un interruptor, no una lista de
 * ajustes que haya que recordar dejar como estaban. Y lo importante es lo que
 * NO hace: no cancela nada. Lo que esté a medias termina, lo encolado se queda
 * esperando en la cola y los horarios vencidos no se reprograman, así que al
 * reanudar cada ciclo dispara una vez y el proyecto sigue donde estaba.
 *
 * Un botón de pánico que rompiera trabajo a medias no se pulsaría el día que
 * hace falta, que es justo cuando no hay tiempo de pensar si es seguro.
 */
export async function pausarProyectoAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const projectId = idDe(formData)
  const motivo = String(formData.get('motivo') ?? '').trim()
  const database = await db()
  await pausarProyecto(database, projectId, { motivo: motivo || undefined })
  // El punto de la navegación también cambia de color, y vive en el layout
  // raíz: por eso se revalida desde la raíz y no solo el proyecto.
  revalidatePath('/', 'layout')
}

/** Lo vuelve a poner en marcha. Lo que esperaba en la cola sigue su camino. */
export async function reanudarProyectoAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const projectId = idDe(formData)
  const database = await db()
  await reanudarProyecto(database, projectId)

  // Y se le da un empujón ahora mismo en vez de esperar al reloj: quien
  // reanuda está delante de la pantalla esperando ver que vuelve a moverse.
  const deps = await engineDeps()
  await tick(deps, latido({ batch: 10, lanes: ['inline', 'heavy'], budgetMs: 25_000 }))
  revalidatePath('/', 'layout')
}

/**
 * Para TODOS los proyectos de golpe.
 *
 * La parada de emergencia: se pulsa cuando algo va mal y no hay tiempo de
 * averiguar qué proyecto lo está haciendo. Deja en paz a los que ya estaban
 * parados, y no existe un «reanudar todo» a juego a propósito: si se hubiera
 * parado todo por un susto, un botón que lo revive junto reviviría también lo
 * que llevaba una semana parado por otra razón. Volver se hace proyecto a
 * proyecto, que es cuando ya hay tiempo de mirar.
 */
export async function pararTodoAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const motivo = String(formData.get('motivo') ?? '').trim()
  const database = await db()
  await pausarTodo(database, { motivo: motivo || 'parada de emergencia' })
  revalidatePath('/', 'layout')
}

/** Enciende o apaga un ciclo recurrente. */
export async function agenteAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const projectId = idDe(formData)
  const slug = String(formData.get('slug') ?? '')
  const key = String(formData.get('key') ?? '')
  const workflowKey = String(formData.get('workflowKey') ?? '')
  const intervalo = Number(formData.get('interval') ?? 0)

  const WORKFLOWS: Record<string, string> = {
    [RESEARCH_WORKFLOW.key]: RESEARCH_WORKFLOW.key,
    [CONTENT_WORKFLOW.key]: CONTENT_WORKFLOW.key,
    [VIDEO_DIGEST_WORKFLOW.key]: VIDEO_DIGEST_WORKFLOW.key,
    [MAINTENANCE_WORKFLOW.key]: MAINTENANCE_WORKFLOW.key,
    [LEARNING_WORKFLOW.key]: LEARNING_WORKFLOW.key,
    [PLAN_WORKFLOW.key]: PLAN_WORKFLOW.key,
  }
  // Lista blanca: el formulario no puede pedir que se programe cualquier cosa.
  if (!key || !WORKFLOWS[workflowKey]) return

  const database = await db()
  await upsertSchedule(database, {
    projectId,
    key,
    workflowKey,
    intervalSeconds: intervalo > 0 ? intervalo : 3600,
    jitterSeconds: intervalo > 0 ? Math.min(120, Math.round(intervalo / 10)) : 0,
    priority: 5,
    enabled: intervalo > 0,
  })

  // La investigación además se refleja en la ficha, porque otras pantallas
  // preguntan por ella y no deben tener que deducirla de la tabla de horarios.
  if (workflowKey === RESEARCH_WORKFLOW.key) {
    const config = await leerConfig(projectId)
    await guardarConfig(
      projectId,
      {
        ...config,
        research: { enabled: intervalo > 0, baseIntervalSeconds: intervalo || 3 * 3600 },
      },
      intervalo > 0
        ? `investigación cada ${Math.round(intervalo / 60)} min`
        : 'investigación apagada',
    )
  }

  revalidatePath(`/projects/${slug}`, 'layout')
}

/** Guarda la ficha completa del proyecto. */
export async function guardarAjustesAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const projectId = idDe(formData)
  const slug = String(formData.get('slug') ?? '')
  const anterior = await leerConfig(projectId)
  const txt = (k: string) => String(formData.get(k) ?? '').trim()
  const num = (k: string, def: number) => {
    const v = Number(formData.get(k))
    return Number.isFinite(v) && v >= 0 ? v : def
  }

  const autonomy: Record<string, number> = { ...anterior.autonomy }
  for (const clave of ['READ', 'WRITE', 'PUBLISH']) {
    const v = Number(formData.get(`autonomy.${clave}`))
    if (Number.isFinite(v) && v >= 0 && v <= 3) autonomy[clave] = v
  }

  const config: ProjectConfig = {
    identity: {
      name: txt('name') || anterior.identity.name,
      type: txt('type') || anterior.identity.type,
      description: txt('description'),
      goals: txt('goals'),
      audience: txt('audience'),
      market: txt('market'),
      lang: txt('lang') || 'español',
    },
    brand: {
      logoUrl: txt('logoUrl'),
      colors: aLista(formData.get('colors')),
      visualStyle: txt('visualStyle'),
      tone: txt('tone'),
    },
    content: {
      topics: aLista(formData.get('topics')),
      bannedTopics: aLista(formData.get('bannedTopics')),
      references: aLista(formData.get('references')),
    },
    voice: {
      forbidden: aLista(formData.get('forbidden')),
      maxHookChars: num('maxHookChars', anterior.voice.maxHookChars),
      lang: txt('lang') || 'español',
    },
    research: anterior.research,
    autonomy,
  }

  await guardarConfig(projectId, config, txt('motivo') || 'cambio manual desde la interfaz')

  const database = await db()
  await database.withProject(projectId, (sql) =>
    sql.query(
      `insert into events (project_id, kind, severity, actor, summary)
       values ($1, 'project.config_changed', 'info', 'user:alberto', 'Ficha del proyecto actualizada')`,
      [projectId],
    ),
  )

  revalidatePath(`/projects/${slug}`, 'layout')
}

/** Fija el límite de gasto mensual del proyecto. */
export async function guardarPresupuestoAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const projectId = idDe(formData)
  const slug = String(formData.get('slug') ?? '')
  const euros = Number(formData.get('limitEuros') ?? 0)
  const cents = Number.isFinite(euros) && euros >= 0 ? Math.round(euros * 100) : 0

  const database = await db()
  await database.withProject(projectId, (sql) =>
    sql.query(
      `insert into budgets (project_id, limit_cents, policy) values ($1, $2, $3)
       on conflict (project_id) do update set limit_cents = excluded.limit_cents`,
      [
        projectId,
        cents,
        JSON.stringify({ thresholds: { '80': 'notify', '90': 'pause', '100': 'stop' } }),
      ],
    ),
  )
  revalidatePath(`/projects/${slug}`, 'layout')
}

/**
 * Lanza un ciclo AHORA, sin esperar al reloj.
 *
 * Es el equivalente a "hazlo ya". La clave de idempotencia lleva la marca de
 * tiempo a propósito: pulsar dos veces debe encolar dos ejecuciones, porque el
 * usuario lo está pidiendo dos veces. Lo que no puede duplicarse es el trabajo
 * automático, y ese va por otra clave.
 */
async function lanzarCiclo(
  formData: FormData,
  spec: { key: string; version: number; steps: unknown[] },
  etiqueta: string,
): Promise<void> {
  const projectId = idDe(formData)
  const slug = String(formData.get('slug') ?? '')
  const database = await db()

  await createRun(database, {
    projectId,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    spec: spec as any,
    trigger: { type: 'manual', detail: { origin: 'user' } },
    idempotencyKey: `${etiqueta}:manual:${Date.now()}`,
  })

  const deps = await engineDeps()
  await tick(deps, latido({ batch: 10, lanes: ['inline', 'heavy'], budgetMs: 25_000 }))
  revalidatePath(`/projects/${slug}`, 'layout')
}

export async function crearContenidoAction(formData: FormData): Promise<void> {
  await exigirSesion()
  await lanzarCiclo(formData, CONTENT_WORKFLOW, 'contenido')
}

/**
 * Traza el plan de treinta días y adelanta el hueco que toca.
 *
 * Es el mismo botón antes y después de haber plan, y no por pereza: `plan.draft`
 * es idempotente —si ya hay uno vigente no lo toca ni gasta modelo— así que
 * pulsarlo con plan hecho significa «sigue con lo siguiente» sin que haya que
 * ofrecer dos botones que el usuario tendría que saber distinguir.
 */
export async function planificarAction(formData: FormData): Promise<void> {
  await exigirSesion()
  await lanzarCiclo(formData, PLAN_WORKFLOW, 'plan')
}

export async function crearVideoAction(formData: FormData): Promise<void> {
  await exigirSesion()
  await lanzarCiclo(formData, VIDEO_DIGEST_WORKFLOW, 'video')
}

export async function publicarAction(formData: FormData): Promise<void> {
  await exigirSesion()
  await lanzarCiclo(formData, PUBLISH_WORKFLOW, 'publicacion')
}

/**
 * Sube un archivo desde el navegador y lo deja en la biblioteca.
 *
 * Tres decisiones, en orden de importancia:
 *
 * 1 · **Primero se guarda, después se procesa.** La fila de `assets` y los
 *     bytes en el almacén se escriben en la misma transacción, y solo entonces
 *     se encola el ciclo que sonda y transcribe. Al revés —encolar y que el
 *     paso cree la fila— un fallo de FFmpeg se llevaría por delante el archivo
 *     que alguien acaba de subir, y eso es imperdonable: los bytes ya estaban
 *     aquí.
 *
 * 2 · **A una imagen se le miran los bytes, no la extensión.** Guardarla con el
 *     tipo equivocado no daría error: daría una imagen que no se ve nunca,
 *     porque la ruta que sirve el almacén manda `nosniff` y hace bien.
 *
 * 3 · **Repetir una subida no duplica nada.** La clave del objeto es el hash del
 *     contenido y `assets` es única por checksum, así que volver a subir el
 *     mismo archivo lo dice y no gasta ni espacio ni un análisis nuevo.
 *
 * El techo es el del almacén: 8 MB. Un vídeo largo no cabe y para eso sigue
 * estando la ingesta por ruta, que no mueve el archivo de donde está.
 */
export async function subirArchivoAction(
  _previo: ResultadoSubida | null,
  formData: FormData,
): Promise<ResultadoSubida> {
  await exigirSesion()
  const projectId = idDe(formData)
  const slug = String(formData.get('slug') ?? '')
  const archivo = formData.get('archivo')
  if (!(archivo instanceof File) || archivo.size === 0) {
    return { ok: false, mensaje: 'No elegiste ningún archivo.' }
  }

  const veredicto = revisar(archivo.name, archivo.type, archivo.size)
  if (!veredicto.ok) return { ok: false, mensaje: veredicto.motivo }
  const { tipo, nombre } = veredicto

  const bytes = new Uint8Array(await archivo.arrayBuffer())
  const firma = tipo.kind === 'image' ? formatoDe(bytes) : null
  if (tipo.kind === 'image' && !firma) {
    return {
      ok: false,
      mensaje:
        `«${nombre}» tiene nombre de imagen, pero sus bytes no son ninguna imagen que ` +
        `sepa leer. Si viene de una captura rara, vuelve a exportarlo como PNG o JPG.`,
    }
  }
  const mimeType = firma ?? tipo.mime
  const medidas = firma ? medirImagen(bytes, mimeType) : null

  const database = await db()
  const guardado = await database.withProject(projectId, async (sql) => {
    const objeto = await guardarObjeto(sql, projectId, {
      body: bytes,
      mimeType,
      carpeta: tipo.carpeta,
      origin: 'upload',
    })
    // `on conflict` sobre el checksum: si este contenido ya estaba —ingerido por
    // ruta, por ejemplo— no se crea un activo gemelo; se le añade la clave del
    // almacén, que es lo único nuevo que trae esta subida.
    const fila = await sql.one<{ id: string }>(
      `insert into assets
         (project_id, kind, origin, storage_key, filename, bytes, checksum, width, height, status)
       values ($1,$2,'upload',$3,$4,$5,$6,$7,$8,$9)
       on conflict (project_id, checksum) do update
          set storage_key = coalesce(assets.storage_key, excluded.storage_key),
              filename = coalesce(assets.filename, excluded.filename)
       returning id`,
      [
        projectId,
        tipo.kind,
        objeto.key,
        nombre,
        objeto.bytes,
        Buffer.from(huellaDe(bytes), 'hex'),
        medidas?.width ?? null,
        medidas?.height ?? null,
        // Una imagen o un documento ya están listos al llegar. Un medio no: le
        // falta la sonda, y decir 'ready' antes sería mentir en la lista.
        tipo.kind === 'image' || tipo.kind === 'document' ? 'ready' : 'registered',
      ],
    )
    await sql.query(
      `insert into events (project_id, kind, severity, actor, summary, subject_type, subject_id, data)
       values ($1, 'asset.uploaded', 'info', 'user:alberto', $2, 'asset', $3, $4)`,
      [
        projectId,
        `Subido "${nombre}" (${tamano(objeto.bytes)})${objeto.nuevo ? '' : ', que ya estaba'}`,
        fila.id,
        JSON.stringify({ key: objeto.key, mimeType, nuevo: objeto.nuevo }),
      ],
    )
    return { assetId: fila.id, objeto }
  })

  const esMedio = tipo.kind === 'audio' || tipo.kind === 'video'
  if (esMedio) {
    await createRun(database, {
      projectId,
      spec: {
        ...MEDIA_UNDERSTAND_WORKFLOW,
        steps: MEDIA_UNDERSTAND_WORKFLOW.steps.map((paso) =>
          paso.key === 'ingest' ? { ...paso, with: { assetId: guardado.assetId } } : paso,
        ),
      },
      trigger: { type: 'manual', detail: { origin: 'user' } },
      idempotencyKey: `medios:${guardado.objeto.key}`,
    })
    const deps = await engineDeps()
    await tick(deps, latido({ batch: 5, lanes: ['inline', 'heavy'], budgetMs: 25_000 }))
  }
  // Una imagen propia enseña cómo se ve la marca. Se mira en su propia
  // ejecución, que el reloj recoge en unos minutos: la subida no espera al
  // modelo de visión.
  if (tipo.kind === 'image' && guardado.objeto.nuevo) {
    await createRun(database, {
      projectId,
      spec: MEDIA_STYLE_WORKFLOW,
      trigger: { type: 'manual', detail: { origin: 'user' } },
      input: { assetId: guardado.assetId },
      idempotencyKey: `media.style:${guardado.assetId}`,
    })
  }

  revalidatePath(`/projects/${slug}`, 'layout')

  if (!guardado.objeto.nuevo) {
    return {
      ok: true,
      mensaje: `«${nombre}» ya estaba en la biblioteca: es el mismo contenido, así que no se ha guardado otra vez.`,
    }
  }
  return {
    ok: true,
    mensaje: esMedio
      ? `«${nombre}» guardado (${tamano(guardado.objeto.bytes)}). Se está sondando y transcribiendo: la lista de abajo lo irá contando.`
      : `«${nombre}» guardado (${tamano(guardado.objeto.bytes)}).`,
  }
}

/**
 * Ingiere un vídeo por ruta de archivo.
 *
 * Sigue existiendo después de que haya subida desde el navegador, y no por
 * inercia: el almacén admite 8 MB por archivo y un vídeo de verdad no cabe.
 * Por aquí el archivo NO viaja —se procesa donde está—, así que es el único
 * camino para lo grande. A cambio exige que el archivo esté en la máquina que
 * ejecuta el trabajo, y la pantalla lo dice.
 */
export async function ingerirVideoAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const projectId = idDe(formData)
  const slug = String(formData.get('slug') ?? '')
  const filePath = String(formData.get('filePath') ?? '').trim()
  if (!filePath) return

  const database = await db()
  await createRun(database, {
    projectId,
    spec: {
      ...MEDIA_UNDERSTAND_WORKFLOW,
      steps: MEDIA_UNDERSTAND_WORKFLOW.steps.map((paso) =>
        paso.key === 'ingest' ? { ...paso, with: { filePath } } : paso,
      ),
    },
    trigger: { type: 'manual', detail: { origin: 'user' } },
    idempotencyKey: `medios:${filePath}`,
  })

  const deps = await engineDeps()
  await tick(deps, latido({ batch: 5, lanes: ['inline', 'heavy'], budgetMs: 25_000 }))
  revalidatePath(`/projects/${slug}`, 'layout')
}

/**
 * Genera una imagen a partir de una frase.
 *
 * Dos detalles que importan:
 *
 * `idempotencyKey` lleva el prompt: pulsar dos veces el mismo botón con el
 * mismo texto no encola dos generaciones. Para pedir variantes de lo mismo
 * está `n`, que es una sola ejecución y una sola cuota contada.
 *
 * Se hace `tick` inmediato porque quien pide una imagen está delante de la
 * pantalla. Esto NO salta la parada: si el proyecto está en pausa, el trabajo
 * se queda encolado y el aviso de arriba ya explica por qué.
 */
export async function generarImagenAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const projectId = idDe(formData)
  const slug = String(formData.get('slug') ?? '')
  const prompt = String(formData.get('prompt') ?? '').trim()
  if (!prompt) return
  const cuantas = Math.max(1, Math.min(4, Number(formData.get('n') ?? 1) || 1))

  const database = await db()
  await createRun(database, {
    projectId,
    spec: {
      ...IMAGE_WORKFLOW,
      steps: IMAGE_WORKFLOW.steps.map((paso) =>
        paso.key === 'image' ? { ...paso, with: { prompt, n: cuantas } } : paso,
      ),
    },
    trigger: { type: 'manual', detail: { origin: 'user' } },
    idempotencyKey: `imagen:${prompt.slice(0, 180)}:${cuantas}`,
  })

  const deps = await engineDeps()
  await tick(deps, latido({ batch: 5, lanes: ['inline'], budgetMs: 25_000 }))
  revalidatePath(`/projects/${slug}`, 'layout')
}

/**
 * Adapta una imagen al lienzo de otra plataforma.
 *
 * Es el botón más barato de toda la aplicación: no gasta cuota, no llama a
 * nadie y no necesita ninguna clave. Por eso no lleva confirmación ni aviso de
 * coste —no hay nada que avisar— y por eso puede pulsarse las veces que haga
 * falta: si la derivada ya existe, el paso la encuentra y no vuelve a codificar.
 *
 * `idempotencyKey` lleva el activo, el formato y el ajuste: pulsar dos veces lo
 * mismo no encola dos ejecuciones, pero pedir el cuadrado después del vertical
 * sí es otra cosa distinta y encola.
 *
 * El carril es el pesado porque hace falta el binario de FFmpeg, que en una
 * función serverless no existe. Es el mismo camino que ya recorre la ingesta de
 * un vídeo.
 */
export async function adaptarImagenAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const projectId = idDe(formData)
  const slug = String(formData.get('slug') ?? '')
  const assetId = String(formData.get('assetId') ?? '').trim()
  const formato = String(formData.get('formato') ?? '').trim()
  const ajuste = String(formData.get('ajuste') ?? 'auto').trim()
  if (!assetId || !formato) return

  const database = await db()
  await createRun(database, {
    projectId,
    spec: {
      ...IMAGE_FORMAT_WORKFLOW,
      steps: IMAGE_FORMAT_WORKFLOW.steps.map((paso) => ({
        ...paso,
        with: { assetId, formats: [formato], ajuste },
      })),
    },
    trigger: { type: 'manual', detail: { origin: 'user' } },
    idempotencyKey: `lienzo:${assetId}:${formato}:${ajuste}`,
  })

  const deps = await engineDeps()
  await tick(deps, latido({ batch: 5, lanes: ['inline', 'heavy'], budgetMs: 25_000 }))
  revalidatePath(`/projects/${slug}`, 'layout')
}

/**
 * Compone un titular encima de una imagen.
 *
 * Cuesta lo mismo que adaptar —cero— y va por el mismo carril pesado, porque es
 * el mismo binario: encaja la foto en el lienzo y escribe un fotograma con el
 * texto por el camino de los subtítulos.
 *
 * La clave de idempotencia lleva el titular dentro, y ahí está la diferencia con
 * `adaptarImagenAction`: pulsar dos veces con el mismo texto no encola dos
 * ejecuciones, pero cambiar una palabra sí es otro rótulo y tiene que encolar.
 */
export async function rotularImagenAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const projectId = idDe(formData)
  const slug = String(formData.get('slug') ?? '')
  const assetId = String(formData.get('assetId') ?? '').trim()
  const titulo = String(formData.get('titulo') ?? '').trim()
  const subtitulo = String(formData.get('subtitulo') ?? '').trim()
  const formato = String(formData.get('formato') ?? '9:16').trim()
  if (!titulo) return

  const database = await db()
  await createRun(database, {
    projectId,
    spec: {
      ...IMAGE_CARD_WORKFLOW,
      steps: IMAGE_CARD_WORKFLOW.steps.map((paso) => ({
        ...paso,
        with: {
          ...(assetId ? { assetId } : {}),
          titulo,
          ...(subtitulo ? { subtitulo } : {}),
          formats: [formato],
        },
      })),
    },
    trigger: { type: 'manual', detail: { origin: 'user' } },
    idempotencyKey: `rotulo:${assetId || 'sin-fondo'}:${formato}:${titulo.slice(0, 140)}`,
  })

  const deps = await engineDeps()
  await tick(deps, latido({ batch: 5, lanes: ['inline', 'heavy'], budgetMs: 25_000 }))
  revalidatePath(`/projects/${slug}`, 'layout')
}

/**
 * Conecta el canal de ensayo.
 *
 * Es el único destino que se puede dar de alta sin salir de la aplicación,
 * porque es el único que no representa una cuenta de nadie. Los demás exigen
 * que Alberto autorice en el sitio de la plataforma, y eso no se puede
 * simular sin mentir.
 */
export async function conectarEnsayoAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const projectId = idDe(formData)
  const slug = String(formData.get('slug') ?? '')
  const database = await db()

  await database.withProject(projectId, async (sql) => {
    await sql.query(
      `insert into channels (project_id, platform, external_account_id, handle, display_name, verified_at)
       values ($1, 'dry-run', 'dry-run-account', '@ensayo', 'Canal de ensayo', now())
       on conflict (project_id, platform, external_account_id) do nothing`,
      [projectId],
    )
    await sql.query(
      `insert into events (project_id, kind, severity, actor, summary)
       values ($1, 'channel.connected', 'info', 'user:alberto',
               'Canal de ensayo activado: el circuito de publicación se puede probar entero')`,
      [projectId],
    )
  })

  revalidatePath(`/projects/${slug}`, 'layout')
}

/**
 * Decide una aprobación y cierra el paso en el mismo gesto, diga lo que diga.
 *
 * Se llama a `resumeApprovedStep` / `cancelRejectedStep` aquí aunque el latido
 * también los barra: así el efecto es inmediato al pulsar, en vez de tardar
 * hasta un minuto. El barrido sigue existiendo como red por si esta llamada se
 * cae a mitad.
 *
 * El no cuesta más trabajo que el sí, y por eso antes no estaba hecho. Aprobar
 * es continuar; rechazar es deshacer lo que ya se había dejado preparado
 * mientras se esperaba la respuesta: el paso, la ejecución y —si era un envío—
 * las publicaciones escritas y el hueco del calendario que las anunciaba.
 */
export async function decidirAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const projectId = idDe(formData)
  const id = String(formData.get('approvalId') ?? '')
  const decision = String(formData.get('decision') ?? '')
  const nota = String(formData.get('nota') ?? '').trim()
  if (!id || !['approved', 'rejected'].includes(decision)) return

  const database = await db()
  await database.withProject(projectId, (sql) =>
    sql.query(
      `update approvals
          set status = $2, decided_at = now(), decided_by = 'user:alberto', decision_note = $3
        where id = $1 and status = 'pending'`,
      [id, decision, nota || null],
    ),
  )

  if (decision === 'approved') {
    await resumeApprovedStep(database, projectId, id)
    const deps = await engineDeps()
    await tick(deps, latido({ batch: 5, lanes: ['inline', 'heavy'], budgetMs: 20_000 }))
  } else {
    const runId = await cancelRejectedStep(database, projectId, id)
    if (runId) {
      await database.withProject(projectId, async (sql) => {
        const descartados = await cancelarEnviosDeEjecucion(
          sql,
          runId,
          nota || 'lo rechazaste desde la bandeja',
        )
        if (descartados > 0) {
          await sql.query(
            `insert into events (project_id, kind, severity, actor, summary)
             values ($1, 'publish.cancelled', 'info', 'user:alberto', $2)`,
            [projectId, `${descartados} envío(s) descartados al rechazar la aprobación`],
          )
        }
      })
    }
  }

  revalidatePath('/', 'layout')
}

// ---------------------------------------------------------------------------
// Decidir sobre lo que el sistema propone
// ---------------------------------------------------------------------------

/**
 * Aprueba o descarta una idea.
 *
 * Aprobar una idea NO escribe el guion: son dos decisiones distintas y se
 * toman en momentos distintos. Marcarla como aprobada es decirle al redactor
 * "de estas, esta"; el guion se escribe cuando toque, con el ciclo normal o a
 * mano. Juntarlas obligaría a esperar delante de la pantalla cada vez.
 */
export async function decidirIdeaAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const projectId = idDe(formData)
  const slug = String(formData.get('slug') ?? '')
  const ideaId = String(formData.get('ideaId') ?? '')
  const decision = String(formData.get('decision') ?? '')
  if (!ideaId || !['approved', 'rejected', 'proposed'].includes(decision)) return

  const database = await db()
  await database.withProject(projectId, (sql) =>
    sql.query(`update content_ideas set status = $2 where id = $1`, [ideaId, decision]),
  )
  revalidatePath(`/projects/${slug}`, 'layout')
}

/** Aprueba o rechaza un guion ya escrito. */
export async function decidirGuionAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const projectId = idDe(formData)
  const slug = String(formData.get('slug') ?? '')
  const scriptId = String(formData.get('scriptId') ?? '')
  const decision = String(formData.get('decision') ?? '')
  if (!scriptId || !['approved', 'rejected', 'draft'].includes(decision)) return

  const database = await db()
  await database.withProject(projectId, async (sql) => {
    // Un guion RECHAZADO POR LOS GUARDARRAÍLES no se puede aprobar a mano desde
    // aquí. Si se pudiera, el guardarraíl sería una sugerencia — y el que
    // existe comprueba que ninguna cifra del guion esté inventada.
    const actual = await sql.maybeOne<{ status: string }>(
      `select status from scripts where id = $1`,
      [scriptId],
    )
    if (!actual) return
    if (actual.status === 'rejected' && decision === 'approved') return

    await sql.query(`update scripts set status = $2 where id = $1`, [scriptId, decision])
  })
  revalidatePath(`/projects/${slug}`, 'layout')
}

/** Escribe el guion de una idea concreta, ahora. */
export async function escribirDesdeIdeaAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const projectId = idDe(formData)
  const slug = String(formData.get('slug') ?? '')
  const ideaId = String(formData.get('ideaId') ?? '')
  if (!ideaId) return

  const database = await db()
  await createRun(database, {
    projectId,
    spec: {
      ...CONTENT_WORKFLOW,
      // Se salta el paso de proponer ideas: ya hay una elegida. Volver a
      // proponer gastaría cuota de modelo para ignorar el resultado.
      steps: CONTENT_WORKFLOW.steps
        .filter((p) => p.key !== 'ideas')
        .map((p) =>
          p.key === 'script' ? { ...p, needs: [], with: { ...(p.with ?? {}), ideaId } } : p,
        ),
    },
    trigger: { type: 'manual', detail: { origin: 'user' } },
    idempotencyKey: `guion:${ideaId}:${Date.now()}`,
  })

  const deps = await engineDeps()
  await tick(deps, latido({ batch: 8, lanes: ['inline', 'heavy'], budgetMs: 25_000 }))
  revalidatePath(`/projects/${slug}`, 'layout')
}

// ---------------------------------------------------------------------------
// Programar
// ---------------------------------------------------------------------------

/**
 * Fija cuándo sale una publicación.
 *
 * Una fecha en el pasado se trata como "ahora": el motor ya filtra por
 * `scheduled_for <= now()`, así que no hace falta un caso especial y no
 * conviene inventarse uno que discrepe.
 */
export async function programarAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const projectId = idDe(formData)
  const slug = String(formData.get('slug') ?? '')
  const id = String(formData.get('publicationId') ?? '')
  const cuando = String(formData.get('cuando') ?? '').trim()
  if (!id) return

  const fecha = cuando ? new Date(cuando) : null
  if (cuando && Number.isNaN(fecha?.getTime())) return

  const database = await db()
  await database.withProject(projectId, (sql) =>
    sql.query(
      `update publications set scheduled_for = $2
        where id = $1 and state in ('planned', 'approved')`,
      [id, fecha],
    ),
  )
  revalidatePath(`/projects/${slug}`, 'layout')
}

/** Cancela un envío que todavía no ha salido. */
export async function cancelarPublicacionAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const projectId = idDe(formData)
  const slug = String(formData.get('slug') ?? '')
  const id = String(formData.get('publicationId') ?? '')
  if (!id) return

  const database = await db()
  await database.withProject(projectId, (sql) =>
    sql.query(
      // Solo se cancela lo que aún no ha salido. 'publishing' NO entra: ahí no
      // se sabe si llegó, y marcarlo cancelado sería afirmar que no.
      `update publications set state = 'cancelled'
        where id = $1 and state in ('planned', 'approved', 'awaiting_approval')`,
      [id],
    ),
  )
  revalidatePath(`/projects/${slug}`, 'layout')
}

/** Recoge métricas y busca patrones, ahora. */
export async function analizarAction(formData: FormData): Promise<void> {
  await exigirSesion()
  await lanzarCiclo(formData, LEARNING_WORKFLOW, 'aprendizaje')
}

// ---------------------------------------------------------------------------
// Conexiones
// ---------------------------------------------------------------------------

/**
 * Olvida una credencial guardada.
 *
 * Importa decir lo que NO hace: el token sigue vivo en la plataforma. Revocarlo
 * de verdad hay que hacerlo en la cuenta de Google o Meta, y la pantalla lo
 * dice en vez de dar a entender que aquí se ha cortado todo.
 */
export async function desconectarAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const projectId = idDe(formData)
  const slug = String(formData.get('slug') ?? '')
  const provider = String(formData.get('provider') ?? '')
  if (!provider) return

  const { borrarCredencial } = await import('../lib/oauth')
  await borrarCredencial(projectId, provider)

  const database = await db()
  await database.withProject(projectId, (sql) =>
    sql.query(
      `insert into events (project_id, kind, severity, actor, summary)
       values ($1, 'oauth.disconnected', 'info', 'user:alberto', $2)`,
      [projectId, `Cuenta de ${provider} desconectada de este proyecto`],
    ),
  )
  revalidatePath(`/projects/${slug}`, 'layout')
}

/** Empieza a vigilar una carpeta de Drive. */
export async function añadirCarpetaAction(formData: FormData): Promise<void> {
  const projectId = idDe(formData)
  const slug = String(formData.get('slug') ?? '')
  const folderId = String(formData.get('folderId') ?? '').trim()
  const folderName = String(formData.get('folderName') ?? '').trim() || 'Carpeta de Drive'
  const onNew = String(formData.get('onNew') ?? 'understand')
  if (!folderId) return
  if (!['ignore', 'ingest', 'understand'].includes(onNew)) return

  const database = await db()
  await database.withProject(projectId, (sql) =>
    sql.query(
      `insert into drive_folders (project_id, folder_id, folder_name, on_new)
       values ($1,$2,$3,$4)
       on conflict (project_id, folder_id) do update
          set folder_name = excluded.folder_name, on_new = excluded.on_new, enabled = true`,
      [projectId, folderId, folderName, onNew],
    ),
  )
  revalidatePath(`/projects/${slug}`, 'layout')
}

export async function quitarCarpetaAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const projectId = idDe(formData)
  const slug = String(formData.get('slug') ?? '')
  const id = String(formData.get('folderId') ?? '')
  if (!id) return

  const database = await db()
  await database.withProject(projectId, (sql) =>
    sql.query(`delete from drive_folders where id = $1`, [id]),
  )
  revalidatePath(`/projects/${slug}`, 'layout')
}

/**
 * «Mira Drive ahora», sin esperar al barrido.
 *
 * Es el mismo ciclo que lanza el reloj, y eso es deliberado: un botón que
 * hiciera una versión abreviada de la sincronización sería una segunda
 * implementación del barrido, y la segunda implementación de cualquier cosa es
 * la que se queda sin arreglar.
 *
 * En Vercel este paso no se ejecuta aquí —es del carril pesado, y `latido` lo
 * despacha a donde ese trabajo cabe gratis—, así que el botón vuelve enseguida
 * y lo que encuentre aparecerá en la actividad del proyecto. En local sí se
 * drena entero, que es lo que permite verlo funcionar.
 */
export async function sincronizarDriveAction(formData: FormData): Promise<void> {
  await exigirSesion()
  await lanzarCiclo(formData, DRIVE_WORKFLOW, 'drive')
}

// ---------------------------------------------------------------------------
// GINO
// ---------------------------------------------------------------------------

/**
 * De la frase a la intención, con el modelo como último recurso.
 *
 * El orden importa y es el barato primero: las reglas de `entender` resuelven
 * gratis y en un milisegundo la forma en que se piden las cosas normalmente, y
 * solo lo que se sale de ahí llega al traductor. Al revés —preguntarle siempre
 * al modelo— cobraría una llamada por cada «qué toca hoy», que es justo lo que
 * no hace falta.
 *
 * Vive aquí y no en `lib/gino.ts` a propósito: pedirle algo a un modelo gasta
 * cuota, y ese módulo tiene la regla de no tener efectos porque lo llama también
 * la pantalla al pintar.
 */
async function entenderFrase(texto: string): Promise<{ intencion: Intencion; traducida: boolean }> {
  const reglas = entender(texto)
  if (suficiente(reglas)) return { intencion: reglas, traducida: false }
  // Sin clave configurada esto devuelve `null` sin pedir nada, que es como
  // funcionó GINO hasta hoy: enseñar el menú es una respuesta digna.
  const traducida = await traducir(await modelRouter(), texto)
  return traducida
    ? { intencion: traducida, traducida: true }
    : { intencion: reglas, traducida: false }
}

/**
 * El turno de GINO: una frase entra, y sale una respuesta o un trabajo encolado.
 *
 * Es el ÚNICO sitio donde GINO ejecuta algo, y está aquí a propósito: una acción
 * de servidor es lo único que puede escribir, así que el resto de su código
 * —entender la frase, redactar la respuesta— no puede tener efectos ni por
 * descuido.
 *
 * Tres límites que no se cruzan, por orden de importancia:
 *
 * 1 · **GINO no publica.** No existe esa habilidad en su catálogo. Puede
 *     investigar, escribir, dibujar y planificar, que son gestos reversibles;
 *     sacar algo a internet sigue pasando por donde pasaba (ADR-0013), y una
 *     frase mal entendida no puede convertirse en un post.
 * 2 · **Ejecuta por el camino normal.** Encola el mismo workflow que el botón de
 *     la pantalla, con el mismo motor, las mismas cuotas y el mismo registro. No
 *     hay una vía rápida para GINO: si el proyecto está en pausa, su trabajo
 *     espera en la cola como cualquier otro.
 * 3 · **Con poca confianza, pregunta.** El umbral para actuar es más alto que el
 *     de responder, porque equivocarse al actuar cuesta cuota y ensucia el
 *     proyecto, y equivocarse al responder cuesta una frase.
 *
 * El traductor de `entenderFrase` no toca ninguno de los tres: elige una ficha
 * del mismo catálogo cerrado, y lo que no está en él sigue sin existir.
 */
export async function ginoAction(formData: FormData): Promise<void> {
  await exigirSesion()
  const projectId = idDe(formData)
  const slug = String(formData.get('slug') ?? '')
  const texto = String(formData.get('pregunta') ?? '').trim()
  if (!texto) return

  const proyecto = await findProjectBySlug(slug)
  if (!proyecto || proyecto.id !== projectId) throw new Error('proyecto no encontrado')

  const { intencion, traducida } = await entenderFrase(texto)
  const database = await db()
  let respuesta: Respuesta

  if (!suficiente(intencion)) {
    respuesta = noEntiendo(intencion, texto)
  } else if (esAccion(intencion.habilidad)) {
    // Cuando la ficha la eligió el modelo se dice, y se dice solo al ACTUAR: una
    // lectura mal entendida cuesta una frase y se ve en la respuesta, pero un
    // trabajo encolado por una suposición hay que poder desautorizarlo a tiempo.
    const aviso = traducida
      ? ['Te he entendido eso; si no era lo que querías, dímelo empezando por el verbo.']
      : []
    respuesta = {
      intencion,
      titular: describirAccion(intencion),
      lineas: [...aviso, ...(await ejecutarGino(projectId, intencion, texto))],
      enlace: { href: `/projects/${slug}`, texto: 'Ver el proyecto' },
    }
  } else {
    respuesta = await responderLectura(proyecto, intencion)
  }

  await database.withProject(projectId, (sql) =>
    sql.query(
      `insert into events (project_id, kind, severity, actor, subject_type, summary, data)
       values ($1, 'gino.turno', $2, 'user:alberto', 'gino', $3, $4)`,
      [
        projectId,
        suficiente(intencion) ? 'info' : 'warn',
        texto.slice(0, 300),
        JSON.stringify(aTurno(texto, respuesta)),
      ],
    ),
  )

  revalidatePath(`/projects/${slug}`, 'layout')
}

/**
 * Lo que GINO hace de verdad cuando se le encarga algo.
 *
 * Devuelve las líneas que acompañan a la respuesta, y en ellas dice lo que el
 * sistema ya sabe que va a pasar: si el proyecto está en pausa, que el trabajo se
 * queda esperando. Prometer «ya voy» cuando el motor está parado sería la forma
 * más rápida de que GINO pierda la confianza que tiene que tener.
 *
 * Recibe también la frase original porque una intención solo lleva UN argumento,
 * y hay un encargo que necesita dos: el rótulo quiere el titular y el lienzo. El
 * titular va en el argumento —es lo que no se puede adivinar— y el lienzo se
 * vuelve a leer aquí. Ensanchar `Intencion` por este caso cambiaría la forma de
 * los turnos ya guardados, que es un precio muy alto por un segundo campo.
 */
async function ejecutarGino(
  projectId: ProjectId,
  intencion: Intencion,
  texto: string,
): Promise<string[]> {
  const database = await db()

  if (intencion.habilidad === 'pausar') {
    await pausarProyecto(database, projectId, { motivo: 'lo pidió Alberto por GINO' })
    const esperando = await enEspera(database, projectId)
    return [
      esperando > 0
        ? `${esperando} trabajos se quedan esperando. Nada se pierde: cuando reanudes siguen.`
        : 'No había nada a medias.',
    ]
  }

  if (intencion.habilidad === 'reanudar') {
    await reanudarProyecto(database, projectId)
    await tick(
      await engineDeps(),
      latido({ batch: 10, lanes: ['inline', 'heavy'], budgetMs: 25_000 }),
    )
    return ['Le he dado un empujón ahora mismo, sin esperar al reloj.']
  }

  // Pausar y reanudar ya han salido arriba; el resto son ciclos. Preguntar por
  // `esAccion` estrecha el tipo, y con él la tabla de abajo obliga a declarar el
  // ciclo de cada habilidad nueva en vez de dejarla muda.
  if (!esAccion(intencion.habilidad)) return ['Eso no es un encargo, es una pregunta.']

  if (intencion.habilidad === 'encargarse') return await encargarseDeLaSemana(projectId)

  const spec = ESPECIFICACIONES[intencion.habilidad]
  if (!spec) return ['No sé hacer eso todavía.']

  // Sin objeto no se dibuja. `suficiente` ya lo impide —una imagen sin prompt no
  // pasa del 0,2 de confianza—, pero encolar un run con el prompt vacío gastaría
  // una llamada para devolver una imagen de nada, y eso vale una comprobación.
  if (intencion.habilidad === 'imagen' && !intencion.argumento) {
    return ['Me falta de qué. Dime «genera una imagen de…» y la hago.']
  }

  // Lo mismo para el rótulo: sin texto no hay nada que componer, solo la foto
  // que ya estaba. Y el texto se pide entrecomillado porque es literal.
  if (intencion.habilidad === 'rotular' && !intencion.argumento) {
    return ['Me falta qué poner. Dime «ponle un titular que diga «…»» y la compongo.']
  }

  // Lo que se le dice al paso, y lo que se le cuenta a Alberto de vuelta. Los
  // parámetros viajan por donde viajan desde los formularios de la biblioteca:
  // un camino, no dos.
  let conParametros = spec
  const antes: string[] = []

  if (intencion.habilidad === 'imagen') {
    conParametros = conPaso(spec, 'image', { prompt: intencion.argumento, n: 1 })
  } else if (intencion.habilidad === 'adaptar') {
    // Qué imagen no está en la frase: está en la biblioteca. Se coge la última
    // original y se DICE cuál, para que equivocarse de imagen se vea en la misma
    // respuesta y no tres pantallas más allá.
    const imagen = await ultimaImagenOriginal(projectId)
    if (!imagen) {
      return [
        'No hay ninguna imagen en la biblioteca que pueda adaptar.',
        'Dime «genera una imagen de…», o sube una, y luego la ajusto al lienzo que quieras.',
      ]
    }
    const lienzos = intencion.argumento ? intencion.argumento.split(',') : [POR_DEFECTO]
    conParametros = conPaso(spec, 'image', {
      assetId: imagen.id,
      formats: lienzos,
      ajuste: 'auto',
    })
    antes.push(
      `Cojo la última: «${imagen.filename ?? 'sin nombre'}», de ${hace(imagen.created_at)}.`,
      intencion.argumento === null
        ? `No dijiste el formato, así que la dejo en ${nombreDeLienzo(POR_DEFECTO)}. Si querías otro: «adapta la imagen a cuadrado».`
        : `La dejo en ${lienzos.map(nombreDeLienzo).join(' y ')}. El original no se toca.`,
    )
  } else if (intencion.habilidad === 'montar') {
    // Qué guion tampoco está en la frase. Aquí no hace falta pasarle el id al
    // paso —solo no encontrarlo se comprueba antes—, porque el paso busca el
    // mismo. Lo que se gana preguntando primero es poder contestar «no hay
    // guion» en el momento, en vez de encolar un ciclo que no hará nada y
    // mandar a Alberto a leer la línea de tiempo para enterarse.
    const guion = await ultimoGuionMontable(projectId)
    if (!guion) {
      return [
        'No hay ningún guion escrito que pueda montar.',
        'Dime «escribe un guion» y, cuando esté, lo monto —montarlo no gasta cuota—.',
      ]
    }
    antes.push(
      `Monto el último: «${guion.hook ?? 'sin gancho'}», de ${hace(guion.created_at)}.`,
      guion.yaMontado
        ? 'Ese guion ya tenía vídeo, así que no monto otro: se renderiza el que hay si le faltaba algún formato.'
        : 'No escribo nada nuevo, así que esto no gasta cuota de ningún modelo.',
    )
  } else if (intencion.habilidad === 'rotular') {
    // La foto de fondo se busca igual que en `adaptar`, pero aquí NO es
    // imprescindible: una tarjeta de solo texto es un resultado válido, así que
    // no encontrarla no cancela el encargo —se dice y se sigue—.
    const imagen = await ultimaImagenOriginal(projectId)
    const lienzos = lienzosDelRotulo(texto, intencion.argumento)
    const formatos = lienzos.length > 0 ? lienzos : [POR_DEFECTO]
    conParametros = conPaso(spec, 'image', {
      ...(imagen ? { assetId: imagen.id } : {}),
      titulo: intencion.argumento,
      formats: formatos,
    })
    antes.push(
      imagen
        ? `La pongo sobre la última: «${imagen.filename ?? 'sin nombre'}», de ${hace(imagen.created_at)}.`
        : 'No hay ninguna imagen original en la biblioteca, así que la hago de solo texto con los colores de la marca.',
      lienzos.length > 0
        ? `En ${formatos.map(nombreDeLienzo).join(' y ')}. El original no se toca.`
        : `No dijiste el formato, así que la dejo en ${nombreDeLienzo(POR_DEFECTO)}. Si querías otro: «ponle un titular que diga «…» en cuadrado».`,
    )
  }

  await createRun(database, {
    projectId,
    spec: conParametros,
    trigger: { type: 'manual', detail: { origin: 'gino' } },
    idempotencyKey: `gino:${intencion.habilidad}:${Date.now()}`,
  })

  await tick(await engineDeps(), latido({ batch: 5, lanes: ['inline', 'heavy'], budgetMs: 25_000 }))

  const pausado = await estaEnPausa(database, projectId)
  return [
    ...antes,
    pausado
      ? 'Ojo: el proyecto está en pausa, así que se queda encolado hasta que lo reanudes.'
      : 'Te aviso en la línea de tiempo del proyecto cuando termine.',
  ]
}

/** El lienzo que se usa cuando se pide adaptar sin decir a qué. */
const POR_DEFECTO = '9:16'

/** El mismo ciclo con un paso parametrizado. */
function conPaso(spec: WorkflowSpec, key: string, params: JsonObject): WorkflowSpec {
  return {
    ...spec,
    steps: spec.steps.map((paso) => (paso.key === key ? { ...paso, with: params } : paso)),
  }
}

/**
 * Qué ciclo lanza cada encargo.
 *
 * La tabla es completa a la fuerza: `Record<Accion, …>` no compila si falta una.
 * Pausar y reanudar valen `null` porque no encolan nada —se ejecutan ahí mismo,
 * arriba—, y decirlo aquí es más honesto que dejar el hueco vacío.
 */
const ESPECIFICACIONES: Record<Accion, WorkflowSpec | null> = {
  imagen: IMAGE_WORKFLOW,
  adaptar: IMAGE_FORMAT_WORKFLOW,
  rotular: IMAGE_CARD_WORKFLOW,
  investigar: RESEARCH_WORKFLOW,
  escribir: CONTENT_WORKFLOW,
  montar: VIDEO_WORKFLOW,
  planificar: PLAN_WORKFLOW,
  pausar: null,
  reanudar: null,
  // Tiene su propia rama en `ejecutarGino`: enciende el piloto antes de
  // lanzar el plan. Se declara igualmente para que la tabla siga completa.
  encargarse: PLAN_WORKFLOW,
}

const NOMBRE_DE_RED: Record<string, string> = {
  youtube: 'YouTube',
  instagram: 'Instagram',
  tiktok: 'TikTok',
  facebook: 'Facebook',
  x: 'X',
}

/** Las redes con publicador real. La misma lista que `CON_ADAPTADOR` en agents. */
const CON_PUBLICADOR = new Set(['youtube', 'instagram'])

/**
 * «Haz el contenido de la semana y publícalo»: el encargo entero.
 *
 * Tres pasos, en este orden y cada uno esperando al anterior:
 * 1 · el piloto automático, para que la semana siguiente ocurra sola;
 * 2 · los canales, porque el plan decide para qué redes escribe mirando cuáles
 *     hay, y una cuenta recién conectada puede no tenerlos todavía;
 * 3 · el plan, ahora y no dentro de doce horas.
 *
 * Y luego se dice la verdad sobre lo que va a pasar, que es la parte que más
 * importa: sin red de destino no se escribe nada, nada sale sin aprobación, y
 * lo que no tiene publicador se queda preparado. Un «hecho» a secas le haría
 * esperar a Alberto publicaciones que no van a llegar.
 */
async function encargarseDeLaSemana(projectId: ProjectId): Promise<string[]> {
  const database = await db()
  const { hayFuentes } = await encenderPiloto(projectId, 'gino')

  await createRun(database, {
    projectId,
    spec: CHANNELS_WORKFLOW,
    trigger: { type: 'manual', detail: { origin: 'gino' } },
    idempotencyKey: `gino:canales:${Date.now()}`,
  })
  const deps = await engineDeps()
  await tick(deps, latido({ batch: 3, lanes: ['inline'], budgetMs: 10_000 }))

  const canales = await database.withProject(projectId, (sql) =>
    sql.query<{ platform: string; handle: string | null }>(
      `select platform, handle from channels
        where status = 'connected' and platform <> 'dry-run' order by platform`,
    ),
  )

  const lineas = [
    hayFuentes
      ? 'Piloto automático encendido: investigación, plan de treinta días y análisis de lo publicado, cada uno a su ritmo.'
      : 'Piloto automático encendido: plan de treinta días y análisis de lo publicado. La investigación espera a que actives alguna fuente.',
  ]

  if (canales.length === 0) {
    lineas.push(
      'Pero no hay ninguna red conectada como destino, así que el plan no tiene para quién escribir.',
      'Conecta Instagram o YouTube en «Conexiones» y vuelve a pedírmelo: el resto ya queda encendido.',
    )
    return lineas
  }

  await createRun(database, {
    projectId,
    spec: PLAN_WORKFLOW,
    trigger: { type: 'manual', detail: { origin: 'gino' } },
    idempotencyKey: `gino:encargarse:${Date.now()}`,
  })
  await tick(deps, latido({ batch: 5, lanes: ['inline', 'heavy'], budgetMs: 15_000 }))

  const redes = canales.map(
    (c) => `${NOMBRE_DE_RED[c.platform] ?? c.platform}${c.handle ? ` ${c.handle}` : ''}`,
  )
  lineas.push(
    `He arrancado el plan ya, para ${redes.join(' y ')}: traza el mes, saca la pieza que toca y le escribe guion, textos y etiquetas.`,
    // Lo dice el nivel de PUBLISH que eligió en Ajustes, que desde ahora es el
    // que aplica el motor: afirmar «nada sale sin tu visto bueno» con el nivel
    // en 2 sería prometer una puerta que no está.
    ((await leerConfig(projectId)).autonomy['PUBLISH'] ?? 1) >= 2
      ? 'Tienes la publicación en automático: lo que esté listo sale sin pedirte permiso.'
      : 'Nada sale sin tu visto bueno: cada pieza te espera en «Aprobaciones».',
  )
  const sinPublicador = [...new Set(canales.map((c) => c.platform))].filter(
    (p) => !CON_PUBLICADOR.has(p),
  )
  if (sinPublicador.length > 0) {
    lineas.push(
      `${sinPublicador.map((p) => NOMBRE_DE_RED[p] ?? p).join(' y ')} todavía no tiene publicador: esas piezas se quedan preparadas para subirlas a mano.`,
    )
  }
  if (process.env['PUBLISH_LIVE'] !== 'true') {
    lineas.push('Y publicar está en modo ensayo: aunque apruebes, todavía no sale nada a internet.')
  }
  if (await estaEnPausa(database, projectId)) {
    lineas.push(
      'Ojo: el proyecto está en pausa, así que todo se queda encolado hasta que lo reanudes.',
    )
  }
  return lineas
}
