import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ProjectId } from '@contentos/core'
import { guardarObjeto, huellaDe } from '@contentos/db'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import { createRun, tick, type EngineDeps } from '@contentos/engine'
import type {
  MediaStack,
  QuotaStore,
  SpeechProvider,
  SpeechRequest,
  TranscribeRequest,
  TranscriptionProvider,
} from '@contentos/media'
import type {
  Availability,
  Edl,
  RenderCapabilities,
  RenderRequest,
  RenderResult,
  VideoRenderer,
} from '@contentos/video'
import { parseEdl } from '@contentos/video'
import { VIDEO_DIGEST_WORKFLOW, VIDEO_WORKFLOW, createRegistry } from '../builtin'
import type { MediaDeps } from '../media/handlers'
import { rotuloDeFuente } from './handlers'

/**
 * Motor de mentira: escribe un fichero minúsculo en vez de codificar.
 *
 * El render de verdad ya está probado en @contentos/video contra FFmpeg y
 * Remotion reales. Aquí interesa el CABLEADO: que el timeline se construya con
 * los hallazgos correctos, que se persista, que cada formato se registre y que
 * un fallo en uno no arrastre a los demás.
 */
class FakeRenderer implements VideoRenderer {
  renders: { aspect: string; slug: string; edl: Edl }[] = []
  fallarEn = new Set<string>()
  /** Para simular un render que no cabe en `objects` (techo de 8 MB). */
  bytesDeclarados: number | null = null
  /** Lo que pesa cada render por orden, para simular el segundo intento. */
  pesos: number[] = []
  techos: (number | undefined)[] = []

  constructor(
    readonly name: string,
    readonly capabilities: RenderCapabilities,
    private readonly disponible: Availability = { ok: true, version: '1.0-fake' },
  ) {}

  async isAvailable(): Promise<Availability> {
    return this.disponible
  }

  async render(req: RenderRequest): Promise<RenderResult> {
    if (this.fallarEn.has(req.aspect)) {
      throw new Error(`fallo simulado en ${req.aspect}`)
    }
    this.renders.push({ aspect: req.aspect, slug: req.edl.slug, edl: req.edl })
    this.techos.push(req.maxBytes)
    await writeFile(req.outputPath, 'mp4-de-mentira', 'utf8')
    return {
      outputPath: req.outputPath,
      bytes: this.pesos.shift() ?? this.bytesDeclarados ?? 14,
      width: 1080,
      height: 1920,
      durationMs: req.edl.durationMs,
      elapsedMs: 5,
      renderer: this.name,
      engineVersion: '1.0-fake',
      costCents: 0,
    }
  }
}

const TODO: RenderCapabilities = {
  animatedText: true,
  highlightedCaptions: true,
  compositing: true,
  kenBurns: true,
  audioDucking: true,
  resumable: false,
}

let h: TestHarness
let VACAS: ProjectId
let OTRO: ProjectId
let renderer: FakeRenderer
let outDir: string
/** La capa de medios, solo en las pruebas de voz: el resto monta sin ella. */
let medios: MediaDeps | undefined

function deps(): EngineDeps {
  return {
    db: h.db,
    registry: createRegistry({
      video: { renderers: [renderer], outDir, publicDir: outDir, workDir: outDir },
      ...(medios ? { media: medios } : {}),
    }),
    worker: 'test',
  }
}

async function ejecutar(projectId: ProjectId): Promise<void> {
  await createRun(h.db, {
    projectId,
    spec: VIDEO_DIGEST_WORKFLOW,
    trigger: { type: 'manual', detail: { origin: 'user' } },
  })
  for (let i = 0; i < 10; i++) {
    // El render vive en el carril `local`: hay que drenar ambos.
    const r = await tick(deps(), {
      batch: 5,
      lanes: ['inline', 'heavy', 'local'],
      concurrencyPerProject: 4,
    })
    if (r.processed === 0 && r.runsCreated === 0) break
  }
}

const sembrarHallazgo = (p: ProjectId, title: string, evidencia = 1) =>
  h.db.withProject(p, (sql) =>
    sql.query(
      `insert into knowledge_items (project_id, title, url, evidence_count, observed_at)
       values ($1, $2, $3, $4, now())`,
      [p, title, `https://ejemplo.es/${encodeURIComponent(title.slice(0, 20))}`, evidencia],
    ),
  )

beforeAll(async () => {
  h = await createTestDb()
  VACAS = await h.createProject('vacas', 'Vacas')
  OTRO = await h.createProject('ropa', 'Ropa infantil')
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  outDir = await mkdtemp(join(tmpdir(), 'contentos-video-test-'))
}, 60_000)

afterAll(async () => await h?.close())

beforeEach(async () => {
  renderer = new FakeRenderer('fake', TODO)
  medios = undefined
  for (const t of [
    'jobs',
    'runs',
    'video_renders',
    'video_edls',
    'scripts',
    'knowledge_items',
    'sources',
    'events',
    'assets',
    'objects',
  ]) {
    await h.db.withSystem((sql) => sql.query(`delete from ${t}`))
  }
})

describe('de la investigación al vídeo', () => {
  /** El bucle completo de la fase 2, sin intervención humana. */
  it('convierte los hallazgos en un timeline y lo renderiza', async () => {
    await sembrarHallazgo(VACAS, 'Una vaca produce 1400 litros al año', 3)
    await sembrarHallazgo(VACAS, 'Pastoreo rotacional en Galicia', 1)

    await ejecutar(VACAS)

    const edls = await h.db.withProject(VACAS, (sql) =>
      sql.query<{ id: string; slug: string; duration_ms: number }>(
        `select id, slug, duration_ms from video_edls`,
      ),
    )
    expect(edls).toHaveLength(1)
    expect(edls[0]?.slug).toMatch(/^vacas-\d{4}-\d{2}-\d{2}$/)

    const renders = await h.db.withProject(VACAS, (sql) =>
      sql.query<{ aspect: string; status: string; renderer: string; bytes: string }>(
        `select aspect, status, renderer, bytes from video_renders`,
      ),
    )
    expect(renders).toHaveLength(1)
    expect(renders[0]?.status).toBe('done')
    expect(renders[0]?.aspect).toBe('9:16')
    expect(renders[0]?.renderer).toBe('fake')
  })

  /** Migración 0026: el vídeo no puede quedarse solo en el disco de un runner. */
  it('el vídeo renderizado queda guardado en objects, no solo en disco', async () => {
    await sembrarHallazgo(VACAS, 'Un vídeo que sobrevive al runner', 2)

    await ejecutar(VACAS)

    const render = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ object_key: string | null; status: string }>(
        `select object_key, status from video_renders limit 1`,
      ),
    )
    expect(render.status).toBe('done')
    expect(render.object_key).toBeTruthy()

    const objeto = await h.db.withProject(VACAS, (sql) =>
      sql.maybeOne<{ mime_type: string; bytes: string }>(
        `select mime_type, bytes from objects where key = $1`,
        [render.object_key],
      ),
    )
    expect(objeto?.mime_type).toBe('video/mp4')
  })

  it('el hallazgo más corroborado va primero', async () => {
    await sembrarHallazgo(VACAS, 'Poco corroborado', 1)
    await sembrarHallazgo(VACAS, 'Muy corroborado', 9)

    await ejecutar(VACAS)

    const edl = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ spec: unknown }>(`select spec from video_edls limit 1`),
    )
    const spec = parseEdl(edl.spec)
    const primero = spec.layers.find((l) => l.id === 'titulo-1')
    expect(primero?.kind).toBe('text')
    if (primero?.kind === 'text') expect(primero.text).toBe('Muy corroborado')
  })

  /** Un hallazgo sin fuente no es investigación: la procedencia viaja con el vídeo. */
  it('guarda la procedencia de cada titular', async () => {
    await sembrarHallazgo(VACAS, 'Con enlace', 2)
    await ejecutar(VACAS)

    const edl = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ spec: unknown }>(`select spec from video_edls limit 1`),
    )
    expect(parseEdl(edl.spec).provenance['titulo-1']).toMatch(/^https:\/\/ejemplo\.es\//)
  })

  it('sin hallazgos no inventa un vídeo', async () => {
    await ejecutar(VACAS)
    const edls = await h.db.withProject(VACAS, (sql) => sql.query(`select 1 from video_edls`))
    expect(edls).toHaveLength(0)
    expect(renderer.renders).toHaveLength(0)
  })

  it('el run termina bien aunque no haya material', async () => {
    await ejecutar(VACAS)
    const runs = await h.db.withProject(VACAS, (sql) =>
      sql.query<{ status: string }>(`select status from runs`),
    )
    expect(runs[0]?.status).toBe('succeeded')
  })
})

describe('multiformato', () => {
  it('un solo timeline produce los tres formatos', async () => {
    await sembrarHallazgo(VACAS, 'Noticia para tres formatos', 2)

    await createRun(h.db, {
      projectId: VACAS,
      spec: {
        ...VIDEO_DIGEST_WORKFLOW,
        steps: VIDEO_DIGEST_WORKFLOW.steps.map((s) =>
          s.key === 'plan'
            ? { ...s, with: { hours: 24, maxItems: 5, formats: ['9:16', '1:1', '16:9'] } }
            : s,
        ),
      },
      trigger: { type: 'manual', detail: { origin: 'user' } },
    })
    for (let i = 0; i < 10; i++) {
      const r = await tick(deps(), {
        batch: 5,
        lanes: ['inline', 'heavy', 'local'],
        concurrencyPerProject: 4,
      })
      if (r.processed === 0 && r.runsCreated === 0) break
    }

    const renders = await h.db.withProject(VACAS, (sql) =>
      sql.query<{ aspect: string }>(`select aspect from video_renders order by aspect`),
    )
    // Conjunto, no lista ordenada: el orden lexicográfico de '16:9' frente a
    // '1:1' es contraintuitivo y no es lo que se está comprobando.
    expect(new Set(renders.map((r) => r.aspect))).toEqual(new Set(['9:16', '1:1', '16:9']))

    // Un solo timeline: el pensamiento se hizo una vez.
    const edls = await h.db.withProject(VACAS, (sql) => sql.query(`select 1 from video_edls`))
    expect(edls).toHaveLength(1)
  })

  /** Un formato roto no puede llevarse por delante los que sí salieron. */
  it('un formato que falla no invalida los demás', async () => {
    renderer.fallarEn.add('1:1')
    await sembrarHallazgo(VACAS, 'Noticia', 2)

    await createRun(h.db, {
      projectId: VACAS,
      spec: {
        ...VIDEO_DIGEST_WORKFLOW,
        steps: VIDEO_DIGEST_WORKFLOW.steps.map((s) =>
          s.key === 'plan'
            ? { ...s, with: { hours: 24, maxItems: 5, formats: ['9:16', '1:1'] } }
            : s,
        ),
      },
      trigger: { type: 'manual', detail: { origin: 'user' } },
    })
    for (let i = 0; i < 10; i++) {
      const r = await tick(deps(), {
        batch: 5,
        lanes: ['inline', 'heavy', 'local'],
        concurrencyPerProject: 4,
      })
      if (r.processed === 0 && r.runsCreated === 0) break
    }

    const renders = await h.db.withProject(VACAS, (sql) =>
      sql.query<{ aspect: string; status: string }>(
        `select aspect, status from video_renders order by aspect`,
      ),
    )
    expect(renders.find((r) => r.aspect === '9:16')?.status).toBe('done')
    expect(renders.find((r) => r.aspect === '1:1')?.status).toBe('failed')
  })
})

describe('aislamiento del vídeo', () => {
  /** El requisito CRÍTICO también aquí: los vídeos de una marca no son de otra. */
  it('el vídeo de Vacas no lo ve Ropa infantil', async () => {
    await sembrarHallazgo(VACAS, 'Secreto de las vacas', 2)
    await ejecutar(VACAS)

    const deVacas = await h.db.withProject(VACAS, (sql) => sql.query(`select 1 from video_edls`))
    const deOtro = await h.db.withProject(OTRO, (sql) => sql.query(`select 1 from video_edls`))
    expect(deVacas).toHaveLength(1)
    expect(deOtro).toHaveLength(0)

    const rendersOtro = await h.db.withProject(OTRO, (sql) =>
      sql.query(`select 1 from video_renders`),
    )
    expect(rendersOtro).toHaveLength(0)
  })

  it('un proyecto solo usa SUS hallazgos para su vídeo', async () => {
    await sembrarHallazgo(VACAS, 'Titular de vacas', 5)
    await sembrarHallazgo(OTRO, 'Titular de ropa', 9)

    await ejecutar(VACAS)

    const edl = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ spec: unknown }>(`select spec from video_edls limit 1`),
    )
    const textos = parseEdl(edl.spec)
      .layers.filter((l) => l.kind === 'text')
      .map((l) => (l.kind === 'text' ? l.text : ''))
      .join(' ')
    expect(textos).toContain('Titular de vacas')
    // Aunque el de ropa tuviera más evidencia, no cruza la frontera.
    expect(textos).not.toContain('Titular de ropa')
  })
})

describe('elección de motor', () => {
  it('registra qué motor se usó y qué capacidades faltaron', async () => {
    const limitado = new FakeRenderer('limitado', {
      ...TODO,
      animatedText: false,
    })
    renderer = limitado
    await sembrarHallazgo(VACAS, 'Noticia con texto animado', 2)
    await ejecutar(VACAS)

    const render = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ renderer: string; missing: string[] }>(
        `select renderer, missing from video_renders limit 1`,
      ),
    )
    expect(render.renderer).toBe('limitado')
    // Se renderiza igual, pero queda constancia de qué se perdió.
    expect(render.missing).toContain('animatedText')
  })

  it('sin ningún motor disponible, el paso falla con un mensaje accionable', async () => {
    renderer = new FakeRenderer('caido', TODO, { ok: false, reason: 'no instalado' })
    await sembrarHallazgo(VACAS, 'Noticia', 2)
    await ejecutar(VACAS)

    const paso = await h.db.withProject(VACAS, (sql) =>
      sql.maybeOne<{ status: string; error: { message: string } }>(
        `select status, error from run_steps where step_key = 'render'`,
      ),
    )
    expect(paso?.status).toBe('failed')
    expect(paso?.error.message).toMatch(/FFmpeg|Remotion|motor de vídeo/i)
  })

  it('sin R2 pide de entrada un peso que quepa y, si se pasa, reintenta más bajo', async () => {
    renderer.pesos = [9 * 1024 * 1024, 7 * 1024 * 1024]
    await sembrarHallazgo(VACAS, 'Noticia con vídeo de muchos clips', 2)
    await ejecutar(VACAS)

    expect(renderer.techos).toHaveLength(2)
    expect(renderer.techos[0]).toBeLessThan(8 * 1024 * 1024)
    expect(renderer.techos[1]).toBeLessThan(renderer.techos[0]!)
    const render = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ status: string }>(`select status from video_renders limit 1`),
    )
    expect(render.status).toBe('done')
  })

  /** Migración 0026: si no cabe en `objects`, no hay dónde guardarlo de verdad. */
  it('un vídeo de más de 8 MB falla el paso en vez de quedarse solo en disco', async () => {
    renderer.bytesDeclarados = 9 * 1024 * 1024
    await sembrarHallazgo(VACAS, 'Noticia con vídeo demasiado grande', 2)
    await ejecutar(VACAS)

    const render = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ status: string; object_key: string | null; error: { message: string } }>(
        `select status, object_key, error from video_renders limit 1`,
      ),
    )
    expect(render.status).toBe('failed')
    expect(render.object_key).toBeNull()
    expect(render.error.message).toMatch(/8/)

    const paso = await h.db.withProject(VACAS, (sql) =>
      sql.maybeOne<{ status: string }>(`select status from run_steps where step_key = 'render'`),
    )
    expect(paso?.status).toBe('failed')
  })
})

/**
 * El guion escrito, montado en vídeo.
 *
 * Se prueba con `VIDEO_WORKFLOW` y no con `CONTENT_WORKFLOW` a propósito: ahí el
 * guion lo escribe un modelo, y lo que se comprueba aquí es el tramo que va
 * DESPUÉS de escribirlo. Meter un proveedor de modelos de mentira en medio
 * cambiaría el sujeto de la prueba y añadiría una forma más de fallar que no
 * tiene nada que ver con montar un vídeo.
 *
 * Y es el ciclo de verdad, el que lanza GINO cuando le dicen «monta el vídeo»,
 * no una copia escrita para la prueba: una copia se queda igual cuando el
 * original cambia, y entonces lo verde deja de significar nada.
 */
async function ejecutarGuion(projectId: ProjectId): Promise<void> {
  await createRun(h.db, {
    projectId,
    spec: VIDEO_WORKFLOW,
    trigger: { type: 'manual', detail: { origin: 'user' } },
  })
  for (let i = 0; i < 10; i++) {
    const r = await tick(deps(), {
      batch: 5,
      lanes: ['inline', 'heavy', 'local'],
      concurrencyPerProject: 4,
    })
    if (r.processed === 0 && r.runsCreated === 0) break
  }
}

interface GuionSembrado {
  hook?: string
  secciones?: { heading?: string; text: string }[]
  citas?: { text: string; knowledgeItemId: string }[]
  cta?: string
  status?: string
}

const sembrarGuion = (p: ProjectId, g: GuionSembrado = {}) =>
  h.db.withProject(p, (sql) =>
    sql.one<{ id: string }>(
      `insert into scripts (project_id, hook, sections, cta, citations, status)
       values ($1, $2, $3::jsonb, $4, $5::jsonb, $6) returning id`,
      [
        p,
        g.hook ?? 'Un gancho que funciona',
        JSON.stringify(g.secciones ?? [{ text: 'La primera cosa que hay que contar' }]),
        g.cta ?? null,
        JSON.stringify(g.citas ?? []),
        g.status ?? 'draft',
      ],
    ),
  )

describe('del guion al vídeo', () => {
  it('el timeline recuerda de qué guion salió, y se renderiza', async () => {
    const guion = await sembrarGuion(VACAS, {
      hook: 'Lo que nadie te cuenta del pastoreo',
      secciones: [{ text: 'Una vaca en rotación come mejor' }, { text: 'Y el suelo lo agradece' }],
      cta: 'Sígueme para más',
    })

    await ejecutarGuion(VACAS)

    const edl = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ id: string; script_id: string; source: string; spec: unknown }>(
        `select id, script_id, source, spec from video_edls`,
      ),
    )
    // La columna que no existía: sin ella, el envío no sabe qué archivo subir.
    expect(edl.script_id).toBe(guion.id)
    expect(edl.source).toBe('agent:script')

    const textos = parseEdl(edl.spec)
      .layers.filter((l) => l.kind === 'text')
      .map((l) => (l.kind === 'text' ? l.text : ''))
      .join(' ')
    expect(textos).toContain('Lo que nadie te cuenta del pastoreo')
    expect(textos).toContain('Una vaca en rotación come mejor')
    expect(textos).toContain('Sígueme para más')

    const render = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ status: string; aspect: string; output_path: string }>(
        `select status, aspect, output_path from video_renders`,
      ),
    )
    expect(render.status).toBe('done')
    expect(render.aspect).toBe('9:16')
  })

  it('el mismo guion dos veces no produce dos vídeos', async () => {
    await sembrarGuion(VACAS)

    await ejecutarGuion(VACAS)
    await ejecutarGuion(VACAS)

    // El reloj llama a esto a diario. Un timeline por vuelta sería un render por
    // vuelta y, al final, el mismo vídeo publicado varias veces.
    const edls = await h.db.withProject(VACAS, (sql) =>
      sql.query<{ id: string }>(`select id from video_edls`),
    )
    expect(edls).toHaveLength(1)
  })

  it('la fuente de la cita acaba escrita en el vídeo', async () => {
    const fuente = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ id: string }>(
        `insert into sources (project_id, kind, uri, label)
         values ($1, 'web', 'https://ejemplo.es/informe', 'Informe Ganadero') returning id`,
        [VACAS],
      ),
    )
    const hallazgo = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ id: string }>(
        `insert into knowledge_items (project_id, source_id, title, url, observed_at)
         values ($1, $2, 'Consumo medio por cabeza', 'https://ejemplo.es/informe', now())
         returning id`,
        [VACAS, fuente.id],
      ),
    )
    await sembrarGuion(VACAS, {
      secciones: [{ text: 'Cada vaca bebe 100 litros de agua al día, dice el informe' }],
      citas: [{ text: 'bebe 100 litros de agua', knowledgeItemId: hallazgo.id }],
    })

    await ejecutarGuion(VACAS)

    const edl = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ spec: unknown }>(`select spec from video_edls`),
    )
    const spec = parseEdl(edl.spec)
    // La atribución no viaja en la sección —`sections` solo guarda texto— sino
    // en `citations`. Que llegue hasta aquí es lo que prueba que se juntan.
    expect(spec.provenance['texto-1']).toBe('Informe Ganadero')
    const rotulos = spec.layers
      .filter((l) => l.kind === 'text')
      .map((l) => (l.kind === 'text' ? l.text : ''))
    expect(rotulos.some((t) => t.includes('Informe Ganadero'))).toBe(true)
  })

  it('sin guion no se inventa un vídeo', async () => {
    await ejecutarGuion(VACAS)

    const edls = await h.db.withProject(VACAS, (sql) => sql.query(`select id from video_edls`))
    expect(edls).toHaveLength(0)

    const paso = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ status: string; output: { motivo: string | null } }>(
        `select status, output from run_steps where step_key = 'video'`,
      ),
    )
    // No es un fallo: no había nada que montar. El paso dice por qué.
    expect(paso.status).toBe('succeeded')
    expect(paso.output.motivo).toMatch(/no hay guion/i)
  })

  it('un guion rechazado no se monta', async () => {
    await sembrarGuion(VACAS, { status: 'rejected' })

    await ejecutarGuion(VACAS)

    const edls = await h.db.withProject(VACAS, (sql) => sql.query(`select id from video_edls`))
    // Rechazar un guion y encontrárselo publicado sería el peor fallo posible
    // del sistema: el humano dijo que no y la máquina lo sacó igual.
    expect(edls).toHaveLength(0)
  })

  it('un proyecto no monta el guion del vecino', async () => {
    await sembrarGuion(OTRO, { hook: 'Gancho de ropa infantil' })

    await ejecutarGuion(VACAS)

    const edls = await h.db.withSystem((sql) =>
      sql.query<{ id: string }>(`select id from video_edls`),
    )
    expect(edls).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------
// Voz en off, fotos de la marca y música
// ---------------------------------------------------------------------------

/** Voz de mentira: devuelve unos bytes y una duración fija, y apunta qué narró. */
class VozFalsa implements SpeechProvider {
  readonly locality = 'cloud' as const
  readonly dailyLimit = null
  pedidos: SpeechRequest[] = []
  fallar = false

  constructor(
    readonly name = 'voz-falsa',
    readonly free = true,
  ) {}

  async isAvailable(): Promise<Availability> {
    return { ok: true }
  }

  async synthesize(req: SpeechRequest) {
    this.pedidos.push(req)
    if (this.fallar) throw new Error('la voz se cayó')
    return {
      value: {
        bytes: new TextEncoder().encode(`mp3:${req.text}`),
        mimeType: 'audio/mpeg',
        durationMs: 4000,
      },
      usage: {
        provider: this.name,
        locality: 'cloud' as const,
        free: true,
        costCents: 0,
        units: 1,
        unitType: 'requests' as const,
        elapsedMs: 1,
      },
    }
  }
}

/** Transcriptor de mentira: cuándo sonó cada palabra de «Hola a todos. Primera idea. Adiós.». */
class OidoFalso implements TranscriptionProvider {
  readonly name = 'oido-falso'
  readonly free = true
  readonly locality = 'cloud' as const
  readonly dailyLimit = null
  readonly maxBytes = 25_000_000
  pedidos: TranscribeRequest[] = []

  async isAvailable(): Promise<Availability> {
    return { ok: true }
  }

  async transcribe(req: TranscribeRequest) {
    this.pedidos.push(req)
    return {
      value: {
        text: 'Hola a todos. Primera idea. Adiós.',
        cues: [],
        words: [
          { text: 'Hola', fromMs: 0, toMs: 300 },
          { text: 'a', fromMs: 300, toMs: 400 },
          { text: 'todos', fromMs: 400, toMs: 900 },
          { text: 'Primera', fromMs: 2000, toMs: 2500 },
          { text: 'idea', fromMs: 2500, toMs: 3000 },
          { text: 'Adiós', fromMs: 3500, toMs: 4000 },
        ],
        language: 'es',
        durationMs: 4000,
        model: 'falso',
      },
      usage: {
        provider: this.name,
        locality: 'cloud' as const,
        free: true,
        costCents: 0,
        units: 4,
        unitType: 'seconds' as const,
        elapsedMs: 1,
      },
    }
  }
}

const cuotaMemoria = (): QuotaStore => {
  const datos = new Map<string, number>()
  return {
    usedToday: async (p) => ({ requests: datos.get(p) ?? 0 }),
    record: async (p, u) => {
      datos.set(p, (datos.get(p) ?? 0) + (u.requests ?? 0))
    },
  }
}

function conMedios(voz: VozFalsa | VozFalsa[], oido: OidoFalso, allowPaidVoice = false): void {
  medios = {
    stack: {
      probe: {} as MediaStack['probe'],
      transcription: [oido],
      multimodal: [],
      imageGen: [],
      ocr: [],
      bancos: [],
      speech: [voz].flat(),
      allowPaid: false,
      allowPaidVoice,
    },
    workDir: outDir,
    quota: cuotaMemoria(),
  }
}

/** Un archivo de la Biblioteca, guardado en `objects` como los sube la web. */
const sembrarArchivo = (
  p: ProjectId,
  kind: 'image' | 'audio',
  filename: string,
  contenido: string,
): Promise<string> =>
  h.db.withProject(p, async (sql) => {
    const body = new TextEncoder().encode(contenido)
    const objeto = await guardarObjeto(sql, p, {
      body,
      mimeType: kind === 'image' ? 'image/jpeg' : 'audio/mpeg',
      carpeta: kind === 'image' ? 'imagenes' : 'audio',
      origin: 'upload',
    })
    await sql.query(
      `insert into assets (project_id, kind, origin, storage_key, filename, bytes, checksum, status)
       values ($1,$2,'upload',$3,$4,$5,$6,'ready')`,
      [p, kind, objeto.key, filename, objeto.bytes, Buffer.from(huellaDe(body), 'hex')],
    )
    return objeto.key
  })

const specDelVideo = async (p: ProjectId): Promise<Edl> =>
  parseEdl(
    (await h.db.withProject(p, (sql) => sql.one<{ spec: unknown }>(`select spec from video_edls`)))
      .spec,
  )

const capa = (edl: Edl, id: string) => edl.layers.find((l) => l.id === id)
const srcDe = (edl: Edl, id: string): string | null => {
  const l = capa(edl, id)
  return l && 'src' in l ? l.src : null
}

const estadoDelRender = async (p: ProjectId): Promise<string> =>
  (
    await h.db.withProject(p, (sql) =>
      sql.one<{ status: string }>(`select status from video_renders`),
    )
  ).status

describe('voz en off, fotos y música', () => {
  const GUION = { hook: 'Hola a todos', secciones: [{ text: 'Primera idea' }], cta: 'Adiós' }

  it('el guion sale narrado, con subtítulos, las fotos de la marca y su música', async () => {
    const voz = new VozFalsa()
    const oido = new OidoFalso()
    conMedios(voz, oido)
    const foto = await sembrarArchivo(VACAS, 'image', 'vacas-en-el-prado.jpg', 'foto-1')
    // Un rótulo más reciente que la foto: lleva su propio texto, no vale de fondo.
    const rotulo = await sembrarArchivo(VACAS, 'image', 'rotulo.jpg', 'rotulo-1')
    await h.db.withSystem((sql) =>
      sql.query(`update assets set generator = 'ffmpeg-rotulo' where storage_key = $1`, [rotulo]),
    )
    const musica = await sembrarArchivo(VACAS, 'audio', 'Música de fondo.mp3', 'cancion')
    // Un audio cualquiera no es música: no puede acabar sonando de fondo.
    await sembrarArchivo(VACAS, 'audio', 'nota-de-voz.mp3', 'nota')
    await sembrarGuion(VACAS, GUION)

    await ejecutarGuion(VACAS)

    // Todo de una vez y con la puntuación que marca las pausas.
    expect(voz.pedidos.map((r) => r.text)).toEqual(['Hola a todos. Primera idea. Adiós.'])
    expect(oido.pedidos[0]?.wordTimestamps).toBe(true)

    const edl = await specDelVideo(VACAS)
    expect(srcDe(edl, 'voz')).toMatch(/^objeto:audio\//)
    expect(srcDe(edl, 'img-0')).toBe(`objeto:${foto}`)
    expect(srcDe(edl, 'musica')).toBe(`objeto:${musica}`)
    // La escena entra cuando la voz empieza a decirla (2 s), no a ritmo de lectura.
    const subs = capa(edl, 'subtitulos')
    expect(subs?.kind === 'captions' ? subs.cues : []).toEqual([
      { fromMs: 2000, toMs: 3500, text: 'Primera idea.' },
    ])
    expect(edl.durationMs).toBe(4700)

    // La voz queda en la base: el render, en otra máquina, la necesita.
    const claveVoz = srcDe(edl, 'voz')!.slice('objeto:'.length)
    const guardada = await h.db.withProject(VACAS, (sql) =>
      sql.maybeOne<{ mime_type: string }>(`select mime_type from objects where key = $1`, [
        claveVoz,
      ]),
    )
    expect(guardada?.mime_type).toBe('audio/mpeg')

    // Y el motor la recibe como un archivo normal, ya bajado a la carpeta pública.
    const recibido = renderer.renders[0]!.edl
    for (const id of ['voz', 'img-0', 'musica']) {
      const src = srcDe(recibido, id)!
      expect(src.startsWith('objetos/'), id).toBe(true)
      expect(existsSync(join(outDir, src)), id).toBe(true)
    }
    expect(await estadoDelRender(VACAS)).toBe('done')
  })

  it('si la voz falla, el vídeo sale igual, sin voz, y queda avisado', async () => {
    const voz = new VozFalsa()
    voz.fallar = true
    conMedios(voz, new OidoFalso())
    await sembrarGuion(VACAS, GUION)

    await ejecutarGuion(VACAS)

    const edl = await specDelVideo(VACAS)
    expect(capa(edl, 'voz')).toBeUndefined()
    expect(capa(edl, 'texto-1')).toBeDefined()
    const avisos = await h.db.withProject(VACAS, (sql) =>
      sql.query(`select id from events where kind = 'video.voz_omitida'`),
    )
    expect(avisos).toHaveLength(1)
    expect(await estadoDelRender(VACAS)).toBe('done')
  })

  describe('con una voz de pago contratada', () => {
    const conVozDePago = (pestillo: boolean) => {
      const pago = new VozFalsa('voz-de-pago', false)
      const gratis = new VozFalsa('voz-gratis')
      conMedios([pago, gratis], new OidoFalso(), pestillo)
      return { pago, gratis }
    }
    const respaldos = () =>
      h.db.withProject(VACAS, (sql) =>
        sql.query<{ data: { proveedor: string } }>(
          `select data from events where kind = 'video.voz_respaldo'`,
        ),
      )

    it('habla ella, con la voz elegida en el proyecto, aunque la otra sea gratis', async () => {
      const { pago, gratis } = conVozDePago(true)
      await h.db.withProject(VACAS, (sql) =>
        sql.query(
          `insert into project_config_revisions (project_id, revision, config, reason, changed_by)
           values ($1, 1, $2::jsonb, 'prueba', 'test')`,
          [VACAS, JSON.stringify({ video: { voz: 'eleven:voz-elegida' } })],
        ),
      )
      await sembrarGuion(VACAS, GUION)

      try {
        await ejecutarGuion(VACAS)
      } finally {
        await h.db.withSystem((sql) => sql.query(`delete from project_config_revisions`))
      }

      expect(pago.pedidos.map((r) => r.voice)).toEqual(['eleven:voz-elegida'])
      expect(gratis.pedidos).toHaveLength(0)
      expect(await respaldos()).toHaveLength(0)
    })

    it('con el pestillo cerrado no gasta: habla la gratuita', async () => {
      const { pago, gratis } = conVozDePago(false)
      await sembrarGuion(VACAS, GUION)

      await ejecutarGuion(VACAS)

      expect(pago.pedidos).toHaveLength(0)
      expect(gratis.pedidos).toHaveLength(1)
    })

    it('si falla, el vídeo conserva la narración con la gratuita y queda dicho', async () => {
      const { pago, gratis } = conVozDePago(true)
      pago.fallar = true
      await sembrarGuion(VACAS, GUION)

      await ejecutarGuion(VACAS)

      expect(gratis.pedidos).toHaveLength(1)
      expect(capa(await specDelVideo(VACAS), 'voz')).toBeDefined()
      expect((await respaldos()).map((e) => e.data.proveedor)).toEqual(['voz-gratis'])
    })
  })

  it('el proyecto puede apagar la voz', async () => {
    const voz = new VozFalsa()
    conMedios(voz, new OidoFalso())
    await h.db.withProject(VACAS, (sql) =>
      sql.query(
        `insert into project_config_revisions (project_id, revision, config, reason, changed_by)
         values ($1, 1, $2::jsonb, 'prueba', 'test')`,
        [VACAS, JSON.stringify({ video: { voz: false } })],
      ),
    )
    await sembrarGuion(VACAS, GUION)

    try {
      await ejecutarGuion(VACAS)
    } finally {
      await h.db.withSystem((sql) => sql.query(`delete from project_config_revisions`))
    }

    expect(voz.pedidos).toHaveLength(0)
    expect(capa(await specDelVideo(VACAS), 'voz')).toBeUndefined()
  })

  it('una foto que ya no está en la Biblioteca no tumba el render', async () => {
    const foto = await sembrarArchivo(VACAS, 'image', 'borrada.jpg', 'foto-que-se-borra')
    await sembrarGuion(VACAS, GUION)
    // La fila del activo sigue, pero su contenido ya no: la carrera entre montar
    // el vídeo y que alguien limpie la Biblioteca.
    await h.db.withSystem((sql) => sql.query(`delete from objects where key = $1`, [foto]))

    await ejecutarGuion(VACAS)

    expect(srcDe(await specDelVideo(VACAS), 'img-0')).toBe(`objeto:${foto}`)
    expect(capa(renderer.renders[0]!.edl, 'img-0')).toBeUndefined()
    expect(await estadoDelRender(VACAS)).toBe('done')
    const avisos = await h.db.withProject(VACAS, (sql) =>
      sql.query(`select id from events where kind = 'video.medio_ausente'`),
    )
    expect(avisos).toHaveLength(1)
  })
})

describe('el rótulo de la fuente', () => {
  const sin = { label: null, url: null, uri: null, title: null }

  it('el nombre de la fuente manda', () => {
    expect(rotuloDeFuente({ ...sin, label: 'Informe Ganadero', url: 'https://www.a.es/x' })).toBe(
      'Informe Ganadero',
    )
  })

  /** El caso del primer vídeo narrado: tres renglones de titular en pantalla. */
  it('sin nombre, el dominio y no el titular entero', () => {
    expect(
      rotuloDeFuente({
        ...sin,
        url: 'https://www.hola.com/moda/tendencias/bebe-primavera-verano-2026/',
        title:
          'Ligera, delicada y cómoda: la nueva tendencia en ropa de bebé que conquistará la primavera-verano 2026 - HOLA',
      }),
    ).toBe('hola.com')
  })

  it('sin enlace válido, el titular recortado sin partir palabras', () => {
    const r = rotuloDeFuente({
      ...sin,
      uri: 'archivo interno',
      title: 'Ligera, delicada y cómoda: la nueva tendencia en ropa de bebé',
    })!
    expect(r.length).toBeLessThanOrEqual(40)
    expect(r.endsWith('…')).toBe(true)
    expect(r).toBe('Ligera, delicada y cómoda: la nueva…')
  })

  it('sin nada, sin rótulo', () => {
    expect(rotuloDeFuente(sin)).toBeNull()
  })
})
