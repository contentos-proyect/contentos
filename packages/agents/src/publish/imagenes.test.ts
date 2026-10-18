import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { JsonObject, ProjectId } from '@contentos/core'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import type { StepContext } from '@contentos/engine'
import type { PublishRequest, Publisher } from '@contentos/publish'
import { createPublishSend, publishPlan } from './handlers'

/**
 * Un post o un carrusel de Instagram, del plan a la red: las imágenes viajan
 * como ids de la biblioteca y se convierten en URLs firmadas justo al enviar.
 */

let h: TestHarness
let P: ProjectId
let recibido: PublishRequest | null

const instagramFalso: Publisher = {
  platform: 'instagram',
  isAvailable: async () => ({ ok: true }),
  whoami: async () => ({ externalAccountId: 'IG1', handle: '@tienda' }),
  publish: async (req) => {
    recibido = req
    return { externalId: 'M1', url: 'https://www.instagram.com/p/M1/', visibility: 'public' }
  },
  findByIdempotency: async () => null,
}

function ctx(input: JsonObject = {}, params: JsonObject = {}): StepContext {
  return {
    scope: { projectId: P, runId: '11111111-1111-4111-8111-111111111111', actor: 'test' },
    db: { run: ((fn) => h.db.withProject(P, fn)) as StepContext['db']['run'] },
    input,
    outputs: {},
    params,
    emit: async () => {},
    spend: async () => {},
    logger: { log: () => {} },
    signal: new AbortController().signal,
  } as unknown as StepContext
}

const sql = <T>(q: string, v: unknown[] = []) => h.db.withProject(P, (s) => s.query<T>(q, v))

async function imagen(key: string): Promise<string> {
  const [fila] = await sql<{ id: string }>(
    `insert into assets (project_id, kind, origin, storage_key, checksum, status)
     values ($1, 'image', 'generated', $2, $3, 'ready') returning id`,
    [P, key, randomBytes(16)],
  )
  return fila!.id
}

beforeAll(async () => {
  h = await createTestDb()
  P = await h.createProject('imagenes', 'Ropa')
}, 60_000)

afterAll(async () => await h?.close())

beforeEach(async () => {
  recibido = null
  await h.db.withSystem(async (s) => {
    for (const t of ['publications', 'channels', 'scripts', 'assets'])
      await s.query(`delete from ${t}`)
  })
  await sql(
    `insert into channels (project_id, platform, external_account_id, handle)
     values ($1, 'instagram', 'IG1', '@tienda')`,
    [P],
  )
})

describe('un carrusel del plan a Instagram', () => {
  it('se planifica con sus imágenes y sin vídeo, y se envía con las URLs firmadas en su orden', async () => {
    const [guion] = await sql<{ id: string }>(
      `insert into scripts (project_id, hook) values ($1, 'Vestidos de verano') returning id`,
      [P],
    )
    const a = await imagen('imagenes/primera.jpg')
    const b = await imagen('imagenes/segunda.jpg')

    await publishPlan(ctx({ scriptId: guion!.id, platforms: ['instagram'], assetIds: [a, b] }))

    const [envio] = await sql<{ asset_ids: string[]; media_path: string | null }>(
      `select asset_ids, media_path from publications`,
    )
    expect(envio!.asset_ids).toEqual([a, b])
    expect(envio!.media_path).toBeNull()

    const enviar = createPublishSend({
      publishers: [],
      enVivo: async (_ctx, platform, cuenta) =>
        platform === 'instagram' && cuenta === 'IG1' ? instagramFalso : null,
      urlDeMedio: (projectId, key) => `https://contentos.test/${projectId}/${key}?firmado`,
    })
    await enviar(ctx())

    expect(recibido?.imagenes).toEqual([
      `https://contentos.test/${P}/imagenes/primera.jpg?firmado`,
      `https://contentos.test/${P}/imagenes/segunda.jpg?firmado`,
    ])
    const [final] = await sql<{ state: string; external_id: string }>(
      `select state, external_id from publications`,
    )
    expect(final).toEqual({ state: 'published', external_id: 'M1' })
  })

  it('sin forma de firmar, no manda un pie de foto suelto: falla y lo dice', async () => {
    const [guion] = await sql<{ id: string }>(
      `insert into scripts (project_id, hook) values ($1, 'Vestidos') returning id`,
      [P],
    )
    const a = await imagen('imagenes/x.jpg')
    await publishPlan(ctx({ scriptId: guion!.id, platforms: ['instagram'], assetIds: [a] }))

    await createPublishSend({ publishers: [], enVivo: async () => instagramFalso })(ctx())

    expect(recibido).toBeNull()
    const [final] = await sql<{ state: string; last_error: { motivo?: string } }>(
      `select state, last_error from publications`,
    )
    expect(final!.state).toBe('failed')
    expect(JSON.stringify(final!.last_error)).toMatch(/firmar/)
  })
})
