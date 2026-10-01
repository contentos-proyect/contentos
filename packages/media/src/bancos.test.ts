import { describe, expect, it } from 'vitest'
import { descargarMaterial, ordenarArchivos, Pexels, Pixabay } from './bancos'

function fetchFijo(status: number, cuerpo: unknown) {
  const llamadas: { url: string; init: RequestInit | undefined }[] = []
  const f = (async (u: string | URL, init?: RequestInit) => {
    llamadas.push({ url: String(u), init })
    return new Response(JSON.stringify(cuerpo), { status })
  }) as unknown as typeof fetch
  return { f, llamadas }
}

describe('Pexels', () => {
  const videos = {
    videos: [
      {
        id: 101,
        width: 1080,
        height: 1920,
        url: 'https://www.pexels.com/video/101/',
        image: 'https://images.pexels.com/videos/101/preview.jpg',
        duration: 14,
        user: { name: 'Ana Ruiz', url: 'https://www.pexels.com/@ana' },
        video_files: [
          { link: 'https://v/101-uhd.mp4', file_type: 'video/mp4', width: 2160, height: 3840 },
          { link: 'https://v/101-hd.mp4', file_type: 'video/mp4', width: 720, height: 1280 },
          { link: 'https://v/101-sd.mp4', file_type: 'video/mp4', width: 540, height: 960 },
          { link: 'https://v/101-tiny.mp4', file_type: 'video/mp4', width: 360, height: 640 },
        ],
      },
      // Horizontal: no sirve de fondo vertical.
      {
        id: 102,
        width: 1920,
        height: 1080,
        image: 'https://p/102.jpg',
        video_files: [
          { link: 'https://v/102.mp4', file_type: 'video/mp4', width: 1280, height: 720 },
        ],
      },
    ],
  }

  it('busca vídeos verticales y ordena las versiones: 720 primero, nunca menos de 480', async () => {
    const { f, llamadas } = fetchFijo(200, videos)
    const r = await new Pexels({ apiKey: 'k', fetchImpl: f }).buscar({
      consulta: 'niños jugando en el parque',
      tipo: 'video',
    })
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({
      ref: 'pexels:video:101',
      tipo: 'video',
      duracionMs: 14_000,
      credito: {
        proveedor: 'pexels',
        autor: 'Ana Ruiz',
        pagina: 'https://www.pexels.com/video/101/',
      },
    })
    expect(r[0]!.archivos.map((a) => a.url)).toEqual([
      'https://v/101-hd.mp4',
      'https://v/101-uhd.mp4',
      'https://v/101-sd.mp4',
    ])
    const u = new URL(llamadas[0]!.url)
    expect(u.pathname).toBe('/videos/search')
    expect(u.searchParams.get('orientation')).toBe('portrait')
    expect((llamadas[0]!.init!.headers as Record<string, string>).authorization).toBe('k')
  })

  it('busca fotos y guarda el autor para el crédito', async () => {
    const { f } = fetchFijo(200, {
      photos: [
        {
          id: 7,
          width: 3000,
          height: 4500,
          url: 'https://www.pexels.com/photo/7/',
          photographer: 'Luis',
          photographer_url: 'https://www.pexels.com/@luis',
          alt: 'Niña con vestido de verano',
          src: { large2x: 'https://p/7-2x.jpg', medium: 'https://p/7-m.jpg' },
        },
      ],
    })
    const r = await new Pexels({ apiKey: 'k', fetchImpl: f }).buscar({
      consulta: 'x',
      tipo: 'foto',
    })
    expect(r[0]).toMatchObject({
      ref: 'pexels:foto:7',
      vistaPrevia: 'https://p/7-m.jpg',
      etiquetas: ['Niña con vestido de verano'],
      credito: { autor: 'Luis' },
    })
    expect(r[0]!.archivos[0]).toMatchObject({ url: 'https://p/7-2x.jpg', ancho: 1880, alto: 2820 })
  })

  it('sin clave no busca, y una clave mala pide revisarla', async () => {
    const { f, llamadas } = fetchFijo(200, {})
    expect(await new Pexels({ fetchImpl: f }).buscar({ consulta: 'x', tipo: 'video' })).toEqual([])
    expect(llamadas).toHaveLength(0)
    const mala = fetchFijo(401, { error: 'nope' })
    await expect(
      new Pexels({ apiKey: 'k', fetchImpl: mala.f }).buscar({ consulta: 'x', tipo: 'video' }),
    ).rejects.toMatchObject({
      class: 'needs_auth',
      message: expect.stringMatching(/PEXELS_API_KEY/),
    })
  })
})

describe('Pixabay', () => {
  it('busca vídeos, con el peso de cada versión', async () => {
    const { f, llamadas } = fetchFijo(200, {
      hits: [
        {
          id: 55,
          pageURL: 'https://pixabay.com/videos/id-55/',
          tags: 'niños, verano, playa',
          duration: 12,
          user: 'pepe',
          user_id: 9,
          videos: {
            large: { url: 'https://x/55-l.mp4', width: 1080, height: 1920, size: 9_000_000 },
            medium: {
              url: 'https://x/55-m.mp4',
              width: 720,
              height: 1280,
              size: 3_000_000,
              thumbnail: 'https://x/55-m.jpg',
            },
            small: { url: 'https://x/55-s.mp4', width: 540, height: 960, size: 1_500_000 },
          },
        },
      ],
    })
    const r = await new Pixabay({ apiKey: 'k', fetchImpl: f }).buscar({
      consulta: 'niños verano',
      tipo: 'video',
    })
    expect(r[0]).toMatchObject({
      ref: 'pixabay:video:55',
      vistaPrevia: 'https://x/55-m.jpg',
      etiquetas: ['niños', 'verano', 'playa'],
      credito: { autor: 'pepe', autorUrl: 'https://pixabay.com/users/pepe-9/' },
    })
    expect(r[0]!.archivos[0]).toMatchObject({ url: 'https://x/55-m.mp4', bytes: 3_000_000 })
    const u = new URL(llamadas[0]!.url)
    expect(u.searchParams.get('key')).toBe('k')
    expect(u.searchParams.get('safesearch')).toBe('true')
  })
})

describe('ordenar y descargar', () => {
  it('sin ninguna versión de al menos 480 no queda nada que bajar', () => {
    expect(
      ordenarArchivos([{ url: 'u', ancho: 360, alto: 640, bytes: null, mime: 'video/mp4' }]),
    ).toEqual([])
  })

  it('baja lo que cabe y se niega a lo que no cabe, sin bajarlo entero', async () => {
    const cuerpo = new Uint8Array(1000).fill(7)
    const f = (async () =>
      new Response(cuerpo, {
        status: 200,
        headers: { 'content-type': 'video/mp4' },
      })) as unknown as typeof fetch
    const ok = await descargarMaterial('https://x/a.mp4', { maxBytes: 5000, fetchImpl: f })
    expect(ok?.bytes.byteLength).toBe(1000)
    expect(ok?.mime).toBe('video/mp4')
    expect(await descargarMaterial('https://x/a.mp4', { maxBytes: 500, fetchImpl: f })).toBeNull()
  })
})
