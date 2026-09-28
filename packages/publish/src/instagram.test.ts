import { describe, expect, it } from 'vitest'
import { InstagramPublisher, pieDeInstagram } from './instagram'
import type { MemoriaDeSubida, SesionDeSubida } from './youtube'

interface Llamada {
  metodo: string
  ruta: string
  campos: Record<string, string>
}

/**
 * Una API de Graph de juguete: contenedores que se crean, se preparan y se
 * publican. Lo justo para comprobar el orden de las llamadas y lo que se apunta.
 */
function graphFalso(opciones: { estado?: string; errorEn?: string; error?: object } = {}) {
  const llamadas: Llamada[] = []
  let n = 0
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url))
    const ruta = u.pathname.replace(/^\/v[\d.]+\//, '')
    const metodo = init?.method ?? 'GET'
    const campos =
      metodo === 'POST'
        ? Object.fromEntries(new URLSearchParams(String(init?.body ?? '')))
        : Object.fromEntries(u.searchParams)
    llamadas.push({ metodo, ruta, campos })
    const responder = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status })

    if (opciones.errorEn && ruta.endsWith(opciones.errorEn)) {
      return responder(400, { error: opciones.error })
    }
    if (metodo === 'POST' && ruta === 'IG1/media') return responder(200, { id: `c${++n}` })
    if (metodo === 'POST' && ruta === 'IG1/media_publish') return responder(200, { id: 'M1' })
    if (metodo === 'GET' && campos['fields'] === 'status_code') {
      return responder(200, { status_code: opciones.estado ?? 'FINISHED' })
    }
    if (metodo === 'GET' && campos['fields'] === 'permalink') {
      return responder(200, { permalink: 'https://www.instagram.com/p/xyz/' })
    }
    if (metodo === 'GET' && ruta === 'IG1') {
      return responder(200, { id: 'IG1', username: 'tienda', name: 'Tienda' })
    }
    if (metodo === 'GET' && campos['fields'] === 'like_count,comments_count') {
      return responder(200, { like_count: 12, comments_count: 3 })
    }
    if (ruta.endsWith('/insights'))
      return responder(400, { error: { code: 10, message: 'sin permiso' } })
    return responder(404, { error: { message: `sin ruta ${metodo} ${ruta}` } })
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

const publicador = (f: typeof fetch, mem?: MemoriaDeSubida) =>
  new InstagramPublisher({
    igUserId: 'IG1',
    acceso: async () => 'tok',
    fetch: f,
    pausaMs: 1,
    esperaMaxMs: 50,
    ...(mem ? { memoria: mem } : {}),
  })

const pedido = {
  idempotencyKey: 'k1',
  title: 'Título',
  description: 'Vestidos para el verano',
  hashtags: ['modainfantil', '#verano'],
}

describe('pie de Instagram', () => {
  it('pone las etiquetas detrás, sin repetir las que ya están escritas', () => {
    expect(
      pieDeInstagram({ title: 't', description: 'Hola #verano', hashtags: ['verano', 'kids'] }),
    ).toBe('Hola #verano\n\n#kids')
  })

  it('no pasa de 30 etiquetas ni de 2.200 caracteres', () => {
    const muchas = Array.from({ length: 40 }, (_, i) => `e${i}`)
    const pie = pieDeInstagram({ title: 'x'.repeat(3000), description: null, hashtags: muchas })
    expect(pie.length).toBeLessThanOrEqual(2200)
    const corto = pieDeInstagram({ title: 'x', description: null, hashtags: muchas })
    expect(corto.match(/#/g)).toHaveLength(30)
  })
})

describe('InstagramPublisher', () => {
  it('una imagen: contenedor, espera, publicación y enlace, apuntando cada paso', async () => {
    const { f, llamadas } = graphFalso()
    const mem = memoria()
    const r = await publicador(f, mem).publish({ ...pedido, imagenes: ['https://c.test/a.jpg'] })

    expect(r).toEqual({
      externalId: 'M1',
      url: 'https://www.instagram.com/p/xyz/',
      visibility: 'public',
    })
    expect(llamadas[0]).toMatchObject({
      metodo: 'POST',
      ruta: 'IG1/media',
      campos: { image_url: 'https://c.test/a.jpg' },
    })
    expect(llamadas[0]!.campos['caption']).toBe('Vestidos para el verano\n\n#modainfantil #verano')
    expect(llamadas.find((l) => l.ruta === 'IG1/media_publish')?.campos).toEqual({
      creation_id: 'c1',
    })
    expect(mem.apuntes.map((a) => a.uri)).toEqual(['ig:contenedor:c1', 'ig:media:M1'])
  })

  it('un carrusel: un contenedor por imagen y uno que los agrupa, con el pie solo en el grupo', async () => {
    const { f, llamadas } = graphFalso()
    await publicador(f).publish({
      ...pedido,
      imagenes: ['https://c.test/1.jpg', 'https://c.test/2.jpg', 'https://c.test/3.jpg'],
    })
    const creados = llamadas.filter((l) => l.metodo === 'POST' && l.ruta === 'IG1/media')
    expect(creados).toHaveLength(4)
    expect(creados.slice(0, 3).every((l) => l.campos['is_carousel_item'] === 'true')).toBe(true)
    expect(creados.slice(0, 3).every((l) => !l.campos['caption'])).toBe(true)
    expect(creados[3]!.campos).toMatchObject({ media_type: 'CAROUSEL', children: 'c1,c2,c3' })
    expect(creados[3]!.campos['caption']).toContain('#modainfantil')
  })

  it('sin imágenes ni vídeo no inventa nada', async () => {
    const { f } = graphFalso()
    await expect(publicador(f).publish({ ...pedido })).rejects.toThrow(/ninguna imagen ni vídeo/)
  })

  it('un token caducado es «vuelve a conectar», no un reintento', async () => {
    const { f } = graphFalso({
      errorEn: 'IG1/media',
      error: { code: 190, message: 'Error validating access token' },
    })
    await expect(
      publicador(f).publish({ ...pedido, imagenes: ['https://c.test/a.jpg'] }),
    ).rejects.toMatchObject({ class: 'needs_auth' })
  })

  it('si Instagram no pudo preparar la imagen, no publica', async () => {
    const { f, llamadas } = graphFalso({ estado: 'ERROR' })
    await expect(
      publicador(f).publish({ ...pedido, imagenes: ['https://c.test/a.jpg'] }),
    ).rejects.toMatchObject({ class: 'terminal' })
    expect(llamadas.some((l) => l.ruta === 'IG1/media_publish')).toBe(false)
  })

  it('whoami devuelve el id de la cuenta profesional y su @', async () => {
    const { f } = graphFalso()
    expect(await publicador(f).whoami()).toEqual({
      externalAccountId: 'IG1',
      handle: '@tienda',
      displayName: 'Tienda',
    })
  })
})

describe('Reels', () => {
  it('sin videoUrl no intenta descargar nada', async () => {
    const { f } = graphFalso()
    await expect(
      publicador(f).publish({ ...pedido, mediaPath: 'objeto:x.mp4' }),
    ).rejects.toMatchObject({ class: 'terminal' })
  })

  it('contenedor de vídeo, espera y publicación, apuntando cada paso', async () => {
    const { f, llamadas } = graphFalso()
    const mem = memoria()
    const r = await publicador(f, mem).publish({
      ...pedido,
      mediaPath: 'objeto:reel.mp4',
      videoUrl: 'https://c.test/reel.mp4',
    })

    expect(r).toEqual({
      externalId: 'M1',
      url: 'https://www.instagram.com/p/xyz/',
      visibility: 'public',
    })
    const creacion = llamadas.find((l) => l.metodo === 'POST' && l.ruta === 'IG1/media')
    expect(creacion?.campos).toMatchObject({
      media_type: 'REELS',
      video_url: 'https://c.test/reel.mp4',
      share_to_feed: 'true',
    })
    expect(llamadas.find((l) => l.ruta === 'IG1/media_publish')?.campos).toEqual({
      creation_id: 'c1',
    })
    expect(mem.apuntes.map((a) => a.uri)).toEqual(['ig:contenedor:c1', 'ig:media:M1'])
  })

  it('si Instagram tarda en procesar el vídeo, no bloquea: aplaza con un error reintentable', async () => {
    const { f, llamadas } = graphFalso({ estado: 'IN_PROGRESS' })
    const mem = memoria()
    const publicadorReel = new InstagramPublisher({
      igUserId: 'IG1',
      acceso: async () => 'tok',
      fetch: f,
      pausaMs: 1,
      esperaReelMs: 10,
      reintentoReelMs: 12_345,
      memoria: mem,
    })

    const error = await publicadorReel
      .publish({ ...pedido, mediaPath: 'objeto:reel.mp4', videoUrl: 'https://c.test/reel.mp4' })
      .catch((e) => e)
    expect(error).toMatchObject({ class: 'retryable', retryAfterMs: 12_345 })
    // El contenedor quedó apuntado ANTES de esperar: es lo que permite que el
    // siguiente intento pregunte por el mismo en vez de crear otro.
    expect(mem.apuntes.map((a) => a.uri)).toEqual(['ig:contenedor:c1'])
    expect(llamadas.some((l) => l.ruta === 'IG1/media_publish')).toBe(false)
  })

  it('un reintento con el contenedor ya apuntado pregunta por ÉL, no crea uno nuevo', async () => {
    const { f, llamadas } = graphFalso({ estado: 'FINISHED' })
    const mem = memoria()
    await mem.recordar('k1', { uri: 'ig:contenedor:c1', bytes: 0 })

    const r = await publicador(f, mem).publish({
      ...pedido,
      mediaPath: 'objeto:reel.mp4',
      videoUrl: 'https://c.test/reel.mp4',
    })

    expect(r.externalId).toBe('M1')
    expect(llamadas.some((l) => l.metodo === 'POST' && l.ruta === 'IG1/media')).toBe(false)
    expect(llamadas.find((l) => l.ruta === 'IG1/media_publish')?.campos).toEqual({
      creation_id: 'c1',
    })
  })
})

describe('reconciliar un envío que quedó a medias', () => {
  it('sin apunte, nunca se creó nada: reenviar es seguro', async () => {
    const { f } = graphFalso()
    expect(await publicador(f, memoria()).findByIdempotency('k1')).toBeNull()
  })

  it('con la publicación apuntada, ya está: no se repite', async () => {
    const { f } = graphFalso()
    const mem = memoria()
    await mem.recordar('k1', { uri: 'ig:media:M9', bytes: 1 })
    expect(await publicador(f, mem).findByIdempotency('k1')).toMatchObject({ externalId: 'M9' })
  })

  it('contenedor publicado sin id conocido: no se puede saber, se pregunta', async () => {
    const { f } = graphFalso({ estado: 'PUBLISHED' })
    const mem = memoria()
    await mem.recordar('k1', { uri: 'ig:contenedor:c7', bytes: 0 })
    expect(await publicador(f, mem).findByIdempotency('k1')).toBeUndefined()
  })

  it('contenedor sin publicar: no salió, se puede reenviar', async () => {
    const { f } = graphFalso({ estado: 'FINISHED' })
    const mem = memoria()
    await mem.recordar('k1', { uri: 'ig:contenedor:c7', bytes: 0 })
    expect(await publicador(f, mem).findByIdempotency('k1')).toBeNull()
  })
})

describe('métricas', () => {
  it('me gusta y comentarios aunque falte el permiso de estadísticas', async () => {
    const { f } = graphFalso()
    expect(await publicador(f).metrics('M1')).toMatchObject({ likes: 12, comments: 3 })
  })
})
