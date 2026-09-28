import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ProjectId } from '@contentos/core'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import { cancelRejectedStep, createRun, tick, type EngineDeps } from '@contentos/engine'
import {
  DryRunPublisher,
  NoConectado,
  buildPublishStack,
  componerDescripcion,
  decidirReintento,
  verificarCuenta,
  type Availability,
  type Cuenta,
  type PublishRequest,
  type PublishResult,
  type Publisher,
} from '@contentos/publish'
import { MAINTENANCE_WORKFLOW, PUBLISH_WORKFLOW, createRegistry } from '../builtin'
import { cancelarEnviosDeEjecucion } from './cancelar'
import { resolverPublisher } from './vivo'

/**
 * Publicar es lo único que no se puede deshacer, así que estas pruebas van
 * sobre todo de lo que NO debe pasar: publicar dos veces, publicar en la cuenta
 * de otro, o publicar sin que nadie lo haya aprobado.
 */

/** Publisher gobernable: se le dice qué hacer en cada llamada. */
class Espia implements Publisher {
  envios: PublishRequest[] = []
  consultas: string[] = []
  private registro = new Map<string, PublishResult>()

  constructor(
    readonly platform = 'dry-run',
    private opciones: {
      cuenta?: Cuenta
      fallarEnvio?: string
      whoamiFalla?: boolean
      /** `undefined` = la plataforma no permite comprobarlo. */
      puedeComprobar?: boolean
      consultaFalla?: boolean
      disponible?: Availability
    } = {},
  ) {}

  configurar(o: Partial<Espia['opciones']>): this {
    this.opciones = { ...this.opciones, ...o }
    return this
  }

  async isAvailable(): Promise<Availability> {
    return this.opciones.disponible ?? { ok: true }
  }

  async whoami(): Promise<Cuenta> {
    if (this.opciones.whoamiFalla) throw new Error('token caducado')
    return this.opciones.cuenta ?? { externalAccountId: 'cuenta-vacas', handle: '@vacas' }
  }

  async publish(req: PublishRequest): Promise<PublishResult> {
    this.envios.push(req)
    if (this.opciones.fallarEnvio) throw new Error(this.opciones.fallarEnvio)
    const r: PublishResult = { externalId: `ext-${this.envios.length}`, url: 'https://ej.com/1' }
    this.registro.set(req.idempotencyKey, r)
    return r
  }

  async findByIdempotency(key: string): Promise<PublishResult | null | undefined> {
    this.consultas.push(key)
    if (this.opciones.consultaFalla) throw new Error('la API no responde')
    if (this.opciones.puedeComprobar === false) return undefined
    return this.registro.get(key) ?? null
  }

  /** Simula que el envío SÍ llegó aunque la respuesta se perdiera. */
  fingirQueLlego(key: string): void {
    this.registro.set(key, { externalId: 'ext-perdido', url: 'https://ej.com/perdido' })
  }
}

let h: TestHarness
let VACAS: ProjectId
let OTRO: ProjectId
let espia: Espia

function deps(): EngineDeps {
  return {
    db: h.db,
    registry: createRegistry({ publish: { publishers: [espia] } }),
    worker: 'test',
  }
}

async function ejecutar(projectId: ProjectId, vueltas = 8): Promise<void> {
  await createRun(h.db, {
    projectId,
    spec: PUBLISH_WORKFLOW,
    trigger: { type: 'manual', detail: { origin: 'user' } },
    idempotencyKey: `pub:${projectId}:${Math.round(performance.now() * 1000)}`,
  })
  await drenar(vueltas)
}

async function drenar(vueltas = 8): Promise<void> {
  for (let i = 0; i < vueltas; i++) {
    const r = await tick(deps(), {
      batch: 5,
      lanes: ['inline', 'heavy'],
      concurrencyPerProject: 4,
    })
    if (r.processed === 0 && r.runsCreated === 0) break
  }
}

/** Aprueba lo que esté esperando y vuelve a drenar. */
async function aprobarTodo(p: ProjectId): Promise<number> {
  const filas = await h.db.withProject(p, (sql) =>
    sql.query<{ id: string }>(
      `update approvals set status = 'approved', decided_at = now(), decided_by = 'user:alberto'
        where status = 'pending' returning id`,
    ),
  )
  if (filas.length > 0) await drenar()
  return filas.length
}

async function crearCanal(p: ProjectId, cuenta = 'cuenta-vacas'): Promise<string> {
  const fila = await h.db.withProject(p, (sql) =>
    sql.one<{ id: string }>(
      `insert into channels (project_id, platform, external_account_id, handle)
       values ($1,'dry-run',$2,'@canal') returning id`,
      [p, cuenta],
    ),
  )
  return fila.id
}

async function crearGuion(p: ProjectId, hook = 'Un gancho'): Promise<string> {
  const fila = await h.db.withProject(p, (sql) =>
    sql.one<{ id: string }>(
      `insert into scripts (project_id, hook, sections, status)
       values ($1,$2,'[]'::jsonb,'draft') returning id`,
      [p, hook],
    ),
  )
  return fila.id
}

/** Un canal de una plataforma concreta, para probar la elección de formato. */
async function crearCanalEn(p: ProjectId, platform: string): Promise<string> {
  const fila = await h.db.withProject(p, (sql) =>
    sql.one<{ id: string }>(
      `insert into channels (project_id, platform, external_account_id, handle)
       values ($1,$2,'cuenta-vacas','@canal') returning id`,
      [p, platform],
    ),
  )
  return fila.id
}

/**
 * Un guion que ya tiene vídeo: timeline atado al guion y un archivo por formato.
 *
 * Se escribe a mano en vez de correr el render porque lo que se prueba aquí no
 * es montar el vídeo —eso está probado en `video.test.ts`— sino la pregunta que
 * viene después: de los archivos que existen, cuál va a cada cuenta.
 */
async function crearVideoDelGuion(
  p: ProjectId,
  scriptId: string,
  aspectos: string[],
): Promise<Record<string, string>> {
  const edl = await h.db.withProject(p, (sql) =>
    sql.one<{ id: string }>(
      `insert into video_edls (project_id, script_id, slug, spec, spec_hash, duration_ms)
       values ($1, $2, $3, '{}'::jsonb, 'hash', 15000)
       returning id`,
      [p, scriptId, `video-${scriptId.slice(0, 8)}`],
    ),
  )
  const rutas: Record<string, string> = {}
  for (const aspect of aspectos) {
    // `output_path` queda como diagnóstico (migración 0026): el envío no lee de
    // ahí, así que se deja un valor cualquiera para comprobar que no se usa.
    const diagnostico = `/videos/${scriptId.slice(0, 8)}-${aspect.replace(':', 'x')}.mp4`
    const key = `video/${scriptId.slice(0, 8)}-${aspect.replace(':', 'x')}.mp4`
    await h.db.withProject(p, (sql) =>
      sql.query(
        `insert into video_renders (project_id, edl_id, aspect, status, output_path, object_key, renderer)
         values ($1,$2,$3,'done',$4,$5,'fake')`,
        [p, edl.id, aspect, diagnostico, key],
      ),
    )
    rutas[aspect] = `objeto:${key}`
  }
  return rutas
}

beforeAll(async () => {
  h = await createTestDb()
  VACAS = await h.createProject('vacas-p', 'Vacas')
  OTRO = await h.createProject('ropa-p', 'Ropa infantil')
}, 60_000)

afterAll(async () => await h?.close())

beforeEach(async () => {
  espia = new Espia()
  for (const t of [
    'jobs',
    'runs',
    'approvals',
    'publications',
    'video_renders',
    'video_edls',
    'channels',
    'scripts',
    'events',
  ]) {
    await h.db.withSystem((sql) => sql.query(`delete from ${t}`))
  }
})

// ---------------------------------------------------------------------------
// Decisión de reintento · pura
// ---------------------------------------------------------------------------

describe('qué hacer con un envío que se quedó a medias', () => {
  it('si llegó, no se reenvía', async () => {
    const p = new Espia()
    p.fingirQueLlego('k1')
    const v = await decidirReintento(p, 'k1')
    expect(v.accion).toBe('ya_publicado')
  })

  it('si no llegó, se reenvía', async () => {
    const v = await decidirReintento(new Espia(), 'k1')
    expect(v.accion).toBe('reenviar')
  })

  /**
   * La distinción que evita publicar dos veces: `undefined` es "no se puede
   * saber", que no es lo mismo que `null` —"no llegó"—. Confundirlos es
   * exactamente cómo se duplica una publicación.
   */
  it('si la plataforma no deja comprobarlo, se pregunta', async () => {
    const p = new Espia('dry-run', { puedeComprobar: false })
    const v = await decidirReintento(p, 'k1')
    expect(v.accion).toBe('preguntar')
  })

  /** Un fallo al CONSULTAR tampoco autoriza a reenviar: no saber obliga a parar. */
  it('si la consulta falla, se pregunta en vez de arriesgar', async () => {
    const p = new Espia('dry-run', { consultaFalla: true })
    const v = await decidirReintento(p, 'k1')
    expect(v.accion).toBe('preguntar')
    if (v.accion === 'preguntar') expect(v.motivo).toMatch(/no se pudo comprobar/)
  })
})

describe('de quién es la cuenta', () => {
  it('acepta la que coincide', async () => {
    const r = await verificarCuenta(new Espia(), 'cuenta-vacas')
    expect(r.ok).toBe(true)
  })

  it('rechaza una credencial que apunta a otra cuenta', async () => {
    const p = new Espia('dry-run', {
      cuenta: { externalAccountId: 'cuenta-ropa', handle: '@ropa' },
    })
    const r = await verificarCuenta(p, 'cuenta-vacas')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.motivo).toContain('cuenta-ropa')
  })

  it('si no se puede preguntar, no se da por buena', async () => {
    const r = await verificarCuenta(new Espia('dry-run', { whoamiFalla: true }), 'cuenta-vacas')
    expect(r.ok).toBe(false)
  })
})

describe('composición del texto', () => {
  it('pega las etiquetas debajo', () => {
    expect(componerDescripcion('Hola', ['#a', 'b'])).toBe('Hola\n\n#a #b')
  })
  it('sin descripción deja solo las etiquetas', () => {
    expect(componerDescripcion(null, ['#a'])).toBe('#a')
  })
  it('sin etiquetas no añade líneas en blanco', () => {
    expect(componerDescripcion('Hola')).toBe('Hola')
  })
})

// ---------------------------------------------------------------------------
// Destinos por defecto
// ---------------------------------------------------------------------------

describe('destinos disponibles sin configurar nada', () => {
  it('siempre hay al menos el ensayo', async () => {
    const { publishers, enVivo } = buildPublishStack({})
    expect(enVivo).toBe(false)
    const ensayo = publishers.find((p) => p.platform === 'dry-run')
    expect((await ensayo!.isAvailable()).ok).toBe(true)
  })

  /**
   * El motivo tiene que decir qué HACER, no solo qué falta. YouTube ya tiene
   * adaptador real, así que lo único pendiente es una acción suya; si el texto
   * dijera «no implementado» estaría mintiendo desde hoy.
   */
  it('las plataformas reales se declaran con su motivo, no desaparecen', async () => {
    const yt = buildPublishStack({}).publishers.find((p) => p.platform === 'youtube')!
    const d = await yt.isAvailable()
    expect(d.ok).toBe(false)
    expect(d.reason).toMatch(/conectar la cuenta/)
  })

  /** Sin el pestillo no hay destinos reales, tenga o no cuenta conectada. */
  it('PUBLISH_LIVE es lo que enciende los destinos reales', () => {
    expect(buildPublishStack({ PUBLISH_LIVE: 'true' }).enVivo).toBe(true)
    expect(buildPublishStack({ PUBLISH_LIVE: '1' }).enVivo).toBe(false)
  })

  /**
   * El primer día de Alberto, escrito como prueba.
   *
   * Conecta YouTube en «Conexiones», aprueba un envío y el envío falla. Si el
   * motivo dijera «falta conectar la cuenta de Google» —que es lo que decía la
   * tabla del arranque, que no ve credenciales— se iría a conectarla otra vez y
   * volvería a leer lo mismo. Sin fábrica en vivo, lo que falta es el pestillo,
   * y eso es lo que tiene que poner.
   */
  it('sin el pestillo, YouTube dice que falta el pestillo y no que falte la cuenta', async () => {
    const ctx = {} as Parameters<typeof resolverPublisher>[2]
    const yt = await resolverPublisher(buildPublishStack({}).publishers, undefined, ctx, 'youtube')
    const d = await yt!.isAvailable()
    expect(d.ok).toBe(false)
    expect(d.reason).toMatch(/PUBLISH_LIVE/)
    expect(d.reason).not.toMatch(/falta conectar la cuenta/)
  })

  /** Y una plataforma que todavía no tiene adaptador sigue diciendo lo suyo. */
  it('sin el pestillo, lo que no tiene adaptador sigue explicando qué le falta', async () => {
    const ctx = {} as Parameters<typeof resolverPublisher>[2]
    const tk = await resolverPublisher(buildPublishStack({}).publishers, undefined, ctx, 'tiktok')
    expect((await tk!.isAvailable()).reason).toMatch(/auditoría de TikTok/)
  })

  /** Lo honesto mientras no exista implementación probada contra la API real. */
  it('una plataforma sin conectar responde "no se puede saber"', async () => {
    const yt = new NoConectado('youtube', 'faltan credenciales')
    expect(await yt.findByIdempotency()).toBeUndefined()
    expect((await decidirReintento(yt, 'k')).accion).toBe('preguntar')
  })

  it('el ensayo no duplica con la misma marca', async () => {
    const d = new DryRunPublisher()
    const a = await d.publish({ idempotencyKey: 'k', title: 't' })
    const b = await d.publish({ idempotencyKey: 'k', title: 't' })
    expect(b.externalId).toBe(a.externalId)
    expect(d.historial).toHaveLength(1)
  })
})

// ---------------------------------------------------------------------------
// El circuito completo
// ---------------------------------------------------------------------------

describe('el circuito completo', () => {
  it('no publica nada hasta que alguien lo aprueba', async () => {
    await crearCanal(VACAS)
    await crearGuion(VACAS)
    await ejecutar(VACAS)

    // El envío está preparado y esperando permiso, no enviado.
    expect(espia.envios).toHaveLength(0)
    const pub = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ state: string }>(`select state from publications`),
    )
    expect(pub.state).toBe('planned')

    const paso = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ status: string }>(`select status from run_steps where step_key = 'send'`),
    )
    expect(paso.status).toBe('awaiting_approval')
  }, 60_000)

  it('aprobado, sale una vez y queda registrado', async () => {
    await crearCanal(VACAS)
    await crearGuion(VACAS, 'Cuánta leche da una vaca')
    await ejecutar(VACAS)
    expect(await aprobarTodo(VACAS)).toBe(1)

    expect(espia.envios).toHaveLength(1)
    const pub = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ state: string; external_id: string; attempts: number }>(
        `select state, external_id, attempts from publications`,
      ),
    )
    expect(pub.state).toBe('published')
    expect(pub.external_id).toBe('ext-1')
    expect(pub.attempts).toBe(1)

    const evento = await h.db.withProject(VACAS, (sql) =>
      sql.maybeOne<{ severity: string }>(
        `select severity from events where kind = 'publish.published'`,
      ),
    )
    expect(evento?.severity).toBe('info')
  }, 60_000)

  /**
   * El criterio que más importa de toda la fase: un reintento tras un timeout
   * NO puede duplicar la publicación.
   */
  it('un reintento tras un timeout no publica dos veces', async () => {
    await crearCanal(VACAS)
    await crearGuion(VACAS)
    await ejecutar(VACAS)

    // Primer intento: la petición sale pero la respuesta se pierde.
    espia.configurar({ fallarEnvio: 'socket hang up' })
    await aprobarTodo(VACAS)
    expect(espia.envios).toHaveLength(1)

    const enVuelo = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ state: string; idempotency_key: string }>(
        `select state, idempotency_key from publications`,
      ),
    )
    // Se queda en 'publishing', no en 'failed': un error de red no dice si la
    // petición llegó, y 'failed' invitaría a reenviar sin comprobar.
    expect(enVuelo.state).toBe('publishing')

    // En realidad sí había llegado.
    espia.configurar({ fallarEnvio: undefined })
    espia.fingirQueLlego(enVuelo.idempotency_key)

    await ejecutar(VACAS)
    await aprobarTodo(VACAS)

    // No hubo un segundo envío: se consultó y se cerró con lo que ya existía.
    expect(espia.envios).toHaveLength(1)
    expect(espia.consultas).toContain(enVuelo.idempotency_key)
    const pub = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ state: string; external_id: string }>(
        `select state, external_id from publications`,
      ),
    )
    expect(pub.state).toBe('published')
    expect(pub.external_id).toBe('ext-perdido')
  }, 90_000)

  it('si no se puede saber qué pasó, se para y se pide revisión', async () => {
    await crearCanal(VACAS)
    await crearGuion(VACAS)
    await ejecutar(VACAS)

    espia.configurar({ fallarEnvio: 'timeout' })
    await aprobarTodo(VACAS)
    expect(espia.envios).toHaveLength(1)

    // Ahora la plataforma no permite comprobarlo.
    espia.configurar({ fallarEnvio: undefined, puedeComprobar: false })
    await ejecutar(VACAS)
    await aprobarTodo(VACAS)

    expect(espia.envios).toHaveLength(1)
    const pub = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ state: string }>(`select state from publications`),
    )
    expect(pub.state).toBe('needs_review')

    const aviso = await h.db.withProject(VACAS, (sql) =>
      sql.maybeOne<{ severity: string }>(
        `select severity from events where kind = 'publish.needs_review'`,
      ),
    )
    expect(aviso?.severity).toBe('warn')
  }, 90_000)
})

describe('aprobar y reanudar son dos escrituras', () => {
  /**
   * Nadie llama aquí a `resumeApprovedStep`: solo se marca la aprobación, que
   * es lo que haría alguien decidiendo desde fuera de la interfaz —o una
   * interfaz que se cae justo después de aprobar—. El latido lo recoge.
   *
   * Sin ese barrido, el paso se queda esperando un permiso que YA tiene, y
   * desde fuera parece que el sistema te está esperando a ti: el fallo más
   * difícil de notar de todos, porque no parece un fallo.
   */
  it('el latido reanuda un permiso concedido que nadie retomó', async () => {
    await crearCanal(VACAS)
    await crearGuion(VACAS)
    await ejecutar(VACAS)

    await h.db.withProject(VACAS, (sql) =>
      sql.query(
        `update approvals set status = 'approved', decided_at = now(), decided_by = 'db'
          where status = 'pending'`,
      ),
    )

    const informe = await tick(deps(), { lanes: ['inline', 'heavy'], batch: 5 })
    expect(informe.approvalsResumed).toBe(1)

    await drenar()
    expect(espia.envios).toHaveLength(1)
  }, 60_000)
})

describe('decir que no también es una decisión', () => {
  /** Rechaza lo pendiente y deja que el latido haga lo que tenga que hacer. */
  async function rechazarTodo(p: ProjectId): Promise<string[]> {
    const filas = await h.db.withProject(p, (sql) =>
      sql.query<{ id: string }>(
        `update approvals set status = 'rejected', decided_at = now(), decided_by = 'user:alberto'
          where status = 'pending' returning id`,
      ),
    )
    if (filas.length > 0) await drenar()
    return filas.map((f) => f.id)
  }

  async function estadoDelRun(p: ProjectId): Promise<string> {
    const fila = await h.db.withProject(p, (sql) =>
      sql.one<{ status: string }>(`select status from runs order by created_at desc limit 1`),
    )
    return fila.status
  }

  /**
   * El sí y el no no eran simétricos: aprobar reanudaba el paso y rechazar solo
   * escribía la fila de la aprobación. Como la bandeja lista únicamente lo
   * pendiente, el rechazo desaparecía de la vista y parecía resuelto — pero el
   * paso seguía en `awaiting_approval` y el run seguía «esperándote», para
   * siempre, porque nadie vuelve a preguntar por algo ya decidido.
   */
  it('el latido cierra el paso y la ejecución de un permiso denegado', async () => {
    await crearCanal(VACAS)
    await crearGuion(VACAS)
    await ejecutar(VACAS)

    await h.db.withProject(VACAS, (sql) =>
      sql.query(
        `update approvals set status = 'rejected', decided_at = now(), decided_by = 'db'
          where status = 'pending'`,
      ),
    )

    const informe = await tick(deps(), { lanes: ['inline', 'heavy'], batch: 5 })
    expect(informe.approvalsRejected).toBe(1)

    expect(await estadoDelRun(VACAS)).toBe('cancelled')
    const pasos = await h.db.withProject(VACAS, (sql) =>
      sql.query<{ status: string }>(
        `select status from run_steps where status = 'awaiting_approval'`,
      ),
    )
    expect(pasos).toEqual([])
    expect(espia.envios).toHaveLength(0)
  }, 60_000)

  /**
   * El agujero de verdad, y el motivo de que todo esto sea una corrección y no
   * un adorno: `publish.send` drena lo pendiente del PROYECTO, no lo de su
   * ejecución. La pieza rechazada seguía en `planned` y era la más antigua de la
   * cola, así que el siguiente sí —a otra pieza, a otro día— la sacaba a ella
   * primero. Decir que no no cancelaba nada: lo aplazaba hasta el próximo sí.
   */
  it('lo rechazado no sale con la siguiente aprobación', async () => {
    await crearCanal(VACAS)
    await crearGuion(VACAS, 'El gancho que no quiero')
    await ejecutar(VACAS)
    await rechazarTodo(VACAS)

    await crearGuion(VACAS, 'El gancho que sí')
    await ejecutar(VACAS)
    await aprobarTodo(VACAS)

    expect(espia.envios).toHaveLength(1)
    expect(espia.envios[0]?.title).toBe('El gancho que sí')

    const rechazada = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ state: string }>(
        `select state from publications where title = 'El gancho que no quiero'`,
      ),
    )
    expect(rechazada.state).not.toBe('published')
  }, 90_000)

  /**
   * Que no salga no basta: la fila tiene que decirlo. Mientras siguiera en
   * `planned` sería un envío «pendiente» que no va a ocurrir nunca, y el
   * calendario anunciaría una pieza en cola para salir el mes entero.
   *
   * Lo recoge el mantenimiento porque un run se cancela por tres vías que no
   * pasan por la bandeja —la aprobación que caduca, el paro global y una
   * cancelación pedida a mano—, y ninguna de las tres sabe nada de envíos.
   */
  it('el mantenimiento descarta los envíos de una ejecución cancelada', async () => {
    await crearCanal(VACAS)
    await crearGuion(VACAS)
    await ejecutar(VACAS)
    await rechazarTodo(VACAS)

    await createRun(h.db, {
      projectId: VACAS,
      spec: MAINTENANCE_WORKFLOW,
      trigger: { type: 'schedule', detail: { origin: 'schedule' } },
      idempotencyKey: `mant:${Math.round(performance.now() * 1000)}`,
    })
    await drenar()

    const pub = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ state: string; last_error: { motivo: string } }>(
        `select state, last_error from publications`,
      ),
    )
    expect(pub.state).toBe('cancelled')
    expect(pub.last_error.motivo).toContain('canceló')
  }, 90_000)

  /**
   * El camino de la bandeja: cuando el rechazo llega desde la interfaz, no hay
   * que esperar a ningún barrido. Son las dos llamadas que hace `decidirAction`.
   */
  it('rechazando desde la bandeja, el envío se descarta en el acto', async () => {
    await crearCanal(VACAS)
    await crearGuion(VACAS)
    await ejecutar(VACAS)

    const aprobacion = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ id: string }>(
        `update approvals set status = 'rejected', decided_at = now(), decided_by = 'user:alberto'
          where status = 'pending' returning id`,
      ),
    )

    const runId = await cancelRejectedStep(h.db, VACAS, aprobacion.id)
    expect(runId).not.toBeNull()
    const descartados = await h.db.withProject(VACAS, (sql) =>
      cancelarEnviosDeEjecucion(sql, String(runId), 'no me gusta el gancho'),
    )

    expect(descartados).toBe(1)
    const pub = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ state: string; last_error: { motivo: string } }>(
        `select state, last_error from publications`,
      ),
    )
    expect(pub.state).toBe('cancelled')
    expect(pub.last_error.motivo).toBe('no me gusta el gancho')
  }, 60_000)
})

describe('la cuenta pertenece al proyecto', () => {
  /**
   * El criterio de aceptación: intentar publicar con la cuenta de otro proyecto
   * se aborta. Aquí el token se ha reasignado sin que nadie lo note.
   */
  it('si la credencial apunta a otra cuenta, se aborta y se alerta', async () => {
    await crearCanal(VACAS, 'cuenta-vacas')
    await crearGuion(VACAS)
    await ejecutar(VACAS)

    espia.configurar({ cuenta: { externalAccountId: 'cuenta-ropa', handle: '@ropa' } })
    await aprobarTodo(VACAS)

    expect(espia.envios).toHaveLength(0)
    const pub = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ state: string; last_error: { motivo: string } }>(
        `select state, last_error from publications`,
      ),
    )
    expect(pub.state).toBe('failed')
    expect(pub.last_error.motivo).toContain('cuenta-ropa')

    const alerta = await h.db.withProject(VACAS, (sql) =>
      sql.maybeOne<{ severity: string }>(
        `select severity from events where kind = 'publish.account_mismatch'`,
      ),
    )
    expect(alerta?.severity).toBe('error')
  }, 60_000)

  it('un canal revocado no publica', async () => {
    const canal = await crearCanal(VACAS)
    await crearGuion(VACAS)
    await ejecutar(VACAS)
    await h.db.withProject(VACAS, (sql) =>
      sql.query(`update channels set status = 'revoked' where id = $1`, [canal]),
    )
    await aprobarTodo(VACAS)

    expect(espia.envios).toHaveLength(0)
    const pub = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ state: string }>(`select state from publications`),
    )
    expect(pub.state).toBe('failed')
  }, 60_000)

  it('sin canal conectado no se planifica nada', async () => {
    await crearGuion(VACAS)
    await ejecutar(VACAS)
    expect(await h.db.withProject(VACAS, (sql) => sql.query(`select 1 from publications`))).toEqual(
      [],
    )
  }, 60_000)

  it('un guion rechazado no llega a publicarse', async () => {
    await crearCanal(VACAS)
    const g = await crearGuion(VACAS)
    await h.db.withProject(VACAS, (sql) =>
      sql.query(`update scripts set status = 'rejected' where id = $1`, [g]),
    )
    await ejecutar(VACAS)
    expect(await h.db.withProject(VACAS, (sql) => sql.query(`select 1 from publications`))).toEqual(
      [],
    )
  }, 60_000)
})

describe('planificar dos veces no duplica el envío', () => {
  it('la misma pareja guion-canal solo produce una publicación', async () => {
    await crearCanal(VACAS)
    await crearGuion(VACAS)
    await ejecutar(VACAS)
    await ejecutar(VACAS)

    const filas = await h.db.withProject(VACAS, (sql) => sql.query(`select 1 from publications`))
    expect(filas).toHaveLength(1)
  }, 90_000)
})

describe('aislamiento', () => {
  it('los envíos de Vacas no los ve Ropa infantil', async () => {
    await crearCanal(VACAS)
    await crearGuion(VACAS)
    await ejecutar(VACAS)
    await aprobarTodo(VACAS)

    expect(
      await h.db.withProject(VACAS, (sql) => sql.query(`select 1 from publications`)),
    ).toHaveLength(1)
    expect(await h.db.withProject(OTRO, (sql) => sql.query(`select 1 from publications`))).toEqual(
      [],
    )
    expect(await h.db.withProject(OTRO, (sql) => sql.query(`select 1 from channels`))).toEqual([])
  }, 60_000)
})

// ---------------------------------------------------------------------------
// Qué vídeo se sube
// ---------------------------------------------------------------------------

/**
 * El hueco que dejaba a YouTube sin nada que subir.
 *
 * `publications.media_path` existía desde la migración 0008 y no lo rellenaba
 * nadie, porque ninguna columna decía que ESTE vídeo salió de ESE guion. El
 * adaptador prefería fallar —«este envío no tiene ningún vídeo asociado»— antes
 * que coger el render más reciente y arriesgarse a publicar el vídeo equivocado.
 */
describe('qué vídeo se sube', () => {
  it('el envío apunta al archivo que salió de su guion', async () => {
    await crearCanal(VACAS)
    const guion = await crearGuion(VACAS)
    const rutas = await crearVideoDelGuion(VACAS, guion, ['9:16'])

    await ejecutar(VACAS)

    const pub = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ media_path: string | null; render_id: string | null; script_id: string }>(
        `select media_path, render_id, script_id from publications`,
      ),
    )
    expect(pub.media_path).toBe(rutas['9:16'])
    expect(pub.render_id).not.toBeNull()
    expect(pub.script_id).toBe(guion)
  }, 60_000)

  /**
   * Sin esta atadura, la bandeja de aprobaciones solo puede enseñar el nombre
   * del paso —`publish.send`— y quien aprueba lo hace a ciegas. La columna
   * existía desde la migración 0008 y no la rellenaba nadie.
   */
  it('el envío recuerda de qué ejecución salió, que es por dónde lo ve quien aprueba', async () => {
    await crearCanal(VACAS)
    await crearGuion(VACAS)

    await ejecutar(VACAS)

    const fila = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ run_id: string | null; aprobacion: string | null }>(
        `select p.run_id,
                (select a.run_id from approvals a where a.status = 'pending' limit 1) as aprobacion
           from publications p`,
      ),
    )
    expect(fila.run_id).not.toBeNull()
    expect(fila.run_id).toBe(fila.aprobacion)
  }, 60_000)

  it('cada plataforma se lleva el formato que le toca', async () => {
    await crearCanalEn(VACAS, 'youtube')
    await crearCanalEn(VACAS, 'tiktok')
    const guion = await crearGuion(VACAS)
    const rutas = await crearVideoDelGuion(VACAS, guion, ['9:16', '16:9'])

    await ejecutar(VACAS)

    const envios = await h.db.withProject(VACAS, (sql) =>
      sql.query<{ platform: string; media_path: string }>(
        `select platform, media_path from publications`,
      ),
    )
    const porPlataforma = Object.fromEntries(envios.map((e) => [e.platform, e.media_path]))
    // Un 16:9 en TikTok y un 9:16 en el canal de YouTube no son el mismo error,
    // pero los dos son el vídeo equivocado en el sitio equivocado.
    expect(porPlataforma['youtube']).toBe(rutas['16:9'])
    expect(porPlataforma['tiktok']).toBe(rutas['9:16'])
  }, 60_000)

  it('si falta el formato preferido, sube el que hay antes que no subir nada', async () => {
    await crearCanalEn(VACAS, 'youtube')
    const guion = await crearGuion(VACAS)
    const rutas = await crearVideoDelGuion(VACAS, guion, ['9:16'])

    await ejecutar(VACAS)

    const pub = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ media_path: string }>(`select media_path from publications`),
    )
    // YouTube prefiere horizontal, pero un vertical de menos de tres minutos es
    // un Short perfectamente legítimo. No subir nada sí sería un fallo.
    expect(pub.media_path).toBe(rutas['9:16'])
  }, 60_000)

  it('sin vídeo el envío se planifica igual, pero lo dice en voz alta', async () => {
    await crearCanal(VACAS)
    await crearGuion(VACAS)

    await ejecutar(VACAS)

    const pub = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ media_path: string | null; render_id: string | null }>(
        `select media_path, render_id from publications`,
      ),
    )
    expect(pub.media_path).toBeNull()
    expect(pub.render_id).toBeNull()

    // Avisar al planificar es avisar cuando todavía se puede renderizar. El
    // adaptador se enteraría horas después, cuando ya solo queda mirar el error.
    const aviso = await h.db.withProject(VACAS, (sql) =>
      sql.maybeOne<{ severity: string; summary: string }>(
        `select severity, summary from events where kind = 'publish.sin_video'`,
      ),
    )
    expect(aviso?.severity).toBe('warn')
    expect(aviso?.summary).toMatch(/no tiene ningún render/i)

    const paso = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ output: { conVideo: number; sinVideo: number } }>(
        `select output from run_steps where step_key = 'plan'`,
      ),
    )
    expect(paso.output.conVideo).toBe(0)
    expect(paso.output.sinVideo).toBe(1)
  }, 60_000)

  it('el vídeo de otro guion no se cuela en este envío', async () => {
    await crearCanal(VACAS)
    const viejo = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ id: string }>(
        `insert into scripts (project_id, hook, sections, status, created_at)
         values ($1,'Gancho viejo','[]'::jsonb,'draft', now() - interval '1 hour')
         returning id`,
        [VACAS],
      ),
    )
    await crearVideoDelGuion(VACAS, viejo.id, ['9:16'])
    const nuevo = await crearGuion(VACAS, 'Gancho de hoy')

    await ejecutar(VACAS)

    const pub = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ script_id: string; media_path: string | null }>(
        `select script_id, media_path from publications`,
      ),
    )
    expect(pub.script_id).toBe(nuevo)
    // Publicar el vídeo del guion de ayer con el texto del de hoy es peor que
    // no publicar: nadie lo miraría dos veces para descubrirlo.
    expect(pub.media_path).toBeNull()
  }, 60_000)
})
