import { describe, expect, it } from 'vitest'
import { ContentOsError } from '@contentos/core'
import {
  YouTubePublisher,
  type ArchivoLocal,
  type MemoriaDeSubida,
  type SesionDeSubida,
} from './youtube'

/**
 * Estas pruebas no van de subir un vídeo. Van de lo que pasa cuando la subida
 * se rompe por la mitad, que es el caso normal —una subida dura minutos— y el
 * único en el que se puede publicar dos veces.
 *
 * Publicar dos veces es peor que no publicar, así que lo que se comprueba aquí
 * es sobre todo cuándo el adaptador dice «no lo sé» en vez de inventarse un
 * «no llegó» que provocaría un reenvío.
 */

interface Llamada {
  url: string
  method: string
  headers: Record<string, string>
  body: unknown
}

function memoriaFalsa(): MemoriaDeSubida & { mapa: Map<string, SesionDeSubida> } {
  const mapa = new Map<string, SesionDeSubida>()
  return {
    mapa,
    async recordar(key, sesion) {
      mapa.set(key, sesion)
    },
    async recuperar(key) {
      return mapa.get(key) ?? null
    },
  }
}

const ARCHIVO: ArchivoLocal = {
  async bytes() {
    return 1024
  },
  async cuerpo() {
    return 'BYTES-DE-VIDEO'
  },
}

/** Responde lo que se le diga, por orden, y apunta lo que le pidieron. */
function red(
  respuestas: (() => Response | Promise<Response>)[],
  registro: Llamada[],
): typeof fetch {
  let i = 0
  return async (input, init) => {
    registro.push({
      url: String(input),
      method: init?.method ?? 'GET',
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body,
    })
    const siguiente = respuestas[Math.min(i, respuestas.length - 1)]
    i++
    if (!siguiente) throw new Error('sin respuesta preparada')
    return await siguiente()
  }
}

const json = (cuerpo: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(cuerpo), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })

const SESION = 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=abc'

function publicador(
  respuestas: (() => Response | Promise<Response>)[],
  extra: {
    memoria?: ReturnType<typeof memoriaFalsa>
    sintetico?: boolean
    paraNinos?: boolean
  } = {},
): {
  yt: YouTubePublisher
  llamadas: Llamada[]
  memoria: ReturnType<typeof memoriaFalsa>
} {
  const llamadas: Llamada[] = []
  const memoria = extra.memoria ?? memoriaFalsa()
  const yt = new YouTubePublisher({
    acceso: async () => 'token-vivo',
    memoria,
    archivo: ARCHIVO,
    fetchImpl: red(respuestas, llamadas),
    ...(extra.sintetico === undefined ? {} : { sintetico: extra.sintetico }),
    ...(extra.paraNinos === undefined ? {} : { paraNinos: extra.paraNinos }),
  })
  return { yt, llamadas, memoria }
}

const ENVIO = {
  idempotencyKey: 'guion-1:canal-1',
  title: 'Cinco cosas sobre vacas',
  description: 'Lo que nadie te cuenta',
  mediaPath: '/tmp/vacas.mp4',
  visibility: 'private' as const,
}

describe('quién es la cuenta', () => {
  it('lee el canal de la cuenta conectada', async () => {
    const { yt, llamadas } = publicador([
      () => json({ items: [{ id: 'UC123', snippet: { title: 'Vacas', customUrl: '@vacas' } }] }),
    ])
    expect(await yt.whoami()).toEqual({
      externalAccountId: 'UC123',
      handle: '@vacas',
      displayName: 'Vacas',
    })
    expect(llamadas[0]?.url).toContain('mine=true')
    expect(llamadas[0]?.url).toContain('part=id%2Csnippet')
  })

  it('una cuenta de Google sin canal lo dice con esas palabras', async () => {
    const { yt } = publicador([() => json({ items: [] })])
    await expect(yt.whoami()).rejects.toThrow(/no tiene ningún canal de YouTube/)
  })

  it('un token caducado pide reconectar, no reintentar', async () => {
    const { yt } = publicador([() => json({ error: 'invalid' }, 401)])
    await expect(yt.whoami()).rejects.toMatchObject({ class: 'needs_auth' })
  })
})

describe('subir', () => {
  it('abre sesión reanudable, declara tamaño y tipo, y devuelve el vídeo', async () => {
    const { yt, llamadas } = publicador([
      () => new Response(null, { status: 200, headers: { location: SESION } }),
      () => json({ id: 'vid-1', status: { privacyStatus: 'private' } }, 201),
    ])

    expect(await yt.publish(ENVIO)).toEqual({
      externalId: 'vid-1',
      url: 'https://www.youtube.com/watch?v=vid-1',
      visibility: 'private',
    })

    const apertura = llamadas[0]!
    expect(apertura.url).toContain('uploadType=resumable')
    expect(apertura.url).toContain('part=snippet%2Cstatus')
    expect(apertura.headers['x-upload-content-length']).toBe('1024')
    expect(apertura.headers['x-upload-content-type']).toBe('video/mp4')
    const cuerpo = JSON.parse(String(apertura.body)) as {
      snippet: { title: string; categoryId: string }
      status: Record<string, unknown>
    }
    expect(cuerpo.snippet.title).toBe('Cinco cosas sobre vacas')
    expect(cuerpo.snippet.categoryId).toBe('22')
    expect(cuerpo.status['privacyStatus']).toBe('private')
    // Sin declaración explícita, el campo NO viaja: decidir si un vídeo es
    // sintético es del dueño del canal, no del programa.
    expect(cuerpo.status).not.toHaveProperty('containsSyntheticMedia')

    expect(llamadas[1]?.url).toBe(SESION)
    expect(llamadas[1]?.method).toBe('PUT')
  })

  it('guarda la sesión ANTES de mandar un solo byte', async () => {
    // Si el orden fuera el contrario, un corte durante la subida dejaría bytes
    // en Google y ninguna forma de preguntar por ellos.
    const { yt, memoria } = publicador([
      () => new Response(null, { status: 200, headers: { location: SESION } }),
      () => {
        throw new Error('se cayó la red a mitad de la subida')
      },
    ])
    await expect(yt.publish(ENVIO)).rejects.toThrow(/se cayó la red/)
    expect(memoria.mapa.get(ENVIO.idempotencyKey)).toEqual({ uri: SESION, bytes: 1024 })
  })

  it('sin URI de sesión no manda nada', async () => {
    const { yt, llamadas } = publicador([() => new Response(null, { status: 200 })])
    await expect(yt.publish(ENVIO)).rejects.toThrow(/no devolvió la URI de sesión/)
    expect(llamadas).toHaveLength(1)
  })

  it('programar obliga a entrar en privado', async () => {
    const { yt, llamadas } = publicador([
      () => new Response(null, { status: 200, headers: { location: SESION } }),
      () => json({ id: 'vid-2' }, 201),
    ])
    await yt.publish({
      ...ENVIO,
      visibility: 'public',
      scheduledFor: new Date('2026-10-01T09:00:00.000Z'),
    })
    const cuerpo = JSON.parse(String(llamadas[0]!.body)) as { status: Record<string, unknown> }
    expect(cuerpo.status['privacyStatus']).toBe('private')
    expect(cuerpo.status['publishAt']).toBe('2026-10-01T09:00:00.000Z')
  })

  it('recorta lo que YouTube no acepta en vez de que lo rechace', async () => {
    const { yt, llamadas } = publicador([
      () => new Response(null, { status: 200, headers: { location: SESION } }),
      () => json({ id: 'vid-3' }, 201),
    ])
    await yt.publish({
      ...ENVIO,
      title: `<script>${'a'.repeat(200)}`,
      description: 'b'.repeat(6000),
    })
    const cuerpo = JSON.parse(String(llamadas[0]!.body)) as { snippet: Record<string, string> }
    expect(cuerpo.snippet['title']).toHaveLength(100)
    expect(cuerpo.snippet['title']).not.toContain('<')
    expect(cuerpo.snippet['description']).toHaveLength(5000)
  })

  it('un envío sin vídeo no se intenta siquiera', async () => {
    const { yt, llamadas } = publicador([() => json({}, 200)])
    await expect(yt.publish({ ...ENVIO, mediaPath: null })).rejects.toMatchObject({
      class: 'terminal',
    })
    expect(llamadas).toHaveLength(0)
  })

  it('la cuota agotada se distingue de un permiso que falta', async () => {
    const { yt } = publicador([
      () => json({ error: { errors: [{ reason: 'uploadLimitExceeded' }] } }, 403),
    ])
    const err = await yt.publish(ENVIO).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ContentOsError)
    expect((err as ContentOsError).class).toBe('rate_limited')
    expect((err as ContentOsError).message).toMatch(/cuota del día/)
  })

  it('declara contenido sintético solo si se le dice', async () => {
    const { yt, llamadas } = publicador(
      [
        () => new Response(null, { status: 200, headers: { location: SESION } }),
        () => json({ id: 'vid-4' }, 201),
      ],
      { sintetico: true },
    )
    await yt.publish(ENVIO)
    const cuerpo = JSON.parse(String(llamadas[0]!.body)) as { status: Record<string, unknown> }
    expect(cuerpo.status['containsSyntheticMedia']).toBe(true)
  })

  it('declara contenido para niños cuando el proyecto lo es, y si no, no toca el campo', async () => {
    const respuestas = () => [
      () => new Response(null, { status: 200, headers: { location: SESION } }),
      () => json({ id: 'vid-5' }, 201),
    ]
    const ninos = publicador(respuestas(), { paraNinos: true })
    await ninos.yt.publish(ENVIO)
    const cuerpo = JSON.parse(String(ninos.llamadas[0]!.body)) as {
      status: Record<string, unknown>
    }
    expect(cuerpo.status['selfDeclaredMadeForKids']).toBe(true)

    const normal = publicador(respuestas())
    await normal.yt.publish(ENVIO)
    const otro = JSON.parse(String(normal.llamadas[0]!.body)) as { status: object }
    expect(otro.status).not.toHaveProperty('selfDeclaredMadeForKids')
  })
})

describe('¿llegó el envío anterior?', () => {
  it('sin sesión guardada: no llegó, y no cuesta una llamada', async () => {
    const { yt, llamadas } = publicador([() => json({}, 200)])
    expect(await yt.findByIdempotency('nunca-visto')).toBeNull()
    expect(llamadas).toHaveLength(0)
  })

  it('308 es certeza de que NO llegó: lo dice YouTube, no nosotros', async () => {
    const memoria = memoriaFalsa()
    memoria.mapa.set('k', { uri: SESION, bytes: 1024 })
    const { yt, llamadas } = publicador([() => new Response(null, { status: 308 })], { memoria })

    expect(await yt.findByIdempotency('k')).toBeNull()
    expect(llamadas[0]?.headers['content-range']).toBe('bytes */1024')
    expect(llamadas[0]?.headers['content-length']).toBe('0')
  })

  it('la sesión terminada devuelve el vídeo que se creó', async () => {
    const memoria = memoriaFalsa()
    memoria.mapa.set('k', { uri: SESION, bytes: 1024 })
    const { yt } = publicador(
      [() => json({ id: 'vid-9', status: { privacyStatus: 'unlisted' } })],
      {
        memoria,
      },
    )
    expect(await yt.findByIdempotency('k')).toEqual({
      externalId: 'vid-9',
      url: 'https://www.youtube.com/watch?v=vid-9',
      visibility: 'unlisted',
    })
  })

  it('una sesión caducada es «no se puede saber», nunca «reenvía»', async () => {
    const memoria = memoriaFalsa()
    memoria.mapa.set('k', { uri: SESION, bytes: 1024 })
    const { yt } = publicador([() => new Response('gone', { status: 404 })], { memoria })
    expect(await yt.findByIdempotency('k')).toBeUndefined()
  })

  it('si la consulta ni siquiera llega, tampoco se sabe nada', async () => {
    const memoria = memoriaFalsa()
    memoria.mapa.set('k', { uri: SESION, bytes: 1024 })
    const { yt } = publicador(
      [
        () => {
          throw new Error('ECONNRESET')
        },
      ],
      { memoria },
    )
    expect(await yt.findByIdempotency('k')).toBeUndefined()
  })
})

describe('métricas', () => {
  it('convierte las cadenas de YouTube en números y guarda el crudo', async () => {
    const { yt } = publicador([
      () =>
        json({
          items: [{ statistics: { viewCount: '1204', likeCount: '37', commentCount: '4' } }],
        }),
    ])
    expect(await yt.metrics('vid-1')).toEqual({
      views: 1204,
      likes: 37,
      comments: 4,
      raw: { viewCount: '1204', likeCount: '37', commentCount: '4' },
    })
  })

  it('un vídeo que no aparece no es «cero visitas»', async () => {
    const { yt } = publicador([() => json({ items: [] })])
    expect(await yt.metrics('borrado')).toBeUndefined()
  })
})

describe('disponibilidad', () => {
  it('sin cuenta conectada responde que no, con el motivo', async () => {
    const yt = new YouTubePublisher({
      acceso: () => Promise.reject(new Error('no hay ninguna cuenta de Google conectada')),
      memoria: memoriaFalsa(),
      archivo: ARCHIVO,
      fetchImpl: red([], []),
    })
    expect(await yt.isAvailable()).toEqual({
      ok: false,
      reason: 'no hay ninguna cuenta de Google conectada',
    })
  })
})
