import { writeFile } from 'node:fs/promises'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ProjectId } from '@contentos/core'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import { createRun, tick, type EngineDeps } from '@contentos/engine'
import type {
  Availability,
  RenderCapabilities,
  RenderRequest,
  RenderResult,
  VideoRenderer,
} from '@contentos/video'
import { parseEdl } from '@contentos/video'
import { VIDEO_DIGEST_WORKFLOW, createRegistry } from '../builtin'

/**
 * Motor de mentira: escribe un fichero minúsculo en vez de codificar.
 *
 * El render de verdad ya está probado en @contentos/video contra FFmpeg y
 * Remotion reales. Aquí interesa el CABLEADO: que el timeline se construya con
 * los hallazgos correctos, que se persista, que cada formato se registre y que
 * un fallo en uno no arrastre a los demás.
 */
class FakeRenderer implements VideoRenderer {
  renders: { aspect: string; slug: string }[] = []
  fallarEn = new Set<string>()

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
    this.renders.push({ aspect: req.aspect, slug: req.edl.slug })
    await writeFile(req.outputPath, 'mp4-de-mentira', 'utf8')
    return {
      outputPath: req.outputPath,
      bytes: 14,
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

function deps(): EngineDeps {
  return {
    db: h.db,
    registry: createRegistry(undefined, {
      renderers: [renderer],
      outDir,
      publicDir: outDir,
      workDir: outDir,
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
  for (const t of ['jobs', 'runs', 'video_renders', 'video_edls', 'knowledge_items', 'events']) {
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
})
