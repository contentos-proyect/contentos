import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { FetchOptions, FetchResult, HttpFetcher, ProjectId } from '@contentos/core'
import { ContentOsError } from '@contentos/core'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import { createRun, registerWorkflow, tick, type EngineDeps } from '@contentos/engine'
import { RESEARCH_WORKFLOW, createRegistry } from '../builtin'
import { listSources, researchSummary, searchKnowledge } from './search'

/** Fetcher de mentira: sirve lo que se le indique, sin tocar la red. */
class FakeFetcher implements HttpFetcher {
  respuestas = new Map<string, { body: string; etag?: string }>()
  peticiones: string[] = []
  fallar = new Set<string>()
  /** URLs que deben responder 304 (no modificado). */
  sinCambios = new Set<string>()

  async fetch(url: string, opts: FetchOptions = {}): Promise<FetchResult> {
    this.peticiones.push(url)
    if (this.fallar.has(url)) {
      throw new ContentOsError('fuente caída', { class: 'retryable', status: 500 })
    }
    if (this.sinCambios.has(url)) {
      return {
        status: 304,
        headers: {},
        body: '',
        etag: opts.etag ?? null,
        lastModified: null,
        notModified: true,
      }
    }
    const r = this.respuestas.get(url)
    if (!r) throw new ContentOsError('404', { class: 'terminal', status: 404 })
    return {
      status: 200,
      headers: {},
      body: r.body,
      etag: r.etag ?? null,
      lastModified: null,
      notModified: false,
    }
  }
}

const feed = (
  items: { title: string; link: string; date?: string; desc?: string }[],
) => `<?xml version="1.0"?>
<rss version="2.0"><channel><title>Fuente de prueba</title>
${items
  .map(
    (i) => `<item>
  <title>${i.title}</title>
  <link>${i.link}</link>
  <description>${i.desc ?? 'contenido'}</description>
  <pubDate>${i.date ?? 'Mon, 11 Aug 2026 10:00:00 GMT'}</pubDate>
  <guid>${i.link}</guid>
</item>`,
  )
  .join('\n')}
</channel></rss>`

let h: TestHarness
let VACAS: ProjectId
let OTRO: ProjectId
let fetcher: FakeFetcher

const URL_A = 'https://ejemplo.es/vacas.rss'
const URL_B = 'https://otra.es/ganaderia.rss'

function deps(): EngineDeps {
  return {
    db: h.db,
    registry: createRegistry({ research: { fetcher, router: null } }),
    worker: 'test',
  }
}

async function drain(max = 12): Promise<void> {
  for (let i = 0; i < max; i++) {
    const r = await tick(deps(), { batch: 5, concurrencyPerProject: 4 })
    if (r.processed === 0 && r.runsCreated === 0) break
  }
}

async function ciclo(projectId: ProjectId): Promise<void> {
  await createRun(h.db, {
    projectId,
    spec: RESEARCH_WORKFLOW,
    trigger: { type: 'schedule', detail: { origin: 'schedule' } },
  })
  await drain()
}

beforeAll(async () => {
  h = await createTestDb()
  VACAS = await h.createProject('vacas', 'Vacas')
  OTRO = await h.createProject('real-madrid', 'Real Madrid')
  await registerWorkflow(h.db, RESEARCH_WORKFLOW)
}, 60_000)

afterAll(async () => await h?.close())

beforeEach(async () => {
  fetcher = new FakeFetcher()
  for (const t of ['jobs', 'runs', 'knowledge_items', 'raw_documents', 'sources', 'events']) {
    await h.db.withSystem((sql) => sql.query(`delete from ${t}`))
  }
})

const addSource = (p: ProjectId, uri: string, extra: Record<string, unknown> = {}) =>
  h.db.withProject(p, (sql) =>
    sql.query(
      `insert into sources (project_id, kind, uri, label, trust_tier, base_interval_s)
       values ($1,'rss',$2,$3,$4,$5)`,
      [
        p,
        uri,
        (extra['label'] as string) ?? 'Fuente',
        extra['trustTier'] ?? 3,
        extra['interval'] ?? 900,
      ],
    ),
  )

describe('el escenario VACAS', () => {
  /**
   * La prueba de aceptación de la fase 2: se configura el proyecto, se activa
   * la investigación y el sistema trabaja solo. Nadie mira la pantalla.
   */
  it('encuentra hallazgos con fuente y fecha, sin intervención', async () => {
    await addSource(VACAS, URL_A, { label: 'Ejemplo Ganadero' })
    fetcher.respuestas.set(URL_A, {
      body: feed([
        { title: 'Una vaca produce 1400 litros al año', link: 'https://ejemplo.es/litros' },
        { title: 'Pastoreo rotacional en Galicia', link: 'https://ejemplo.es/pastoreo' },
      ]),
      etag: 'W/"v1"',
    })

    await ciclo(VACAS)

    const hallazgos = await searchKnowledge(h.db, VACAS, { sinceHours: 24 })
    expect(hallazgos).toHaveLength(2)

    const litros = hallazgos.find((k) => k.title.includes('1400'))
    expect(litros?.url).toBe('https://ejemplo.es/litros')
    expect(litros?.source_label).toBe('Ejemplo Ganadero')
    // La fecha de la fuente y la de observación NUNCA se confunden.
    expect(litros?.published_at).not.toBeNull()
    expect(new Date(litros!.published_at!).getUTCFullYear()).toBe(2026)
    expect(litros?.enrichment).toBe('raw')
  })

  it('responde a "qué encontraste sobre X" con citas reales', async () => {
    await addSource(VACAS, URL_A)
    fetcher.respuestas.set(URL_A, {
      body: feed([
        { title: 'Una vaca produce 1400 litros al año', link: 'https://ejemplo.es/litros' },
        { title: 'Nuevo tractor autónomo', link: 'https://ejemplo.es/tractor' },
      ]),
    })
    await ciclo(VACAS)

    const sobreVacas = await searchKnowledge(h.db, VACAS, { text: 'vaca', sinceHours: 10 })
    expect(sobreVacas).toHaveLength(1)
    expect(sobreVacas[0]?.title).toContain('1400')
    expect(sobreVacas[0]?.url).toBe('https://ejemplo.es/litros')

    const sobreTractores = await searchKnowledge(h.db, VACAS, { text: 'tractor', sinceHours: 10 })
    expect(sobreTractores[0]?.title).toContain('tractor')
  })

  it('la ventana temporal se respeta: lo viejo no cuenta como reciente', async () => {
    await addSource(VACAS, URL_A)
    fetcher.respuestas.set(URL_A, {
      body: feed([{ title: 'Noticia', link: 'https://ejemplo.es/n' }]),
    })
    await ciclo(VACAS)

    await h.db.withProject(VACAS, (sql) =>
      sql.query(`update knowledge_items set observed_at = now() - interval '30 hours'`),
    )
    expect(await searchKnowledge(h.db, VACAS, { sinceHours: 10 })).toHaveLength(0)
    expect(await searchKnowledge(h.db, VACAS, { sinceHours: 48 })).toHaveLength(1)
  })
})

describe('coste cero en lo repetido', () => {
  it('el mismo contenido dos veces no crea dos entradas', async () => {
    await addSource(VACAS, URL_A)
    fetcher.respuestas.set(URL_A, {
      body: feed([{ title: 'Una vaca produce 1400 litros', link: 'https://ejemplo.es/litros' }]),
    })

    await ciclo(VACAS)
    await h.db.withProject(VACAS, (sql) => sql.query(`update sources set next_run_at = now()`))
    await ciclo(VACAS)

    expect(await searchKnowledge(h.db, VACAS, { sinceHours: 24 })).toHaveLength(1)
  })

  /** Filtro más barato del sistema: ni siquiera se descarga el cuerpo. */
  it('un 304 no genera trabajo y sube el backoff', async () => {
    await addSource(VACAS, URL_A)
    fetcher.sinCambios.add(URL_A)

    await ciclo(VACAS)

    const [fuente] = await listSources(h.db, VACAS)
    expect(fuente?.backoff_level).toBe(1)
    expect(fuente?.consecutive_empty).toBe(1)
    expect(fuente?.yield_count).toBe(0)
    expect(fuente?.fetch_count).toBe(1)
    expect(await searchKnowledge(h.db, VACAS, { sinceHours: 24 })).toHaveLength(0)
  })

  it('un hallazgo resetea el backoff acumulado', async () => {
    await addSource(VACAS, URL_A)
    fetcher.sinCambios.add(URL_A)
    await ciclo(VACAS)
    await h.db.withProject(VACAS, (sql) => sql.query(`update sources set next_run_at = now()`))
    await ciclo(VACAS)
    expect((await listSources(h.db, VACAS))[0]?.backoff_level).toBe(2)

    fetcher.sinCambios.delete(URL_A)
    fetcher.respuestas.set(URL_A, {
      body: feed([{ title: 'Por fin algo nuevo', link: 'https://ejemplo.es/nuevo' }]),
    })
    await h.db.withProject(VACAS, (sql) => sql.query(`update sources set next_run_at = now()`))
    await ciclo(VACAS)

    const [fuente] = await listSources(h.db, VACAS)
    expect(fuente?.backoff_level).toBe(0)
    expect(fuente?.yield_count).toBe(1)
  })

  it('dos fuentes contando lo mismo refuerzan la evidencia en vez de duplicar', async () => {
    await addSource(VACAS, URL_A, { label: 'A' })
    await addSource(VACAS, URL_B, { label: 'B' })
    fetcher.respuestas.set(URL_A, {
      body: feed([
        { title: 'Las vacas producen más leche escuchando música clásica', link: 'https://a.es/1' },
      ]),
    })
    fetcher.respuestas.set(URL_B, {
      body: feed([
        {
          title: 'Estudio: las vacas producen más leche con música clásica',
          link: 'https://b.es/1',
        },
      ]),
    })

    await ciclo(VACAS)

    const hallazgos = await searchKnowledge(h.db, VACAS, { sinceHours: 24 })
    expect(hallazgos).toHaveLength(1)
    expect(hallazgos[0]?.evidence_count).toBe(2)
  })
})

describe('robustez', () => {
  it('una fuente caída no impide que las demás se procesen', async () => {
    await addSource(VACAS, URL_A)
    await addSource(VACAS, URL_B)
    fetcher.fallar.add(URL_A)
    fetcher.respuestas.set(URL_B, {
      body: feed([{ title: 'Sí funciona', link: 'https://b.es/ok' }]),
    })

    await ciclo(VACAS)

    expect(await searchKnowledge(h.db, VACAS, { sinceHours: 24 })).toHaveLength(1)
    const fuentes = await listSources(h.db, VACAS)
    const rota = fuentes.find((f) => f.uri === URL_A)
    expect(rota?.last_error).not.toBeNull()
    // La fuente rota también aplica backoff: no se reintenta en bucle.
    expect(rota?.backoff_level).toBe(1)
  })

  it('el ciclo termina bien sin ningún proveedor de modelo configurado', async () => {
    await addSource(VACAS, URL_A)
    fetcher.respuestas.set(URL_A, {
      body: feed([{ title: 'Algo', link: 'https://ejemplo.es/algo' }]),
    })
    await ciclo(VACAS)

    const runs = await h.db.withProject(VACAS, (sql) =>
      sql.query<{ status: string }>(`select status from runs`),
    )
    expect(runs[0]?.status).toBe('succeeded')
    // Y aun así dejó conocimiento utilizable.
    expect(await searchKnowledge(h.db, VACAS, { sinceHours: 24 })).toHaveLength(1)
  })
})

describe('afirmaciones y contradicciones', () => {
  /**
   * El caso de la §29 del documento maestro que más daño hace: dos fuentes
   * dando cifras incompatibles sobre lo mismo. Se detecta con expresiones
   * regulares, sin gastar un token.
   */
  it('detecta dos cifras que no cuadran sobre el mismo tema', async () => {
    await addSource(VACAS, URL_A, { label: 'Fuente A' })
    await addSource(VACAS, URL_B, { label: 'Fuente B' })
    fetcher.respuestas.set(URL_A, {
      body: feed([
        { title: 'Una vaca produce 1.400 litros de leche al año', link: 'https://a.es/1' },
      ]),
    })
    fetcher.respuestas.set(URL_B, {
      body: feed([
        {
          title: 'Un estudio eleva a 2.100 litros la leche anual por vaca',
          link: 'https://b.es/1',
        },
      ]),
    })

    await ciclo(VACAS)

    const contradicciones = await h.db.withProject(VACAS, (sql) =>
      sql.query(`select 1 from contradictions where status = 'open'`),
    )
    expect(contradicciones.length).toBeGreaterThan(0)

    const aviso = await h.db.withProject(VACAS, (sql) =>
      sql.maybeOne<{ summary: string; severity: string }>(
        `select summary, severity from events where kind = 'research.contradiction' limit 1`,
      ),
    )
    expect(aviso?.severity).toBe('warn')
    expect(aviso?.summary).toMatch(/1400|2100/)
  })

  /** NO se sobrescribe: ambas versiones siguen vigentes hasta que alguien decida. */
  it('las dos afirmaciones enfrentadas siguen vigentes', async () => {
    await addSource(VACAS, URL_A)
    await addSource(VACAS, URL_B)
    fetcher.respuestas.set(URL_A, {
      body: feed([{ title: 'Una vaca produce 1.400 litros al año', link: 'https://a.es/1' }]),
    })
    fetcher.respuestas.set(URL_B, {
      body: feed([{ title: 'Una vaca produce 2.100 litros al año', link: 'https://b.es/1' }]),
    })

    await ciclo(VACAS)

    const vigentes = await h.db.withProject(VACAS, (sql) =>
      sql.query<{ object: string }>(`select object from claims where valid_to is null`),
    )
    const litros = vigentes.filter((c) => c.object.endsWith('litro')).map((c) => c.object)
    expect(litros).toContain('1400 litro')
    expect(litros).toContain('2100 litro')
  })

  it('cifras compatibles no generan aviso', async () => {
    await addSource(VACAS, URL_A)
    fetcher.respuestas.set(URL_A, {
      body: feed([
        { title: 'Una vaca produce 1.400 litros al año', link: 'https://a.es/1' },
        { title: 'Una vaca produce 1.450 litros al año', link: 'https://a.es/2' },
      ]),
    })

    await ciclo(VACAS)

    const contradicciones = await h.db.withProject(VACAS, (sql) =>
      sql.query(`select 1 from contradictions`),
    )
    expect(contradicciones).toHaveLength(0)
  })

  it('el paso no gasta nada: no aparece coste de modelo', async () => {
    await addSource(VACAS, URL_A)
    fetcher.respuestas.set(URL_A, {
      body: feed([{ title: 'Una vaca produce 1.400 litros al año', link: 'https://a.es/1' }]),
    })
    await ciclo(VACAS)

    const coste = await h.db.withProject(VACAS, (sql) =>
      sql.query(`select 1 from cost_ledger where category = 'llm'`),
    )
    expect(coste).toHaveLength(0)
  })
})

describe('aislamiento de la investigación', () => {
  /** El requisito CRÍTICO: la investigación de una marca no toca a otra. */
  it('lo que encuentra Vacas no lo ve Real Madrid', async () => {
    await addSource(VACAS, URL_A)
    fetcher.respuestas.set(URL_A, {
      body: feed([{ title: 'Secreto de las vacas', link: 'https://ejemplo.es/secreto' }]),
    })
    await ciclo(VACAS)

    expect(await searchKnowledge(h.db, VACAS, { sinceHours: 24 })).toHaveLength(1)
    expect(await searchKnowledge(h.db, OTRO, { sinceHours: 24 })).toHaveLength(0)
    expect(await listSources(h.db, OTRO)).toHaveLength(0)

    const resumenOtro = await researchSummary(h.db, OTRO, 24)
    expect(resumenOtro.total).toBe(0)
  })

  it('la misma URL en dos proyectos son fuentes independientes', async () => {
    await addSource(VACAS, URL_A, { label: 'Para vacas' })
    await addSource(OTRO, URL_A, { label: 'Para fútbol' })

    expect((await listSources(h.db, VACAS))[0]?.label).toBe('Para vacas')
    expect((await listSources(h.db, OTRO))[0]?.label).toBe('Para fútbol')
  })
})

describe('resumen de investigación', () => {
  it('cuenta hallazgos, corroboraciones y fuentes', async () => {
    await addSource(VACAS, URL_A, { label: 'Ejemplo' })
    fetcher.respuestas.set(URL_A, {
      body: feed([
        { title: 'Primera noticia sobre ganado lechero', link: 'https://a.es/1' },
        { title: 'Segunda noticia sobre piensos naturales', link: 'https://a.es/2' },
      ]),
    })
    await ciclo(VACAS)

    const resumen = await researchSummary(h.db, VACAS, 24)
    expect(resumen.total).toBe(2)
    expect(resumen.enriched).toBe(0)
    expect(resumen.topSources[0]?.label).toBe('Ejemplo')
    expect(resumen.byClaimType[0]?.claim_type).toBe('fact')
  })
})
