import { describe, expect, it } from 'vitest'
import { FacebookPagePublisher } from './facebook'
import type { MemoriaDeSubida, SesionDeSubida } from './youtube'

interface Llamada {
  host: 'graph' | 'graph-video'
  metodo: string
  ruta: string
  campos: Record<string, string>
}

/**
 * Una API de Graph de juguete con sus dos hosts: el normal, para fotos y para
 * preguntar quién es la página, y `graph-video`, que es donde vive la subida
 * de vídeo. Los dos comparten forma de error a propósito: es lo que prueba que
 * `clasificarGraph` sirve para los dos sin duplicarla.
 */
function graphFalso(opciones: { errorEn?: string; error?: object } = {}) {
  const llamadas: Llamada[] = []
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url))
    const host = u.hostname.startsWith('graph-video') ? 'graph-video' : 'graph'
    const ruta = u.pathname.replace(/^\/v[\d.]+\//, '')
    const metodo = init?.method ?? 'GET'
    const campos =
      metodo === 'POST'
        ? Object.fromEntries(new URLSearchParams(String(init?.body ?? '')))
        : Object.fromEntries(u.searchParams)
    llamadas.push({ host, metodo, ruta, campos })
    const responder = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status })

    if (opciones.errorEn && ruta.endsWith(opciones.errorEn)) {
      return responder(400, { error: opciones.error })
    }
    if (host === 'graph-video' && metodo === 'POST' && ruta === 'PAGE1/videos') {
      return responder(200, { id: 'V1' })
    }
    if (host === 'graph' && metodo === 'POST' && ruta === 'PAGE1/photos') {
      return responder(200, { id: 'P1' })
    }
    if (host === 'graph' && metodo === 'GET' && ruta === 'PAGE1') {
      return responder(200, { id: 'PAGE1', name: 'La Tienda' })
    }
    return responder(404, { error: { message: `sin ruta ${host} ${metodo} ${ruta}` } })
  }) as typeof fetch
  return { f, llamadas }
}

function memoria(): MemoriaDeSubida & { apuntes: SesionDeSubida[] } {
  const apuntes: SesionDeSubida[] = []
  return {
    apuntes,
    async recordar(_key, s) {
      apuntes.push(s)
    },
    async recuperar() {
      return apuntes.at(-1) ?? null
    },
  }
}

const publicador = (f: typeof fetch, mem?: MemoriaDeSubida, acceso?: () => Promise<string>) =>
  new FacebookPagePublisher({
    pageId: 'PAGE1',
    acceso: acceso ?? (async () => 'tok-pagina'),
    fetch: f,
    ...(mem ? { memoria: mem } : {}),
  })

const pedido = {
  idempotencyKey: 'k1',
  title: 'Título',
  description: 'Un vídeo de la tienda',
  hashtags: ['modainfantil'],
}

describe('FacebookPagePublisher', () => {
  it('un vídeo va a graph-video con file_url, description y published=true', async () => {
    const { f, llamadas } = graphFalso()
    const mem = memoria()
    const r = await publicador(f, mem).publish({
      ...pedido,
      mediaPath: 'objeto:v.mp4',
      videoUrl: 'https://c.test/v.mp4',
    })

    expect(r).toEqual({
      externalId: 'V1',
      url: 'https://www.facebook.com/V1',
      visibility: 'public',
    })
    const llamada = llamadas.find((l) => l.ruta === 'PAGE1/videos')
    expect(llamada).toMatchObject({
      host: 'graph-video',
      metodo: 'POST',
      campos: {
        file_url: 'https://c.test/v.mp4',
        description: 'Un vídeo de la tienda',
        published: 'true',
      },
    })
    expect(mem.apuntes.map((a) => a.uri)).toEqual(['fb:enviando:', 'fb:video:V1'])
  })

  it('sin videoUrl no intenta descargar nada', async () => {
    const { f } = graphFalso()
    await expect(
      publicador(f).publish({ ...pedido, mediaPath: 'objeto:v.mp4' }),
    ).rejects.toMatchObject({ class: 'terminal' })
  })

  it('una imagen va a /photos con url y caption', async () => {
    const { f, llamadas } = graphFalso()
    const mem = memoria()
    const r = await publicador(f, mem).publish({ ...pedido, imagenes: ['https://c.test/a.jpg'] })

    expect(r).toEqual({
      externalId: 'P1',
      url: 'https://www.facebook.com/P1',
      visibility: 'public',
    })
    expect(llamadas.find((l) => l.ruta === 'PAGE1/photos')).toMatchObject({
      host: 'graph',
      campos: { url: 'https://c.test/a.jpg', caption: 'Un vídeo de la tienda' },
    })
    expect(mem.apuntes.map((a) => a.uri)).toEqual(['fb:enviando:', 'fb:foto:P1'])
  })

  it('sin imagen ni vídeo no inventa nada', async () => {
    const { f } = graphFalso()
    await expect(publicador(f).publish({ ...pedido })).rejects.toMatchObject({ class: 'terminal' })
  })

  it('sin credencial de Meta, ni disponible ni publicable', async () => {
    const { f } = graphFalso()
    const sinCredencial = publicador(f, undefined, async () => {
      throw new Error('No hay ninguna cuenta de Meta conectada en este proyecto')
    })
    expect(await sinCredencial.isAvailable()).toMatchObject({ ok: false })
    await expect(
      sinCredencial.publish({ ...pedido, imagenes: ['https://c.test/a.jpg'] }),
    ).rejects.toThrow(/Meta conectada/)
  })

  it('un token caducado es «vuelve a conectar», no un reintento', async () => {
    const { f } = graphFalso({
      errorEn: 'PAGE1/photos',
      error: { code: 190, message: 'Error validating access token' },
    })
    await expect(
      publicador(f).publish({ ...pedido, imagenes: ['https://c.test/a.jpg'] }),
    ).rejects.toMatchObject({ class: 'needs_auth', provider: 'facebook' })
  })

  it('whoami devuelve el id y el nombre de la página', async () => {
    const { f } = graphFalso()
    expect(await publicador(f).whoami()).toEqual({
      externalAccountId: 'PAGE1',
      displayName: 'La Tienda',
    })
  })
})

describe('reconciliar un envío de Facebook que quedó a medias', () => {
  it('sin apunte, nunca se creó nada: reenviar es seguro', async () => {
    const { f } = graphFalso()
    expect(await publicador(f, memoria()).findByIdempotency('k1')).toBeNull()
  })

  it('con lo publicado apuntado, ya está: no se repite', async () => {
    const { f } = graphFalso()
    const mem = memoria()
    await mem.recordar('k1', { uri: 'fb:video:V9', bytes: 1 })
    expect(await publicador(f, mem).findByIdempotency('k1')).toMatchObject({ externalId: 'V9' })
  })

  // Facebook pudo publicar y la respuesta perderse: no se sabe. Reenviar a
  // ciegas duplicaría; se deja a una persona (`undefined` -> revisión).
  it('con «enviando» y sin id, no se sabe si salió: no se reenvía a ciegas', async () => {
    const { f } = graphFalso()
    const mem = memoria()
    await mem.recordar('k1', { uri: 'fb:enviando:', bytes: 0 })
    expect(await publicador(f, mem).findByIdempotency('k1')).toBeUndefined()
  })

  it('un rechazo claro de Facebook consta como no publicado: reenviar es seguro', async () => {
    const { f } = graphFalso({
      errorEn: 'PAGE1/photos',
      error: { code: 190, message: 'Error validating access token' },
    })
    const mem = memoria()
    await expect(
      publicador(f, mem).publish({ ...pedido, imagenes: ['https://c.test/a.jpg'] }),
    ).rejects.toMatchObject({ class: 'needs_auth' })
    expect(mem.apuntes.map((a) => a.uri)).toEqual(['fb:enviando:', 'fb:rechazado:'])
    expect(await publicador(f, mem).findByIdempotency('k1')).toBeNull()
  })
})
