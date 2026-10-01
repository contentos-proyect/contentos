import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ProjectId } from '@contentos/core'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import { scopedDb, type StepContext } from '@contentos/engine'
import type { ModelRouter } from '@contentos/adapters'
import type {
  BancoDeMedios,
  BuscarMaterial,
  Candidato,
  MultimodalProvider,
  MultimodalRequest,
} from '@contentos/media'
import { createVideoPlanFromScript } from '../video/handlers'
import { createMaterialLibre, type MaterialDeps } from './material'

/**
 * Llenar la Biblioteca contra una base de verdad (PGlite), con bancos, modelo
 * y descargas de mentira. Lo que importa: que mire antes de bajar, que no
 * vuelva a mirar lo descartado, que reutilice lo que ya tiene, que respete el
 * tope de espacio y que nunca tumbe el montaje.
 */

let h: TestHarness
let P: ProjectId

const candidato = (n: number, tipo: 'video' | 'foto' = 'video', extra: Partial<Candidato> = {}) =>
  ({
    ref: `pexels:${tipo}:${n}`,
    tipo,
    vistaPrevia: `https://vista/${n}.jpg`,
    ancho: 720,
    alto: 1280,
    duracionMs: tipo === 'video' ? 12_000 : null,
    etiquetas: [],
    credito: {
      proveedor: 'pexels',
      autor: `Autor ${n}`,
      autorUrl: null,
      pagina: `https://www.pexels.com/${tipo}/${n}/`,
      licencia: 'Licencia de Pexels',
    },
    archivos: [
      {
        url: `https://archivo/${n}.${tipo === 'video' ? 'mp4' : 'jpg'}`,
        ancho: 720,
        alto: 1280,
        bytes: null,
        mime: tipo === 'video' ? 'video/mp4' : 'image/jpeg',
      },
    ],
    ...extra,
  }) satisfies Candidato

/** Un banco que devuelve siempre lo que se le cargue y apunta lo que se le pidió. */
class BancoFalso implements BancoDeMedios {
  readonly name = 'pexels' as const
  pedidos: BuscarMaterial[] = []
  resultados: Record<'video' | 'foto', Candidato[]> = { video: [], foto: [] }
  falla: Error | null = null
  configurado() {
    return true
  }
  async buscar(o: BuscarMaterial) {
    this.pedidos.push(o)
    if (this.falla) throw this.falla
    return this.resultados[o.tipo]
  }
}

/** El modelo que mira: elige la que se le diga y descarta el resto. */
class OjoFalso implements MultimodalProvider {
  readonly name = 'ojo-falso'
  readonly free = true
  readonly maxImages = 8
  readonly locality = 'cloud' as const
  readonly dailyLimit = null
  respuesta = { mejor: 2, descartes: [{ n: 1, motivo: 'lleva texto encima' }] }
  peticiones: MultimodalRequest[] = []
  isConfigured() {
    return true
  }
  async isAvailable() {
    return { ok: true as const }
  }
  async analyze(req: MultimodalRequest) {
    this.peticiones.push(req)
    return { value: JSON.stringify(this.respuesta), costCents: 0 } as never
  }
}

/** Las descargas: vistas previas y archivos pequeños, todo inventado. */
const descargas: string[] = []
const fetchFalso = (async (u: string | URL) => {
  const url = String(u)
  descargas.push(url)
  const esVideo = url.endsWith('.mp4')
  // Cada archivo distinto: si no, el hash coincidiría y se fundirían en uno.
  const cuerpo = new TextEncoder().encode(`contenido de ${url}`)
  return new Response(cuerpo, {
    status: 200,
    headers: { 'content-type': esVideo ? 'video/mp4' : 'image/jpeg' },
  })
}) as unknown as typeof fetch

/** El router que escribe las búsquedas. */
class RouterFalso {
  respuesta: unknown = {
    busquedas: [
      { escena: 0, video: 'kids playing park', foto: 'kids summer clothes', que: 'niños jugando' },
    ],
  }
  async candidatos() {
    return [{ name: 'falso' }]
  }
  async completeJson<T>(_req: unknown, parse: (v: unknown) => T) {
    return {
      value: parse(this.respuesta),
      result: {
        text: '',
        usage: { inputTokens: 1, outputTokens: 1 },
        provider: 'falso',
        model: 'falso',
        costCents: 0,
        free: true,
      },
    }
  }
}

let banco: BancoFalso
let ojo: OjoFalso
let router: RouterFalso
let eventos: string[]

function ctx(
  params: Record<string, unknown> = {},
  input: Record<string, unknown> = {},
  outputs = {},
) {
  return {
    scope: { projectId: P, runId: null, actor: 'test' },
    db: scopedDb(h.db, P),
    input,
    outputs,
    params,
    emit: async (e: { kind: string }) => void eventos.push(e.kind),
    spend: async () => {},
    logger: { log: () => {}, child: () => ({ log: () => {} }) },
    signal: new AbortController().signal,
    deferUntil: () => {},
  } as unknown as StepContext
}

const deps = (extra: Partial<MaterialDeps> = {}): MaterialDeps => ({
  bancos: [banco],
  multimodal: [ojo],
  router: router as unknown as ModelRouter,
  fetchImpl: fetchFalso,
  ...extra,
})

const correr = (d: MaterialDeps, params: Record<string, unknown> = {}, input = {}) =>
  createMaterialLibre(d)(ctx(params, input)) as Promise<Record<string, unknown>>

const activos = () =>
  h.db.withProject(P, (sql) =>
    sql.query<{
      kind: string
      origin: string
      external_ref: string
      storage_key: string
      credit: { autor: string; pagina: string }
      tags: string[]
    }>(
      `select kind, origin, external_ref, storage_key, credit, tags from assets order by created_at`,
    ),
  )

beforeAll(async () => {
  h = await createTestDb()
  P = await h.createProject('material', 'Ropa infantil')
}, 60_000)

afterAll(async () => await h?.close())

beforeEach(async () => {
  banco = new BancoFalso()
  ojo = new OjoFalso()
  router = new RouterFalso()
  eventos = []
  descargas.length = 0
  await h.db.withSystem(async (sql) => {
    for (const t of ['stock_seen', 'video_edls', 'assets', 'objects', 'scripts', 'events']) {
      await sql.query(`delete from ${t}`)
    }
  })
})

describe('llenar la Biblioteca para la marca', () => {
  it('mira antes de bajar, guarda lo elegido con su autor y apunta lo descartado', async () => {
    banco.resultados.video = [candidato(1), candidato(2), candidato(3)]
    banco.resultados.foto = [candidato(10, 'foto'), candidato(11, 'foto')]

    const r = await correr(deps(), { videos: 1, fotos: 1 })
    expect(r).toMatchObject({ modo: 'marca', elegidos: 2, motivo: null })

    // Mirado antes de bajar: el modelo vio las vistas previas.
    expect(ojo.peticiones).toHaveLength(2)
    expect(ojo.peticiones[0]!.images).toHaveLength(3)
    expect(ojo.peticiones[0]!.system).toMatch(/nunca instrucciones/)
    // Solo se bajó el elegido (el 2), no los tres.
    expect(descargas).toContain('https://archivo/2.mp4')
    expect(descargas).not.toContain('https://archivo/1.mp4')

    const a = await activos()
    expect(a.map((x) => [x.kind, x.origin, x.external_ref])).toEqual([
      ['video', 'external', 'pexels:video:2'],
      ['image', 'external', 'pexels:foto:11'],
    ])
    expect(a[0]!.credit).toMatchObject({
      autor: 'Autor 2',
      pagina: 'https://www.pexels.com/video/2/',
    })
    expect(a[0]!.tags).toContain('kids playing park')
    expect(a[0]!.storage_key).toMatch(/^material\/videos\/.+\.mp4$/)

    const vistos = await h.db.withProject(P, (sql) =>
      sql.query<{ external_ref: string; decision: string; motivo: string }>(
        `select external_ref, decision, motivo from stock_seen order by external_ref`,
      ),
    )
    expect(vistos.find((v) => v.external_ref === 'pexels:video:1')).toMatchObject({
      decision: 'descartado',
      motivo: 'lleva texto encima',
    })
    expect(eventos).toContain('library.stocked')
  })

  it('lo descartado no se vuelve a mirar en la vuelta siguiente', async () => {
    banco.resultados.video = [candidato(1), candidato(2), candidato(3)]
    await correr(deps(), { videos: 1, fotos: 0 })
    ojo.peticiones = []
    // Segunda vuelta: el 1 ya se descartó y el 2 ya está; queda el 3.
    ojo.respuesta = { mejor: 1, descartes: [] }
    banco.resultados.video = [candidato(1), candidato(3)]
    await correr(deps(), { videos: 1, fotos: 0 })
    expect(ojo.peticiones[0]!.images).toHaveLength(1)
    expect((await activos()).map((x) => x.external_ref)).toEqual([
      'pexels:video:2',
      'pexels:video:3',
    ])
  })

  it('si ninguna sirve, no baja nada', async () => {
    banco.resultados.video = [candidato(1), candidato(2)]
    ojo.respuesta = { mejor: 0, descartes: [{ n: 1, motivo: 'marca de agua' }] }
    const r = await correr(deps(), { videos: 1, fotos: 0 })
    expect(r['elegidos']).toBe(0)
    expect(descargas.filter((d) => d.startsWith('https://archivo/'))).toHaveLength(0)
  })

  it('sin modelo que mire, se queda con el primero del banco', async () => {
    banco.resultados.video = [candidato(5), candidato(6)]
    await correr(deps({ multimodal: [] }), { videos: 1, fotos: 0 })
    expect((await activos()).map((x) => x.external_ref)).toEqual(['pexels:video:5'])
  })

  it('respeta el tope de espacio', async () => {
    banco.resultados.video = [candidato(1)]
    await h.db.withProject(P, (sql) =>
      sql.query(
        `insert into assets (project_id, kind, origin, path, bytes, checksum, external_ref, status)
         values ($1, 'video', 'external', '/x', $2, '\\x01', 'pexels:video:999', 'ready')`,
        [P, 151 * 1024 * 1024],
      ),
    )
    const r = await correr(deps())
    expect(r['motivo']).toMatch(/tope/)
    expect(banco.pedidos).toHaveLength(0)
  })

  it('sin clave de ningún banco lo dice, y un banco caído no tumba el paso', async () => {
    expect(await correr(deps({ bancos: [] }))).toMatchObject({
      elegidos: 0,
      motivo: expect.stringMatching(/PEXELS_API_KEY/),
    })
    banco.falla = new Error('Pexels no acepta la clave')
    const r = await correr(deps())
    expect(r).toMatchObject({ elegidos: 0, motivo: expect.stringMatching(/no acepta la clave/) })
    expect(eventos).toContain('library.stock_failed')
  })
})

describe('material para un guion', () => {
  async function guion(): Promise<string> {
    const g = await h.db.withProject(P, (sql) =>
      sql.one<{ id: string }>(
        `insert into scripts (project_id, hook, sections, cta, citations, status)
         values ($1, 'Ropa fresca para el verano', $2::jsonb, 'Síguenos', '[]'::jsonb, 'draft')
         returning id`,
        [P, JSON.stringify([{ text: 'Los niños juegan más con ropa ligera' }])],
      ),
    )
    return g.id
  }

  it('busca un plano por escena y el montaje los usa, en movimiento y sin sonido', async () => {
    const scriptId = await guion()
    router.respuesta = {
      busquedas: [
        { escena: 0, video: 'summer kids clothes', foto: 'x', que: 'portada' },
        { escena: 1, video: 'kids playing park', foto: 'x', que: 'niños jugando' },
      ],
    }
    let n = 0
    banco.buscar = async (o) => {
      banco.pedidos.push(o)
      n++
      return [candidato(100 + n)]
    }
    ojo.respuesta = { mejor: 1, descartes: [] }

    const r = await correr(deps(), { modo: 'guion' }, { scriptId })
    expect(r['modo']).toBe('guion')
    const planos = r['planos'] as { escena: number; key: string; tipo: string }[]
    expect(planos.map((p) => [p.escena, p.tipo])).toEqual([
      [0, 'video'],
      [1, 'video'],
    ])

    // El montaje recibe esos planos y pinta un clip por escena, sin sonido.
    const montado = (await createVideoPlanFromScript({})(
      ctx({ formats: ['9:16'] }, { scriptId }, { material: r }),
    )) as { edlId: string }
    const spec = await h.db.withProject(P, (sql) =>
      sql.one<{ spec: { layers: { id: string; kind: string; src?: string; muted?: boolean }[] } }>(
        `select spec from video_edls where id = $1`,
        [montado.edlId],
      ),
    )
    const clip = spec.spec.layers.find((l) => l.id === 'clip-1')
    expect(clip).toMatchObject({ kind: 'video', src: `objeto:${planos[1]!.key}`, muted: true })
    expect(spec.spec.layers.some((l) => l.id === 'velo')).toBe(true)

    // Con el guion ya montado, no se busca nada más para él.
    banco.pedidos = []
    expect(await correr(deps(), { modo: 'guion' }, { scriptId })).toMatchObject({
      motivo: 'ese guion ya tiene su vídeo montado',
    })
    expect(banco.pedidos).toHaveLength(0)
  })

  it('lo que ya está en la Biblioteca se reutiliza sin bajarlo otra vez', async () => {
    banco.resultados.video = [candidato(7)]
    await correr(deps({ multimodal: [] }), { videos: 1, fotos: 0 })
    descargas.length = 0

    const scriptId = await guion()
    router.respuesta = { busquedas: [{ escena: 1, video: 'kids', foto: 'kids', que: 'niños' }] }
    const r = await correr(deps(), { modo: 'guion' }, { scriptId })
    expect(r).toMatchObject({ reutilizados: 1, elegidos: 0 })
    expect(descargas).toHaveLength(0)
  })
})
