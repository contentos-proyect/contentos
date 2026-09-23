import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ContentOsError } from '@contentos/core'
import type { FetchOptions, FetchResult, HttpFetcher, ProjectId } from '@contentos/core'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import type { ModelRouter } from '@contentos/adapters'
import {
  cancelRejectedStep,
  createRun,
  enEspera,
  pausarProyecto,
  reanudarProyecto,
  tick,
  type EngineDeps,
} from '@contentos/engine'
import { DryRunPublisher } from '@contentos/publish'
import type { VideoRenderer } from '@contentos/video'
import {
  LEARNING_WORKFLOW,
  PLAN_VIDEO_WORKFLOW,
  PLAN_WORKFLOW,
  PUBLISH_WORKFLOW,
  RESEARCH_WORKFLOW,
} from './builtin'
import { createRegistry } from './builtin'
import { cancelarEnviosDeEjecucion } from './publish/cancelar'

/**
 * La travesía: un proyecto, de vacío a publicado, sin volver a empezar.
 *
 * Cada capa ya tiene su prueba contra base de datos —`research.test.ts`,
 * `plan.test.ts`, `publish.test.ts`, `pausa.test.ts`—, y son buenas: cubren el
 * circuito completo, el rechazo, la publicación y el aislamiento. Lo que
 * NINGUNA cubre es lo que aquí se prueba, porque todas empiezan por vaciar las
 * tablas y sembrar su propia situación de partida.
 *
 * Esta no vacía nada. Es UN proyecto que vive hacia delante, y los `it` son sus
 * días en orden. Lo que solo se rompe así:
 *
 * - Que el estado que deja una etapa le sirva a la siguiente. Sembrar a mano lo
 *   que debería haber dejado la etapa anterior es justamente donde se esconde
 *   un desajuste: la prueba pasa porque la siembra es lo que el handler espera,
 *   no lo que el handler anterior escribe.
 * - Que el freno de mano pare algo EN VUELO. `pausa.test.ts` lo prueba sobre
 *   una cola quieta; el caso de verdad es el de un ciclo a medias.
 * - Que un rechazo no resucite. Un envío cancelado tiene que seguir cancelado
 *   después de todas las vueltas de motor que vengan detrás, y eso no se ve en
 *   una prueba que termina justo después de rechazar.
 * - Que el día siguiente siga donde quedó el anterior: mismo plan, hueco
 *   siguiente, sin volver a investigar ni a planificar.
 *
 * Los dobles están solo en el borde exterior —la red, el modelo, el codificador
 * de vídeo y la plataforma—. De la puerta para dentro corre todo lo de verdad:
 * la base, la cola, el grafo de pasos, los carriles y las aprobaciones.
 *
 * Y termina donde tiene que terminar hoy: el canal de ensayo no devuelve
 * métricas, así que el ciclo de aprendizaje mide cero y NO concluye nada. Esa
 * es la respuesta honesta mientras no haya datos de una plataforma real.
 */

// ---------------------------------------------------------------------------
// Los cuatro dobles del borde
// ---------------------------------------------------------------------------

/** La red. Sirve lo que se le indique; lo que no conoce, 404. */
class RedDeMentira implements HttpFetcher {
  readonly respuestas = new Map<string, string>()
  readonly peticiones: string[] = []

  async fetch(url: string, opts: FetchOptions = {}): Promise<FetchResult> {
    this.peticiones.push(url)
    const body = this.respuestas.get(url)
    if (body === undefined) throw new ContentOsError('404', { class: 'terminal', status: 404 })
    return {
      status: 200,
      headers: {},
      body,
      etag: opts.etag ?? null,
      lastModified: null,
      notModified: false,
    }
  }
}

interface Peticion {
  task: string
  jsonSchema?: { required?: string[] }
  messages: { role: string; content: string }[]
}

/**
 * El modelo. Responde al ESQUEMA que le pidan, no al turno que le toque.
 *
 * Los routers falsos de las otras pruebas llevan una cola: la primera llamada
 * se lleva la primera respuesta. Aquí no vale, porque la travesía llama al
 * modelo desde pasos distintos, en días distintos y en un orden que depende de
 * qué carril vació antes el motor. Una cola convertiría un cambio de prioridad
 * entre dos pasos en un fallo de prueba que no habla de nada.
 *
 * Así que se le enseñan las respuestas posibles y devuelve la que trae las
 * claves que el esquema declara obligatorias —`slots` el plan, `hook` y
 * `sections` el guion, `title` el texto de publicación—. Es lo que hace un
 * proveedor de verdad con salida estructurada: se le pasa el esquema y
 * responde a ese esquema. Y si un paso empieza a pedir otra cosa, esto se rompe
 * diciendo exactamente qué pedía, en vez de devolver un objeto que no era y
 * dejar que el fallo aparezca cuatro pasos más allá.
 */
class ModeloDeMentira {
  readonly peticiones: string[] = []
  private readonly respuestas: Record<string, unknown>[] = []

  aprende(...objetos: Record<string, unknown>[]): this {
    this.respuestas.push(...objetos)
    return this
  }

  async candidatos(): Promise<unknown[]> {
    return [{ name: 'falso' }]
  }

  async completeJson<T>(
    req: Peticion,
    parse: (v: unknown) => T,
  ): Promise<{ value: T; result: unknown }> {
    this.peticiones.push(req.task)
    const obligatorias = req.jsonSchema?.required ?? []
    const candidata = this.respuestas.find(
      (r) => obligatorias.length > 0 && obligatorias.every((k) => k in r),
    )
    if (!candidata) {
      throw new Error(
        `el modelo de la travesía no sabe responder a «${req.task}» con ${JSON.stringify(obligatorias)}`,
      )
    }
    return {
      value: parse(candidata),
      result: {
        text: JSON.stringify(candidata),
        usage: { inputTokens: 100, outputTokens: 200 },
        provider: 'falso',
        model: 'falso-1',
        costCents: 0,
        free: true,
      },
    }
  }
}

/** El codificador. Escribe un fichero minúsculo en vez de llamar a FFmpeg. */
const MOTOR: VideoRenderer = {
  name: 'falso',
  capabilities: {
    animatedText: true,
    highlightedCaptions: true,
    compositing: true,
    kenBurns: true,
    audioDucking: true,
    resumable: false,
  },
  async isAvailable() {
    return { ok: true, version: '1.0-fake' }
  },
  async render(req) {
    await writeFile(req.outputPath, 'mp4-de-mentira', 'utf8')
    return {
      outputPath: req.outputPath,
      bytes: 14,
      width: 1080,
      height: 1920,
      durationMs: req.edl.durationMs,
      elapsedMs: 5,
      renderer: 'falso',
      engineVersion: '1.0-fake',
      costCents: 0,
    }
  },
}

/** La plataforma. `DryRunPublisher` de verdad: no manda nada y no inventa cifras. */
const PLATAFORMA = new DryRunPublisher()

// ---------------------------------------------------------------------------
// El escenario
// ---------------------------------------------------------------------------

let h: TestHarness
/** El proyecto que hace la travesía. */
let VACAS: ProjectId
/** El vecino, que no hace nada: está para que se vea que no se entera de nada. */
let ROPA: ProjectId
let red: RedDeMentira
let modelo: ModeloDeMentira
let salidaVideo: string

const FUENTE = 'https://ejemplo.es/ganaderia.rss'

const FEED = `<?xml version="1.0"?>
<rss version="2.0"><channel><title>Ejemplo Ganadero</title>
<item>
  <title>Una vaca produce 1400 litros de leche al ano</title>
  <link>https://ejemplo.es/litros</link>
  <description>La media de una vaca frisona en Galicia es de 1400 litros anuales.</description>
  <pubDate>Mon, 07 Sep 2026 10:00:00 GMT</pubDate>
  <guid>https://ejemplo.es/litros</guid>
</item>
<item>
  <title>El pastoreo rotacional sube el rendimiento un 12%</title>
  <link>https://ejemplo.es/pastoreo</link>
  <description>Doce por ciento mas de hierba aprovechada en las fincas medidas.</description>
  <pubDate>Tue, 08 Sep 2026 10:00:00 GMT</pubDate>
  <guid>https://ejemplo.es/pastoreo</guid>
</item>
</channel></rss>`

function deps(): EngineDeps {
  const router = modelo as unknown as ModelRouter
  return {
    db: h.db,
    registry: createRegistry({
      research: { fetcher: red, router: null },
      content: { router },
      plan: {
        router,
        // El mismo cableado que `wiring.ts`: la pieza terminada arranca un ciclo
        // de publicación APARTE, que es el que pide permiso.
        proponer: (projectId, scriptId, plataformas) =>
          createRun(h.db, {
            projectId,
            spec: PUBLISH_WORKFLOW,
            trigger: { type: 'event', detail: { origin: 'system', source: 'plan.cycle' } },
            input: { scriptId, ...(plataformas.length > 0 ? { platforms: [...plataformas] } : {}) },
            idempotencyKey: `publish.cycle:${scriptId}`,
          }),
        // Y el vídeo, en su propia ejecución (plan.cycle v4), como en `wiring.ts`.
        montarVideo: (projectId, scriptId, slotId, plataformas) =>
          createRun(h.db, {
            projectId,
            spec: PLAN_VIDEO_WORKFLOW,
            trigger: { type: 'event', detail: { origin: 'system', source: 'plan.cycle' } },
            input: {
              scriptId,
              ...(slotId ? { slotId } : {}),
              ...(plataformas.length > 0 ? { platforms: [...plataformas] } : {}),
            },
            idempotencyKey: `plan.video:${scriptId}`,
          }),
      },
      video: {
        renderers: [MOTOR],
        outDir: salidaVideo,
        publicDir: salidaVideo,
        workDir: salidaVideo,
      },
      publish: { publishers: [PLATAFORMA] },
      learning: { publishers: [PLATAFORMA] },
    }),
    worker: 'travesia',
  }
}

/**
 * Una vuelta de motor, con los dos carriles.
 *
 * `tick` vacía el carril entero, no un trabajo: mientras haya algo reclamable
 * sigue. O sea que una vuelta con los dos carriles puede terminar un ciclo de
 * ocho pasos, y por eso «parar a medias» se hace apagando el carril pesado
 * (ver la etapa C) y no contando vueltas.
 */
const vuelta = (lanes: ('inline' | 'heavy')[] = ['inline', 'heavy']) =>
  tick(deps(), { batch: 5, lanes, concurrencyPerProject: 4 })

/** Vueltas hasta que no quede nada que mover. */
async function drenar(max = 20): Promise<number> {
  let vueltas = 0
  for (let i = 0; i < max; i++) {
    const r = await vuelta()
    vueltas++
    if (r.processed === 0 && r.runsCreated === 0 && r.approvalsResumed === 0) break
  }
  return vueltas
}

let secuencia = 0

/** Encola un ciclo. No lo ejecuta: hay etapas que quieren pararlo a medias. */
const encolar = (spec: typeof PLAN_WORKFLOW) =>
  createRun(h.db, {
    projectId: VACAS,
    spec,
    trigger: { type: 'manual', detail: { origin: 'user' } },
    idempotencyKey: `${spec.key}:travesia:${secuencia++}`,
  })

// --- Lo que se mira, dicho una vez ------------------------------------------

const contar = async (p: ProjectId, tabla: string): Promise<number> => {
  const fila = await h.db.withProject(p, (sql) =>
    sql.one<{ n: string }>(`select count(*)::text as n from ${tabla}`),
  )
  return Number(fila.n)
}

interface FilaEnvio {
  id: string
  state: string
  external_id: string | null
  script_id: string
}

const envios = (p: ProjectId): Promise<FilaEnvio[]> =>
  h.db.withProject(p, (sql) =>
    sql.query<FilaEnvio>(
      `select id, state, external_id, script_id from publications order by created_at`,
    ),
  )

interface FilaHueco {
  id: string
  slot_on: string
  status: string
  script_id: string | null
  publication_id: string | null
}

const huecos = (p: ProjectId): Promise<FilaHueco[]> =>
  h.db.withProject(p, (sql) =>
    sql.query<FilaHueco>(
      `select id, slot_on::text as slot_on, status, script_id, publication_id
         from content_plan_slots order by slot_on, created_at`,
    ),
  )

/** Los pasos de todos los ciclos del proyecto, en orden. */
const pasos = (p: ProjectId): Promise<{ step_key: string; uses: string; status: string }[]> =>
  h.db.withProject(p, (sql) =>
    sql.query<{ step_key: string; uses: string; status: string }>(
      `select step_key, uses, status from run_steps order by created_at, id`,
    ),
  )

const hechos = async (p: ProjectId): Promise<number> =>
  (await pasos(p)).filter((x) => x.status === 'succeeded').length

const pendientes = (p: ProjectId): Promise<{ id: string; action: string }[]> =>
  h.db.withProject(p, (sql) =>
    sql.query<{ id: string; action: string }>(
      `select id, action from approvals where status = 'pending'`,
    ),
  )

beforeAll(async () => {
  h = await createTestDb()
  VACAS = await h.createProject('travesia-vacas', 'Vacas')
  ROPA = await h.createProject('travesia-ropa', 'Ropa infantil')
  salidaVideo = await mkdtemp(join(tmpdir(), 'contentos-e2e-'))
  red = new RedDeMentira()
  modelo = new ModeloDeMentira()
}, 60_000)

afterAll(async () => await h?.close())

// ---------------------------------------------------------------------------

describe('la travesía de un proyecto', () => {
  // -------------------------------------------------------------------------
  // A · El primer minuto
  // -------------------------------------------------------------------------

  /**
   * Un proyecto recién creado no tiene nada, y una vuelta de investigación sin
   * fuentes no se lo inventa. Es la etapa que parece trivial y es la que
   * protege de lo peor que puede hacer un sistema así: rellenar el hueco.
   */
  it('A · un proyecto recién creado está vacío, y no se rellena solo', async () => {
    expect(await contar(VACAS, 'knowledge_items')).toBe(0)
    expect(await contar(VACAS, 'content_plans')).toBe(0)
    expect(await contar(VACAS, 'publications')).toBe(0)

    await encolar(RESEARCH_WORKFLOW)
    await drenar()

    expect(await contar(VACAS, 'raw_documents')).toBe(0)
    expect(await contar(VACAS, 'knowledge_items')).toBe(0)
    expect(red.peticiones).toEqual([])
  }, 120_000)

  // -------------------------------------------------------------------------
  // B · Investigar
  // -------------------------------------------------------------------------

  it('B · con una fuente, la investigación deja hallazgos con procedencia', async () => {
    red.respuestas.set(FUENTE, FEED)
    await h.db.withProject(VACAS, (sql) =>
      sql.query(
        `insert into sources (project_id, kind, uri, label, trust_tier, base_interval_s)
         values ($1,'rss',$2,'Ejemplo Ganadero',3,900)`,
        [VACAS, FUENTE],
      ),
    )

    await encolar(RESEARCH_WORKFLOW)
    await drenar()

    const hallazgos = await h.db.withProject(VACAS, (sql) =>
      sql.query<{ id: string; title: string; source_id: string | null }>(
        `select id, title, source_id from knowledge_items order by observed_at, id`,
      ),
    )
    expect(hallazgos.length).toBeGreaterThanOrEqual(2)
    // Con procedencia: un hallazgo sin fuente no se puede citar, y sin cita no
    // se puede escribir una pieza que afirme nada.
    expect(hallazgos.every((x) => x.source_id !== null)).toBe(true)
    expect(red.peticiones).toEqual([FUENTE])

    // Y desde aquí el modelo ya puede aprenderse sus respuestas, porque las dos
    // que importan citan hallazgos REALES: los que acaba de dejar la etapa
    // anterior. Inventar un id aquí sería sembrar la prueba.
    const respaldo = hallazgos.map((x) => x.id)
    modelo.aprende(
      {
        rationale: 'Empezamos por el dato que sorprende y seguimos por el que se puede aplicar.',
        slots: [
          {
            i: 0,
            theme: 'Cuánta leche da una vaca de verdad',
            porque: 'La cifra sorprende',
            topics: ['vacas'],
            evidence: respaldo,
          },
          {
            i: 1,
            theme: 'Pastoreo rotacional: un 12% más de hierba',
            porque: 'Es aplicable mañana',
            topics: ['pastoreo'],
            evidence: respaldo,
          },
          {
            i: 2,
            theme: 'Lo que cuesta una vaca al año',
            porque: 'Da contexto a la cifra',
            topics: ['vacas'],
            evidence: respaldo,
          },
        ],
      },
      {
        hook: 'Adivina cuánta leche da una vaca',
        sections: [{ heading: 'El dato', text: 'Una vaca produce 1400 litros al año.' }],
        cta: 'Sígueme para más',
        citations: [
          {
            text: 'Una vaca produce 1400 litros de leche al ano',
            knowledgeItemId: respaldo[0],
          },
        ],
      },
      { title: 'Cuánta leche da una vaca', description: 'El dato', hashtags: ['vacas'] },
    )
  }, 120_000)

  // -------------------------------------------------------------------------
  // C · El freno de mano, con un ciclo a medias
  // -------------------------------------------------------------------------

  /**
   * Parar de verdad es parar algo que está pasando.
   *
   * `pausa.test.ts` prueba el interruptor sobre una cola quieta. El caso por el
   * que existe el botón es otro: el ciclo del día ya arrancó, hay pasos hechos
   * y pasos por hacer, y alguien quiere que se detenga AHORA. Lo que tiene que
   * pasar es que el motor deje de reclamar, que lo encolado siga encolado —no
   * cancelado— y que al volver siga por donde iba, sin repetir lo hecho.
   *
   * «A medias» se consigue vaciando solo el carril corto. No es un truco de
   * prueba: es la forma del sistema. El montaje del vídeo vive en el carril
   * pesado porque no cabe en la función corta, así que un ciclo que ha escrito
   * el guion y espera a que arranque el corredor pesado es exactamente el
   * estado en el que está la mitad del tiempo.
   */
  it('C · el freno para el ciclo a medias, y al soltarlo sigue donde estaba', async () => {
    await h.db.withProject(VACAS, (sql) =>
      sql.query(
        `insert into channels (project_id, platform, external_account_id, handle)
         values ($1,'dry-run','dry-run-account','@vacas')`,
        [VACAS],
      ),
    )

    await encolar(PLAN_WORKFLOW)
    await vuelta(['inline'])

    const hechosAntes = await hechos(VACAS)
    expect(hechosAntes).toBeGreaterThan(0)
    // El render espera en el carril pesado: el ciclo está empezado y sin acabar.
    expect(
      (await pasos(VACAS)).some((x) => x.uses === 'video.render' && x.status !== 'succeeded'),
    ).toBe(true)
    expect(await enEspera(h.db, VACAS)).toBeGreaterThan(0)

    expect(await pausarProyecto(h.db, VACAS, { motivo: 'prueba' })).toEqual({
      cambiado: true,
      estado: 'paused',
    })

    // Con el freno puesto, el motor gira en vacío: ni reclama ni cancela.
    const quieto = await vuelta()
    expect(quieto.processed).toBe(0)
    expect(await enEspera(h.db, VACAS)).toBeGreaterThan(0)
    expect(await hechos(VACAS)).toBe(hechosAntes)

    expect(await reanudarProyecto(h.db, VACAS)).toEqual({ cambiado: true, estado: 'active' })
    await drenar()

    // Y el ciclo llegó al final: el plan existe, el hueco tiene su guion y su
    // vídeo, y la pieza espera en la bandeja. Nadie volvió a pedir nada, y
    // ningún paso se reintentó ni se quedó por el camino.
    // Ni un paso fallido ni uno a medias: lo único que no está `succeeded` es
    // el envío, y está esperando permiso, que es donde tiene que estar.
    expect((await pasos(VACAS)).filter((x) => x.status !== 'succeeded')).toEqual([
      { step_key: 'send', uses: 'publish.send', status: 'awaiting_approval' },
    ])
    expect(await contar(VACAS, 'content_plans')).toBe(1)
    expect(await contar(VACAS, 'scripts')).toBe(1)
    expect(await contar(VACAS, 'video_renders')).toBe(1)

    const bandeja = await pendientes(VACAS)
    expect(bandeja.map((x) => x.action)).toEqual(['publish.send'])

    const [envio] = await envios(VACAS)
    expect(envio?.state).toBe('planned')
    expect(envio?.external_id).toBeNull()
    expect(PLATAFORMA.historial).toEqual([])

    const conGuion = (await huecos(VACAS)).filter((x) => x.script_id !== null)
    expect(conGuion).toHaveLength(1)
    expect(conGuion[0]?.status).toBe('scheduled')
  }, 180_000)

  // -------------------------------------------------------------------------
  // D · Que no
  // -------------------------------------------------------------------------

  /**
   * Y lo rechazado se queda rechazado.
   *
   * Las dos llamadas son las que hace la bandeja al pulsar «no»: cerrar el paso
   * que esperaba y recoger lo que se había dejado preparado. Lo que esta etapa
   * añade a `plan.test.ts` es lo de después: veinte vueltas de motor con el
   * envío ya cancelado. Un envío cancelado que vuelve a `planned` acaba
   * publicándose, y sería exactamente el fallo que no se puede tener.
   */
  it('D · un rechazo cancela el envío, y ninguna vuelta posterior lo resucita', async () => {
    const [aprobacion] = await pendientes(VACAS)
    expect(aprobacion).toBeDefined()

    await h.db.withProject(VACAS, (sql) =>
      sql.query(
        `update approvals set status = 'rejected', decided_at = now(),
                decided_by = 'user:alberto'
          where id = $1`,
        [aprobacion!.id],
      ),
    )
    const runId = await cancelRejectedStep(h.db, VACAS, aprobacion!.id)
    await h.db.withProject(VACAS, (sql) =>
      cancelarEnviosDeEjecucion(sql, String(runId), 'el gancho no me convence'),
    )

    const trasRechazo = await envios(VACAS)
    expect(trasRechazo.map((x) => x.state)).toEqual(['cancelled'])
    expect((await huecos(VACAS)).find((x) => x.script_id !== null)?.status).toBe('skipped')

    // Y ahora el motor sigue trabajando, que es cuando se vería el fallo.
    await drenar()

    expect((await envios(VACAS)).map((x) => x.state)).toEqual(['cancelled'])
    expect(await pendientes(VACAS)).toEqual([])
    expect(PLATAFORMA.historial).toEqual([])
  }, 120_000)

  // -------------------------------------------------------------------------
  // E · Al día siguiente
  // -------------------------------------------------------------------------

  /**
   * El plan no se rehace: se sigue.
   *
   * Aquí solo se adelanta la fecha del hueco siguiente, que es lo único que
   * hace el calendario por su cuenta mientras pasa la noche. Todo lo demás lo
   * tiene que poner el sistema: el mismo plan, el hueco que toca, una pieza
   * nueva. Si `plan.draft` hiciera un plan nuevo cada mañana, el mes entero se
   * reescribiría a diario y nada de lo medido valdría para nada.
   */
  it('E · el día siguiente sigue el mismo plan y saca la pieza del hueco que toca', async () => {
    const siguiente = (await huecos(VACAS)).find((x) => x.status === 'planned')
    expect(siguiente).toBeDefined()
    await h.db.withProject(VACAS, (sql) =>
      sql.query(`update content_plan_slots set slot_on = current_date where id = $1`, [
        siguiente!.id,
      ]),
    )

    await encolar(PLAN_WORKFLOW)
    await drenar()

    // El mismo plan, en su versión 1: nadie lo ha rehecho ni adaptado.
    const planes = await h.db.withProject(VACAS, (sql) =>
      sql.query<{ version: number; status: string }>(
        `select version, status from content_plans order by version`,
      ),
    )
    expect(planes).toEqual([{ version: 1, status: 'active' }])

    // Y hay una pieza nueva, del hueco de hoy, esperando permiso.
    expect(await contar(VACAS, 'scripts')).toBe(2)
    const bandeja = await pendientes(VACAS)
    expect(bandeja.map((x) => x.action)).toEqual(['publish.send'])

    const todos = await envios(VACAS)
    expect(todos.map((x) => x.state)).toEqual(['cancelled', 'planned'])
    expect((await huecos(VACAS)).find((x) => x.id === siguiente!.id)?.status).toBe('scheduled')
  }, 180_000)

  // -------------------------------------------------------------------------
  // F · Que sí
  // -------------------------------------------------------------------------

  it('F · con el visto bueno, la pieza sale al canal conectado', async () => {
    const [aprobacion] = await pendientes(VACAS)
    expect(aprobacion).toBeDefined()

    await h.db.withProject(VACAS, (sql) =>
      sql.query(
        `update approvals set status = 'approved', decided_at = now(), decided_by = 'user:alberto'
          where id = $1`,
        [aprobacion!.id],
      ),
    )
    await drenar()

    const todos = await envios(VACAS)
    expect(todos.map((x) => x.state)).toEqual(['cancelled', 'published'])
    expect(todos[1]?.external_id).not.toBeNull()

    // Salió UNA vez, y por el canal de ensayo: el único conectado.
    expect(PLATAFORMA.historial).toHaveLength(1)
    expect((await huecos(VACAS)).find((x) => x.publication_id === todos[1]?.id)?.status).toBe(
      'published',
    )
  }, 120_000)

  // -------------------------------------------------------------------------
  // G · Y no dos veces
  // -------------------------------------------------------------------------

  /**
   * El reloj dispara el ciclo del plan dos veces al día y se puede relanzar a
   * mano encima. La segunda vuelta del mismo día no tiene hueco que sacar, y
   * sobre todo no vuelve a mandar lo ya mandado.
   */
  it('G · una segunda vuelta el mismo día no publica nada otra vez', async () => {
    await encolar(PLAN_WORKFLOW)
    await drenar()

    expect((await envios(VACAS)).map((x) => x.state)).toEqual(['cancelled', 'published'])
    expect(PLATAFORMA.historial).toHaveLength(1)
    expect(await pendientes(VACAS)).toEqual([])
  }, 180_000)

  // -------------------------------------------------------------------------
  // H · Medir
  // -------------------------------------------------------------------------

  /**
   * Y aquí termina la travesía HOY, a propósito.
   *
   * El ciclo de aprendizaje corre entero y no concluye nada, porque el canal de
   * ensayo devuelve `null` en vez de métricas bonitas. Es la respuesta correcta
   * mientras no haya datos de una plataforma real: unas cifras inventadas
   * acabarían cambiando cómo escribe el sistema de verdad.
   *
   * Cuando haya una cuenta conectada, esta etapa es la que tiene que empezar a
   * medir algo. Que hoy mida cero es el resultado, no una carencia de la
   * prueba.
   */
  it('H · el ciclo de aprendizaje mide lo que hay —nada— y no concluye nada', async () => {
    await encolar(LEARNING_WORKFLOW)
    await drenar()

    const recogida = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ output: { medidas: number; sinDatos: number } }>(
        `select output from run_steps
          where uses = 'analytics.collect' and status = 'succeeded'
          order by created_at desc, id desc limit 1`,
      ),
    )
    expect(recogida.output.medidas).toBe(0)
    expect(recogida.output.sinDatos).toBeGreaterThan(0)

    expect(await contar(VACAS, 'learnings')).toBe(0)
    // Y el plan sigue siendo el que era: sin señal no hay adaptación.
    const planes = await h.db.withProject(VACAS, (sql) =>
      sql.query<{ version: number }>(`select version from content_plans`),
    )
    expect(planes).toEqual([{ version: 1 }])
  }, 120_000)

  // -------------------------------------------------------------------------
  // I · El vecino
  // -------------------------------------------------------------------------

  /**
   * Después de toda la travesía, el otro proyecto sigue vacío.
   *
   * `plan.test.ts` comprueba el aislamiento sobre un paso; esto lo comprueba
   * sobre todo lo que ha pasado: investigación, plan, guiones, vídeos, envíos,
   * pausas y aprobaciones. Es la única forma de ver que ninguna de esas
   * escrituras se coló por el lado equivocado.
   */
  it('I · el proyecto vecino no se ha enterado de nada', async () => {
    for (const tabla of [
      'knowledge_items',
      'raw_documents',
      'content_plans',
      'content_plan_slots',
      'scripts',
      'publications',
      'approvals',
      'video_renders',
      'channels',
    ]) {
      expect([tabla, await contar(ROPA, tabla)]).toEqual([tabla, 0])
    }
  }, 60_000)
})
