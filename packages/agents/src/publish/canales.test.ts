import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { cifrar, type ProjectId } from '@contentos/core'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import type { StepContext } from '@contentos/engine'
import {
  canalesDeFacebook,
  canalesDeInstagram,
  canalesDeYoutube,
  createDescubrirCanales,
} from './canales'

let h: TestHarness
let P: ProjectId
let emitidos: string[]

/** Lo que contestan Google y Meta, por URL. Una URL sin entrada es un 500. */
let respuestas: Record<string, { status: number; body: unknown }>
let pedidas: string[]

const buscar = (async (url: string | URL | Request) => {
  const u = String(url)
  pedidas.push(u)
  const clave = Object.keys(respuestas).find((k) => u.startsWith(k))
  const r = clave ? respuestas[clave]! : { status: 500, body: { error: 'sin respuesta' } }
  return new Response(JSON.stringify(r.body), { status: r.status })
}) as typeof fetch

const YT = 'https://www.googleapis.com/youtube/v3/channels'
const META = 'https://graph.facebook.com/v21.0/me/accounts'

async function conectar(provider: string, accessToken: string): Promise<void> {
  const { ciphertext, nonce, keyVersion } = cifrar(
    JSON.stringify({ accessToken, refreshToken: provider === 'google' ? 'permiso-largo' : null }),
    { projectId: P, provider, label: 'default' },
    Buffer.from(process.env['CONTENTOS_KEK'] as string, 'hex'),
  )
  await h.db.withProject(P, (sql) =>
    sql.query(
      `insert into credentials (project_id, provider, label, ciphertext, nonce, key_version, scopes, expires_at)
       values ($1,$2,'default',$3,$4,$5,'{}',$6)`,
      [P, provider, ciphertext, nonce, keyVersion, new Date(Date.now() + 3600_000)],
    ),
  )
}

function ctx(): StepContext {
  return {
    scope: { projectId: P, runId: null, actor: 'test' },
    db: { run: ((fn) => h.db.withProject(P, fn)) as StepContext['db']['run'] },
    input: {},
    outputs: {},
    params: {},
    emit: async (e: { kind: string }) => {
      emitidos.push(e.kind)
    },
    spend: async () => {},
    logger: { log: () => {} },
    signal: new AbortController().signal,
  } as unknown as StepContext
}

const canales = () =>
  h.db.withProject(P, (sql) =>
    sql.query<{
      platform: string
      external_account_id: string
      handle: string | null
      status: string
    }>(`select platform, external_account_id, handle, status from channels order by platform`),
  )

const descubrir = () => createDescubrirCanales({ fetch: buscar, env: {} })(ctx())

beforeAll(async () => {
  process.env['CONTENTOS_KEK'] = 'b'.repeat(64)
  h = await createTestDb()
  P = await h.createProject('canales', 'Canales')
}, 60_000)

afterAll(async () => await h?.close())

beforeEach(async () => {
  respuestas = {}
  pedidas = []
  emitidos = []
  await h.db.withSystem(async (sql) => {
    await sql.query('delete from channels')
    await sql.query('delete from credentials')
  })
})

describe('leer lo que contesta cada plataforma', () => {
  it('YouTube: un canal por item, con su @ si lo tiene', async () => {
    respuestas[YT] = {
      status: 200,
      body: { items: [{ id: 'UC1', snippet: { title: 'Ropa Kids', customUrl: '@ropakids' } }] },
    }
    expect(await canalesDeYoutube('t', buscar)).toEqual([
      { platform: 'youtube', externalId: 'UC1', handle: '@ropakids', nombre: 'Ropa Kids' },
    ])
  })

  it('Instagram: la cuenta profesional de cada página, sin repetir y saltando páginas sin ella', async () => {
    respuestas[META] = {
      status: 200,
      body: {
        data: [
          { name: 'Página A', instagram_business_account: { id: '178', username: 'tienda' } },
          { name: 'Página sin Instagram' },
          { name: 'Página B', instagram_business_account: { id: '178', username: 'tienda' } },
        ],
      },
    }
    expect(await canalesDeInstagram('t', buscar)).toEqual([
      { platform: 'instagram', externalId: '178', handle: '@tienda', nombre: 'Página A' },
    ])
  })

  it('un error de la plataforma se lanza con su código, no se confunde con «no hay canales»', async () => {
    respuestas[YT] = { status: 403, body: { error: 'forbidden' } }
    await expect(canalesDeYoutube('t', buscar)).rejects.toThrow(/403/)
  })

  it('Facebook: una página por item, sin mirar si tiene Instagram detrás', async () => {
    respuestas[META] = {
      status: 200,
      body: {
        data: [
          { id: 'PAGE1', name: 'La Tienda', instagram_business_account: { id: '178' } },
          { id: 'PAGE2', name: 'Solo página' },
        ],
      },
    }
    expect(await canalesDeFacebook('t', buscar)).toEqual([
      { platform: 'facebook', externalId: 'PAGE1', handle: null, nombre: 'La Tienda' },
      { platform: 'facebook', externalId: 'PAGE2', handle: null, nombre: 'Solo página' },
    ])
  })
})

describe('channels.discover', () => {
  it('sin cuentas conectadas no pregunta a nadie y lo dice', async () => {
    const r = (await descubrir()) as { cuentas: number; motivo: string }
    expect(r.cuentas).toBe(0)
    expect(r.motivo).toMatch(/ninguna cuenta/)
    expect(pedidas).toEqual([])
  })

  it('da de alta YouTube, Instagram y la página de Facebook de las cuentas conectadas, una vez', async () => {
    await conectar('google', 'token-google')
    await conectar('meta', 'token-meta')
    respuestas[YT] = { status: 200, body: { items: [{ id: 'UC1', snippet: { title: 'Kids' } }] } }
    respuestas[META] = {
      status: 200,
      body: {
        data: [
          {
            id: 'PAGE1',
            name: 'Pag',
            instagram_business_account: { id: '178', username: 'tienda' },
          },
        ],
      },
    }

    const r = (await descubrir()) as { nuevos: string[]; fallos: string[] }
    expect(r.nuevos).toHaveLength(3)
    expect(r.fallos).toEqual([])
    expect(await canales()).toEqual([
      { platform: 'facebook', external_account_id: 'PAGE1', handle: null, status: 'connected' },
      { platform: 'instagram', external_account_id: '178', handle: '@tienda', status: 'connected' },
      { platform: 'youtube', external_account_id: 'UC1', handle: null, status: 'connected' },
    ])
    expect(emitidos.filter((k) => k === 'channel.connected')).toHaveLength(3)

    // La segunda vuelta —el mantenimiento— no duplica ni vuelve a anunciar.
    emitidos = []
    const otra = (await descubrir()) as { nuevos: string[]; encontrados: string[] }
    expect(otra.nuevos).toEqual([])
    expect(otra.encontrados).toHaveLength(3)
    expect(await canales()).toHaveLength(3)
    expect(emitidos).toEqual([])
  })

  it('si Meta falla, YouTube se da de alta igual y los fallos de Instagram y Facebook quedan contados', async () => {
    await conectar('google', 'token-google')
    await conectar('meta', 'token-meta')
    respuestas[YT] = { status: 200, body: { items: [{ id: 'UC1' }] } }
    respuestas[META] = { status: 400, body: { error: { message: 'Invalid OAuth access token' } } }

    const r = (await descubrir()) as { nuevos: string[]; fallos: string[] }
    expect(r.nuevos).toEqual(['youtube UC1'])
    expect(r.fallos[0]).toMatch(/^instagram: respondió 400/)
    expect(r.fallos[1]).toMatch(/^facebook: respondió 400/)
    expect(emitidos).toContain('channel.discovery_failed')
  })

  it('un bloqueo de Meta se diagnostica: si el token vale, qué permisos tiene y si hasta /me falla', async () => {
    await conectar('meta', 'token-meta')
    respuestas[META] = {
      status: 403,
      body: { error: { message: 'API access blocked.', code: 200 } },
    }
    respuestas['https://graph.facebook.com/v21.0/debug_token'] = {
      status: 200,
      body: { data: { is_valid: true, scopes: ['instagram_basic', 'pages_show_list'] } },
    }
    respuestas['https://graph.facebook.com/v21.0/me?'] = {
      status: 403,
      body: { error: { message: 'API access blocked.', code: 200 } },
    }
    const r = (await createDescubrirCanales({
      fetch: buscar,
      env: { META_APP_ID: '17', META_APP_SECRET: 'secreto' },
    })(ctx())) as { fallos: string[] }

    expect(r.fallos[0]).toMatch(/^instagram: respondió 403.*API access blocked/)
    expect(r.fallos[0]).toMatch(
      /el token es válido; permisos concedidos: instagram_basic, pages_show_list/,
    )
    expect(r.fallos[0]).toMatch(/\/me también falla .*el bloqueo es de la app o de la cuenta/)
    expect(r.fallos[0]).not.toMatch(/secreto/)
  })

  it('una cuenta de Meta sin Instagram profesional se explica, no se inventa un canal', async () => {
    await conectar('meta', 'token-meta')
    respuestas[META] = { status: 200, body: { data: [{ name: 'Solo página' }] } }
    const r = (await descubrir()) as { fallos: string[] }
    expect(r.fallos[0]).toMatch(/ninguna cuenta profesional de Instagram/)
    expect(await canales()).toEqual([])
  })
})
