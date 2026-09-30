import { describe, expect, it } from 'vitest'
import { ComentariosFacebook, ComentariosInstagram, ComentariosYouTube } from './comentarios'

/** Un fetch que contesta por ruta y apunta lo que se le pidió. */
function fetchPorRuta(rutas: Record<string, { status?: number; cuerpo: unknown }>) {
  const llamadas: { url: string; init: RequestInit | undefined }[] = []
  const f = (async (entrada: string | URL, init?: RequestInit) => {
    const url = String(entrada)
    llamadas.push({ url, init })
    const clave = Object.keys(rutas).find((r) => url.includes(r))
    const r = clave ? rutas[clave]! : { status: 404, cuerpo: { error: 'no esperada' } }
    return new Response(JSON.stringify(r.cuerpo), { status: r.status ?? 200 })
  }) as unknown as typeof fetch
  return { f, llamadas }
}

const acceso = async () => 'token-de-prueba'
const CANAL = 'UCnuestroCanal'

describe('comentarios de YouTube', () => {
  const hilos = {
    items: [
      {
        snippet: {
          videoId: 'v1',
          topLevelComment: {
            id: 'c1',
            snippet: {
              authorDisplayName: 'María',
              authorChannelId: { value: 'UCmaria' },
              textOriginal: '¿Tienen talla 4?',
              publishedAt: '2026-09-30T10:00:00Z',
              likeCount: 2,
            },
          },
        },
      },
      {
        snippet: {
          topLevelComment: {
            id: 'c2',
            snippet: {
              authorDisplayName: 'Nosotros',
              authorChannelId: { value: CANAL },
              textOriginal: 'Gracias a todos',
            },
          },
        },
      },
      {
        snippet: {
          topLevelComment: {
            id: 'c3',
            snippet: {
              authorDisplayName: 'Luis',
              authorChannelId: { value: 'UCluis' },
              textOriginal: 'Me encanta',
            },
          },
        },
        replies: { comments: [{ snippet: { authorChannelId: { value: CANAL } } }] },
      },
    ],
  }

  it('lee los hilos del canal, sin los propios, y sabe cuáles ya se contestaron', async () => {
    const { f, llamadas } = fetchPorRuta({ '/commentThreads': { cuerpo: hilos } })
    const cs = await new ComentariosYouTube({ canalId: CANAL, acceso, fetchImpl: f }).leer()

    expect(cs.map((c) => c.externalId)).toEqual(['c1', 'c3'])
    expect(cs[0]).toMatchObject({
      platform: 'youtube',
      responderA: 'c1',
      mediaId: 'v1',
      autor: 'María',
      texto: '¿Tienen talla 4?',
      meGusta: 2,
      yaRespondido: false,
    })
    expect(cs[1]!.yaRespondido).toBe(true)

    const url = new URL(llamadas[0]!.url)
    expect(url.searchParams.get('allThreadsRelatedToChannelId')).toBe(CANAL)
    expect(url.searchParams.get('order')).toBe('time')
    expect((llamadas[0]!.init!.headers as Record<string, string>).authorization).toBe(
      'Bearer token-de-prueba',
    )
  })

  it('contesta al hilo con el texto', async () => {
    const { f, llamadas } = fetchPorRuta({ '/comments': { cuerpo: { id: 'r1' } } })
    const r = await new ComentariosYouTube({ canalId: CANAL, acceso, fetchImpl: f }).responder(
      'c1',
      '  ¡Sí! Tenemos de la 2 a la 8.  ',
    )
    expect(r.externalId).toBe('r1')
    expect(llamadas[0]!.init!.method).toBe('POST')
    expect(JSON.parse(String(llamadas[0]!.init!.body))).toEqual({
      snippet: { parentId: 'c1', textOriginal: '¡Sí! Tenemos de la 2 a la 8.' },
    })
  })

  it('sin el permiso de comentarios pide reconectar, no reintenta', async () => {
    const { f } = fetchPorRuta({
      '/comments': {
        status: 403,
        cuerpo: { error: { errors: [{ reason: 'insufficientPermissions' }] } },
      },
    })
    await expect(
      new ComentariosYouTube({ canalId: CANAL, acceso, fetchImpl: f }).responder('c1', 'hola'),
    ).rejects.toMatchObject({ class: 'needs_auth', message: expect.stringMatching(/Conexiones/) })
  })

  it('un vídeo con los comentarios cerrados no se reintenta', async () => {
    const { f } = fetchPorRuta({
      '/comments': { status: 403, cuerpo: { error: { errors: [{ reason: 'commentsDisabled' }] } } },
    })
    await expect(
      new ComentariosYouTube({ canalId: CANAL, acceso, fetchImpl: f }).responder('c1', 'hola'),
    ).rejects.toMatchObject({ class: 'terminal' })
  })

  it('no contesta con un texto vacío', async () => {
    const { f } = fetchPorRuta({})
    await expect(
      new ComentariosYouTube({ canalId: CANAL, acceso, fetchImpl: f }).responder('c1', '   '),
    ).rejects.toMatchObject({ class: 'terminal' })
  })
})

describe('comentarios de Instagram', () => {
  const rutas = {
    'ig1?fields=username': { cuerpo: { username: 'tienda_luna' } },
    'ig1/media': {
      cuerpo: {
        data: [
          { id: 'm1', comments_count: 2 },
          { id: 'm2', comments_count: 0 },
        ],
      },
    },
    'm1/comments': {
      cuerpo: {
        data: [
          {
            id: 'k1',
            text: '¿Precio?',
            username: 'ana',
            timestamp: '2026-09-30T09:00:00+0000',
            replies: { data: [{ username: 'tienda_luna' }] },
          },
          { id: 'k2', text: 'Gracias', username: 'tienda_luna' },
          { id: 'k3', text: 'Precioso', username: 'pepa', timestamp: '2026-09-30T11:00:00+0000' },
        ],
      },
    },
    'k3/replies': { cuerpo: { id: 'rr' } },
  }

  it('lee los comentarios de lo reciente, sin los propios, lo más nuevo primero', async () => {
    const { f, llamadas } = fetchPorRuta(rutas)
    const cs = await new ComentariosInstagram({ igUserId: 'ig1', acceso, fetchImpl: f }).leer()
    expect(cs.map((c) => [c.externalId, c.yaRespondido])).toEqual([
      ['k3', false],
      ['k1', true],
    ])
    // Una publicación sin comentarios no cuesta una llamada.
    expect(llamadas.some((l) => l.url.includes('m2/comments'))).toBe(false)
  })

  it('contesta al comentario', async () => {
    const { f, llamadas } = fetchPorRuta(rutas)
    const r = await new ComentariosInstagram({ igUserId: 'ig1', acceso, fetchImpl: f }).responder(
      'k3',
      '¡Gracias, Pepa!',
    )
    expect(r.externalId).toBe('rr')
    expect(llamadas[0]!.url).toContain('/k3/replies')
    expect(String(llamadas[0]!.init!.body)).toBe(
      new URLSearchParams({ message: '¡Gracias, Pepa!' }).toString(),
    )
  })

  it('sin permiso, el error de Meta pide reconectar', async () => {
    const { f } = fetchPorRuta({
      'ig1?fields=username': {
        status: 403,
        cuerpo: { error: { code: 10, message: 'Permission' } },
      },
    })
    await expect(
      new ComentariosInstagram({ igUserId: 'ig1', acceso, fetchImpl: f }).leer(),
    ).rejects.toMatchObject({ class: 'needs_auth' })
  })
})

describe('comentarios de Facebook', () => {
  const rutas = {
    'pag1/published_posts': {
      cuerpo: {
        data: [
          {
            id: 'p1',
            comments: {
              data: [
                {
                  id: 'f1',
                  message: '¿Hacen envíos?',
                  from: { id: 'u1', name: 'Rosa' },
                  created_time: '2026-09-30T08:00:00+0000',
                },
                { id: 'f2', message: 'Nuevo catálogo', from: { id: 'pag1', name: 'Tienda' } },
                {
                  id: 'f3',
                  message: 'Bonito',
                  from: { id: 'u2', name: 'Eva' },
                  comments: { data: [{ from: { id: 'pag1' } }] },
                },
              ],
            },
          },
        ],
      },
    },
    'f1/comments': { cuerpo: { id: 'fr' } },
  }

  it('lee los comentarios de la página, sin los de la propia página', async () => {
    const { f } = fetchPorRuta(rutas)
    const cs = await new ComentariosFacebook({ pageId: 'pag1', acceso, fetchImpl: f }).leer()
    expect(cs.map((c) => [c.externalId, c.autor, c.yaRespondido])).toEqual([
      ['f1', 'Rosa', false],
      ['f3', 'Eva', true],
    ])
  })

  it('contesta al comentario', async () => {
    const { f, llamadas } = fetchPorRuta(rutas)
    const r = await new ComentariosFacebook({ pageId: 'pag1', acceso, fetchImpl: f }).responder(
      'f1',
      'Sí, a todo el país.',
    )
    expect(r.externalId).toBe('fr')
    expect(llamadas[0]!.url).toContain('/f1/comments')
  })
})
