import { randomBytes, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { JsonObject, ProjectId } from '@contentos/core'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import type { StepContext, StepHandler } from '@contentos/engine'
import { createPlanPieza, diapositivasSinModelo, type PiezaDeps } from './pieza'

let h: TestHarness
let P: ProjectId

interface Llamada {
  params: JsonObject
}
let rotulos: Llamada[]
let generadas: Llamada[]
let propuestas: { plataformas: readonly string[]; assetIds: readonly string[] | undefined }[]
let videos: { slotId: string | null }[]
let eventos: string[]

const componerRotulo: StepHandler = async (ctx) => {
  rotulos.push({ params: ctx.params })
  return { assetIds: [randomUUID()] }
}
const generarImagen: StepHandler = async (ctx) => {
  generadas.push({ params: ctx.params })
  return { assetIds: [randomUUID()] }
}

const deps = (extra: Partial<PiezaDeps> = {}): PiezaDeps => ({
  componerRotulo,
  generarImagen,
  proponer: async (_p, _s, plataformas, assetIds) => {
    propuestas.push({ plataformas, assetIds })
    return randomUUID()
  },
  montarVideo: async (_p, _s, slotId) => {
    videos.push({ slotId })
    return randomUUID()
  },
  ...extra,
})

const sql = <T>(q: string, v: unknown[] = []) => h.db.withProject(P, (s) => s.query<T>(q, v))

async function fotoPropia(): Promise<string> {
  const [fila] = await sql<{ id: string }>(
    `insert into assets (project_id, kind, origin, storage_key, filename, checksum, status)
     values ($1, 'image', 'upload', $2, 'foto.jpg', $3, 'ready') returning id`,
    [P, `imagenes/${randomUUID()}.jpg`, randomBytes(16)],
  )
  return fila!.id
}

async function hueco(platform: string, format: string): Promise<string> {
  const [plan] = await sql<{ id: string }>(
    `insert into content_plans (project_id, starts_on, ends_on, objective)
     values ($1, current_date, current_date + 30, 'crecer') returning id`,
    [P],
  )
  const [slot] = await sql<{ id: string }>(
    `insert into content_plan_slots (project_id, plan_id, slot_on, platform, format, theme, porque)
     values ($1, $2, current_date, $3, $4, 'Vestidos de verano', 'porque sí') returning id`,
    [P, plan!.id, platform, format],
  )
  return slot!.id
}

async function guion(): Promise<string> {
  const [fila] = await sql<{ id: string }>(
    `insert into scripts (project_id, hook, sections, cta)
     values ($1, 'Tres vestidos que aguantan el verano', $2, 'Escríbenos para tu talla') returning id`,
    [
      P,
      JSON.stringify([
        { text: 'El lino respira. Es el tejido que menos calor da.' },
        { text: 'Colores claros. Reflejan el sol y se ven frescos.' },
      ]),
    ],
  )
  return fila!.id
}

async function canal(platform: string): Promise<void> {
  await sql(
    `insert into channels (project_id, platform, external_account_id, handle)
     values ($1, $2, $3, '@tienda')`,
    [P, platform, `cuenta-${platform}`],
  )
}

function ctx(outputs: Record<string, JsonObject>): StepContext {
  return {
    scope: { projectId: P, runId: null, actor: 'test' },
    db: { run: ((fn) => h.db.withProject(P, fn)) as StepContext['db']['run'] },
    input: {},
    outputs,
    params: {},
    emit: async (e: { kind: string }) => {
      eventos.push(e.kind)
    },
    spend: async () => {},
    logger: { log: () => {} },
    signal: new AbortController().signal,
  } as unknown as StepContext
}

beforeAll(async () => {
  h = await createTestDb()
  P = await h.createProject('pieza', 'Ropa')
}, 60_000)

afterAll(async () => await h?.close())

beforeEach(async () => {
  rotulos = []
  generadas = []
  propuestas = []
  videos = []
  eventos = []
  await h.db.withSystem(async (s) => {
    for (const t of ['channels', 'content_plan_slots', 'content_plans', 'scripts', 'assets']) {
      await s.query(`delete from ${t}`)
    }
  })
})

describe('las diapositivas sin modelo', () => {
  it('carrusel: portada con el gancho, una por sección con su primera frase de titular, y el cierre', () => {
    const d = diapositivasSinModelo(
      {
        hook: 'Gancho',
        sections: [{ text: 'Primera idea. Detalle uno.' }, { text: 'Segunda idea. Detalle dos.' }],
        cta: 'Síguenos',
      },
      'carousel',
    )
    expect(d).toEqual([
      { titulo: 'Gancho', texto: '' },
      { titulo: 'Primera idea.', texto: 'Detalle uno.' },
      { titulo: 'Segunda idea.', texto: 'Detalle dos.' },
      { titulo: 'Síguenos', texto: '' },
    ])
  })

  it('post: una sola, con el gancho y la llamada a la acción', () => {
    expect(
      diapositivasSinModelo({ hook: 'Gancho', sections: [], cta: 'Pide la tuya' }, 'post'),
    ).toEqual([{ titulo: 'Gancho', texto: 'Pide la tuya' }])
  })
})

describe('plan.pieza', () => {
  it('un carrusel se diseña sobre las fotos de la marca y se propone con sus imágenes en orden', async () => {
    const fotos = [await fotoPropia(), await fotoPropia()]
    await canal('instagram')
    const slotId = await hueco('instagram', 'carousel')
    const scriptId = await guion()

    const r = (await createPlanPieza(deps())(
      ctx({ advance: { slotId }, script: { scriptId } }),
    )) as { tipo: string; assetIds: string[]; runId: string | null; motivo: string | null }

    expect(r.tipo).toBe('imagen')
    expect(r.motivo).toBeNull()
    expect(rotulos).toHaveLength(4)
    expect(rotulos.every((l) => fotos.includes(l.params['assetId'] as string))).toBe(true)
    expect(rotulos.every((l) => JSON.stringify(l.params['formats']) === '["4:5"]')).toBe(true)
    expect(rotulos[0]!.params['titulo']).toBe('Tres vestidos que aguantan el verano')
    expect(generadas).toEqual([])
    expect(propuestas).toEqual([{ plataformas: ['instagram'], assetIds: r.assetIds }])
    expect(eventos).toEqual(['plan.disenada', 'plan.propuesta'])
  })

  it('sin fotos propias genera un fondo sin texto, y el post sale con una sola imagen', async () => {
    await canal('instagram')
    const slotId = await hueco('instagram', 'post')
    const scriptId = await guion()

    const r = (await createPlanPieza(deps())(
      ctx({ advance: { slotId }, script: { scriptId } }),
    )) as { assetIds: string[] }

    expect(generadas).toHaveLength(1)
    expect(String(generadas[0]!.params['prompt'])).toMatch(/Vestidos de verano.*sin ningún texto/)
    expect(rotulos).toHaveLength(1)
    expect(r.assetIds).toHaveLength(1)
  })

  it('sin FFmpeg en este proceso lleva el diseño al carril pesado, con los textos escritos', async () => {
    await canal('instagram')
    const slotId = await hueco('instagram', 'carousel')
    const scriptId = await guion()
    const enviados: unknown[] = []

    const r = (await createPlanPieza(
      deps({
        sabeComponer: async () => false,
        disenarAparte: async (_p, _s, slot, diapositivas) => {
          enviados.push({ slot, diapositivas })
          return 'ejecucion-pesada'
        },
      }),
    )(ctx({ advance: { slotId }, script: { scriptId } }))) as { runId: string; tipo: string }

    expect(r).toMatchObject({ tipo: 'imagen', runId: 'ejecucion-pesada' })
    expect(rotulos).toEqual([])
    expect(generadas).toEqual([])
    expect(propuestas).toEqual([])
    expect(enviados).toHaveLength(1)
    expect((enviados[0] as { diapositivas: unknown[] }).diapositivas).toHaveLength(4)
  })

  it('en el carril pesado compone las diapositivas dadas y no vuelve a enviarlas', async () => {
    await fotoPropia()
    await canal('instagram')
    const slotId = await hueco('instagram', 'post')
    const scriptId = await guion()
    let reenvios = 0

    const r = (await createPlanPieza(
      deps({
        sabeComponer: async () => false,
        disenarAparte: async () => {
          reenvios++
          return 'bucle'
        },
      }),
    )({
      ...ctx({}),
      input: { scriptId, slotId, diapositivas: [{ titulo: 'Escrito antes', texto: 'Con modelo' }] },
    })) as { assetIds: string[] }

    expect(reenvios).toBe(0)
    expect(r.assetIds).toHaveLength(1)
    expect(rotulos[0]!.params['titulo']).toBe('Escrito antes')
    expect(propuestas).toHaveLength(1)
  })

  it('un hueco de vídeo arranca su propia ejecución y no diseña nada', async () => {
    await canal('youtube')
    const slotId = await hueco('youtube', 'long')
    const scriptId = await guion()

    const r = (await createPlanPieza(deps())(
      ctx({ advance: { slotId }, script: { scriptId } }),
    )) as { tipo: string }

    expect(r.tipo).toBe('video')
    expect(videos).toEqual([{ slotId }])
    expect(rotulos).toEqual([])
    expect(propuestas).toEqual([])
  })

  it('sin canal conectado no diseña ni propone nada', async () => {
    const slotId = await hueco('instagram', 'carousel')
    const scriptId = await guion()
    const r = (await createPlanPieza(deps())(
      ctx({ advance: { slotId }, script: { scriptId } }),
    )) as { motivo: string }
    expect(r.motivo).toMatch(/ningún canal conectado/)
    expect(rotulos).toEqual([])
  })
})
