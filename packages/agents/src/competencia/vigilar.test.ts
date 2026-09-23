import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { cifrar, type ProjectId } from '@contentos/core'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import type { StepContext } from '@contentos/engine'
import { cuentasDeReferencias } from './instagram'
import { createVigilarCompetencia, temaDePublicacion } from './vigilar'

let h: TestHarness
let P: ProjectId
let eventos: string[]
let pedidas: string[]

const sql = <T>(q: string, v: unknown[] = []) => h.db.withProject(P, (s) => s.query<T>(q, v))

/** Meta, según por quién se le pregunte. */
const buscar = (async (url: string | URL | Request) => {
  const u = decodeURIComponent(String(url))
  pedidas.push(u)
  if (u.includes('business_discovery.username(rival)')) {
    return new Response(
      JSON.stringify({
        business_discovery: {
          username: 'rival',
          name: 'Rival Kids',
          followers_count: 1200,
          media_count: 340,
          media: {
            data: [
              {
                caption: 'Tres conjuntos de lino para el calor. Tallas de 2 a 8. #ropainfantil',
                like_count: 300,
                comments_count: 20,
                timestamp: '2026-09-20T15:00:00+0000',
                media_type: 'CAROUSEL_ALBUM',
                permalink: 'https://www.instagram.com/p/A/',
              },
              {
                caption: 'Novedades #ropainfantil',
                like_count: 40,
                comments_count: 2,
                timestamp: '2026-09-13T15:00:00+0000',
                media_type: 'IMAGE',
                permalink: 'https://www.instagram.com/p/B/',
              },
            ],
          },
        },
      }),
      { status: 200 },
    )
  }
  return new Response(JSON.stringify({ error: { message: 'Invalid user id', code: 110 } }), {
    status: 400,
  })
}) as typeof fetch

function ctx(): StepContext {
  return {
    scope: { projectId: P, runId: null, actor: 'test' },
    db: { run: ((fn) => h.db.withProject(P, fn)) as StepContext['db']['run'] },
    input: {},
    outputs: {},
    params: {},
    emit: async (e: { kind: string }) => {
      eventos.push(e.kind)
    },
    spend: async () => {},
    logger: { log: () => {} },
    signal: new AbortController().signal,
  } as unknown as StepContext
}

const vigilar = () =>
  createVigilarCompetencia({ fetch: buscar })(ctx()) as Promise<{
    cuentas: string[]
    vistas: string[]
    fallos: string[]
    conocimiento: number
    motivo: string | null
  }>

async function conReferencias(references: string[]): Promise<void> {
  await sql(
    `insert into project_config_revisions (project_id, revision, config, changed_by)
     values ($1, 1, $2, 'test')`,
    [P, JSON.stringify({ content: { references } })],
  )
}

async function conMetaEInstagram(): Promise<void> {
  const { ciphertext, nonce, keyVersion } = cifrar(
    JSON.stringify({ accessToken: 'token-meta', refreshToken: null }),
    { projectId: P, provider: 'meta', label: 'default' },
    Buffer.from(process.env['CONTENTOS_KEK'] as string, 'hex'),
  )
  await sql(
    `insert into credentials (project_id, provider, label, ciphertext, nonce, key_version)
     values ($1, 'meta', 'default', $2, $3, $4)`,
    [P, ciphertext, nonce, keyVersion],
  )
  await sql(
    `insert into channels (project_id, platform, external_account_id, handle, status)
     values ($1, 'instagram', 'IG1', '@tienda', 'connected')`,
    [P],
  )
}

beforeAll(async () => {
  process.env['CONTENTOS_KEK'] = 'c'.repeat(64)
  h = await createTestDb()
  P = await h.createProject('competencia', 'Ropa')
}, 60_000)

afterAll(async () => await h?.close())

beforeEach(async () => {
  eventos = []
  pedidas = []
  await h.db.withSystem(async (s) => {
    for (const t of [
      'competitor_snapshots',
      'knowledge_items',
      'channels',
      'credentials',
      'project_config_revisions',
    ]) {
      await s.query(`delete from ${t}`)
    }
  })
})

describe('de dónde salen las cuentas', () => {
  it('@usuario y enlaces de Instagram, sin repetir; un nombre suelto no cuenta', () => {
    expect(
      cuentasDeReferencias([
        '@rival',
        'https://www.instagram.com/otra.tienda/',
        'instagram.com/Rival, Zara',
        'https://www.instagram.com/p/XYZ/',
      ]),
    ).toEqual(['rival', 'otra.tienda'])
  })

  it('el tema es la primera frase del pie, sin hashtags', () => {
    expect(
      temaDePublicacion('Tres conjuntos de lino para el calor. Tallas de 2 a 8. #ropainfantil'),
    ).toBe('Tres conjuntos de lino para el calor.')
  })
})

describe('competencia.vigilar', () => {
  it('guarda una foto por cuenta, cuenta el crecimiento y deja lo que funciona para el plan', async () => {
    await conReferencias(['@rival', 'https://www.instagram.com/otra.tienda/'])
    await conMetaEInstagram()
    await sql(
      `insert into competitor_snapshots (project_id, username, followers, captured_at)
       values ($1, 'rival', 1000, now() - interval '7 days')`,
      [P],
    )

    const r = await vigilar()
    expect(r.vistas).toEqual(['rival'])
    expect(r.fallos).toEqual(['@otra.tienda: no es una cuenta profesional o no existe'])
    expect(r.conocimiento).toBe(1)
    expect(pedidas.every((u) => u.startsWith('https://graph.facebook.com/v21.0/IG1?'))).toBe(true)

    const [foto] = await sql<{ followers: number; engagement: string; top_hashtags: string[] }>(
      `select followers, engagement, top_hashtags from competitor_snapshots
        where captured_at > now() - interval '1 hour'`,
    )
    expect(foto).toEqual({
      followers: 1200,
      engagement: '0.15080',
      top_hashtags: ['#ropainfantil'],
    })

    const [hallazgo] = await sql<{ title: string; summary: string; topics: string[] }>(
      `select title, summary, topics from knowledge_items`,
    )
    expect(hallazgo!.title).toBe('Tres conjuntos de lino para el calor.')
    expect(hallazgo!.summary).toMatch(/@rival \(competencia\): 320 interacciones en un carrusel/)
    expect(hallazgo!.summary).toMatch(/1200 seguidores \(\+200 en 7 días\)/)
    expect(hallazgo!.topics).toEqual([])
    expect(eventos).toEqual(['competencia.vista'])

    // Al día siguiente, otra foto; el hallazgo es semanal y no se repite.
    const otra = await vigilar()
    expect(otra.conocimiento).toBe(0)
    const fotos = await sql<{ n: number }>(
      `select count(*)::int as n from competitor_snapshots where username = 'rival'`,
    )
    expect(fotos[0]!.n).toBe(3)
  })

  it('sin cuenta de Instagram propia no pregunta y dice por qué', async () => {
    await conReferencias(['@rival'])
    const r = await vigilar()
    expect(r.motivo).toMatch(/Meta no está conectado/)
    expect(pedidas).toEqual([])
  })

  it('sin competidores en Ajustes lo dice', async () => {
    await conReferencias(['Zara'])
    const r = await vigilar()
    expect(r.motivo).toMatch(/Competidores y referencias/)
  })
})
