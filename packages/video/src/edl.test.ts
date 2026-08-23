import { describe, expect, it } from 'vitest'
import {
  ASPECT_SIZES,
  edlFingerprint,
  layersAt,
  msToFrames,
  outsideSafeArea,
  parseEdl,
  safeParseEdl,
  sliceEdl,
} from './edl'

const base = {
  slug: 'demo',
  durationMs: 10000,
  layers: [
    { id: 'fondo', kind: 'solid', durationMs: 10000, z: 0 },
    { id: 'titulo', kind: 'text', startMs: 1000, durationMs: 3000, text: 'Hola', z: 10 },
  ],
}

describe('validación del EDL', () => {
  it('acepta un documento mínimo y rellena por defecto', () => {
    const edl = parseEdl(base)
    expect(edl.fps).toBe(30)
    expect(edl.formats).toEqual(['9:16'])
    expect(edl.theme.background).toBe('#0b0d10')
    expect(edl.layers[0]?.z).toBe(0)
  })

  it('rechaza un slug con mayúsculas o espacios', () => {
    expect(() => parseEdl({ ...base, slug: 'Demo Con Espacios' })).toThrow(/slug/i)
  })

  it('rechaza capas con id duplicado', () => {
    expect(() =>
      parseEdl({
        ...base,
        layers: [
          { id: 'x', kind: 'solid', durationMs: 100 },
          { id: 'x', kind: 'solid', durationMs: 100 },
        ],
      }),
    ).toThrow(/duplicada/i)
  })

  // Una capa que empieza fuera del vídeo no se ve nunca: es un error del
  // generador, y callarlo produce vídeos incompletos sin explicación.
  it('rechaza una capa que empieza después del final', () => {
    expect(() =>
      parseEdl({
        ...base,
        durationMs: 5000,
        layers: [{ id: 'tarde', kind: 'solid', startMs: 6000, durationMs: 1000 }],
      }),
    ).toThrow(/fuera de la duración/i)
  })

  it('rechaza subtítulos con tiempos invertidos', () => {
    expect(() =>
      parseEdl({
        ...base,
        layers: [
          {
            id: 'subs',
            kind: 'captions',
            durationMs: 5000,
            cues: [{ fromMs: 3000, toMs: 1000, text: 'al revés' }],
          },
        ],
      }),
    ).toThrow(/invertidos/i)
  })

  it('safeParse devuelve el motivo en vez de lanzar', () => {
    const r = safeParseEdl({ slug: 'MAL', durationMs: 1000 })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/slug/i)
  })

  it('discrimina el tipo de capa y conserva sus campos propios', () => {
    const edl = parseEdl({
      ...base,
      layers: [{ id: 'v', kind: 'video', durationMs: 2000, src: 'clip.mp4', playbackRate: 1.5 }],
    })
    const capa = edl.layers[0]!
    expect(capa.kind).toBe('video')
    if (capa.kind === 'video') expect(capa.playbackRate).toBe(1.5)
  })
})

describe('formatos', () => {
  it('las dimensiones canónicas son pares (obligatorio para H.264)', () => {
    for (const size of Object.values(ASPECT_SIZES)) {
      expect(size.width % 2).toBe(0)
      expect(size.height % 2).toBe(0)
    }
  })

  it('el mismo EDL declara varios formatos sin duplicar capas', () => {
    const edl = parseEdl({ ...base, formats: ['9:16', '1:1', '16:9'] })
    expect(edl.formats).toHaveLength(3)
    expect(edl.layers).toHaveLength(2)
  })
})

describe('zona segura', () => {
  /**
   * El fallo real que esto evita: un titular centrado en vertical queda
   * debajo del botón de "seguir" de TikTok o Instagram y no se lee.
   */
  it('detecta texto que se sale de la zona segura en vertical', () => {
    const edl = parseEdl({
      ...base,
      layers: [
        {
          id: 'muy-abajo',
          kind: 'text',
          durationMs: 1000,
          text: 'tapado',
          rect: { x: 0.5, y: 0.95, width: 0.8, height: 0.1 },
        },
      ],
    })
    expect(outsideSafeArea(edl, '9:16')).toEqual(['muy-abajo'])
  })

  it('lo que se sale en vertical puede caber en horizontal', () => {
    const edl = parseEdl({
      ...base,
      layers: [
        {
          id: 'medio-bajo',
          kind: 'text',
          durationMs: 1000,
          text: 'x',
          rect: { x: 0.5, y: 0.88, width: 0.8, height: 0.08 },
        },
      ],
    })
    expect(outsideSafeArea(edl, '9:16')).toEqual(['medio-bajo'])
    expect(outsideSafeArea(edl, '16:9')).toEqual([])
  })

  it('no se queja de imágenes ni vídeos: el recorte solo importa en texto', () => {
    const edl = parseEdl({
      ...base,
      layers: [
        {
          id: 'img',
          kind: 'image',
          durationMs: 1000,
          src: 'a.jpg',
          rect: { x: 0.5, y: 0.99, width: 1, height: 1 },
        },
      ],
    })
    expect(outsideSafeArea(edl, '9:16')).toEqual([])
  })
})

describe('utilidades', () => {
  it('convierte milisegundos a fotogramas', () => {
    expect(msToFrames(1000, 30)).toBe(30)
    expect(msToFrames(1500, 30)).toBe(45)
    expect(msToFrames(33, 30)).toBe(1)
  })

  it('layersAt devuelve solo lo visible, ordenado para pintar', () => {
    const edl = parseEdl(base)
    expect(layersAt(edl, 500).map((l) => l.id)).toEqual(['fondo'])
    expect(layersAt(edl, 2000).map((l) => l.id)).toEqual(['fondo', 'titulo'])
    expect(layersAt(edl, 8000).map((l) => l.id)).toEqual(['fondo'])
  })

  /**
   * La huella NO incluye `formats` a propósito: cada formato se cachea por su
   * cuenta, así que añadir un cuarto no debe invalidar los tres ya hechos.
   */
  it('la huella cambia con el contenido pero no con la lista de formatos', () => {
    const a = parseEdl({ ...base, formats: ['9:16'] })
    const b = parseEdl({ ...base, formats: ['9:16', '1:1', '16:9'] })
    expect(edlFingerprint(a, '9:16')).toBe(edlFingerprint(b, '9:16'))

    const c = parseEdl({ ...base, layers: [{ id: 'otro', kind: 'solid', durationMs: 10000 }] })
    expect(edlFingerprint(a, '9:16')).not.toBe(edlFingerprint(c, '9:16'))
  })

  it('la huella distingue formatos entre sí', () => {
    const edl = parseEdl(base)
    expect(edlFingerprint(edl, '9:16')).not.toBe(edlFingerprint(edl, '16:9'))
  })

  it('sliceEdl recorta y reubica las capas al nuevo origen', () => {
    const edl = parseEdl(base)
    const trozo = sliceEdl(edl, 2000, 5000)
    expect(trozo.durationMs).toBe(3000)
    const titulo = trozo.layers.find((l) => l.id === 'titulo')!
    expect(titulo.startMs).toBe(0)
    expect(titulo.durationMs).toBe(2000)
  })

  it('sliceEdl descarta lo que queda fuera de la ventana', () => {
    const edl = parseEdl(base)
    expect(sliceEdl(edl, 6000, 8000).layers.map((l) => l.id)).toEqual(['fondo'])
  })

  /**
   * El error que la primera versión tenía escondido: una capa cortada por
   * delante conserva su punto de entrada en el archivo de origen, así que una
   * previsualización desde el segundo 30 reproducía el clip desde su principio.
   */
  it('sliceEdl avanza el puntero del material recortado por delante', () => {
    const edl = parseEdl({
      slug: 'v',
      durationMs: 20000,
      layers: [
        {
          id: 'clip',
          kind: 'video',
          startMs: 0,
          durationMs: 20000,
          src: 'a.mp4',
          trimStartMs: 500,
        },
        { id: 'voz', kind: 'audio', startMs: 0, durationMs: 20000, src: 'a.mp3' },
      ],
    })
    const trozo = sliceEdl(edl, 5000, 9000)

    const clip = trozo.layers.find((l) => l.id === 'clip')!
    expect(clip.kind).toBe('video')
    if (clip.kind === 'video') expect(clip.trimStartMs).toBe(5500)

    const voz = trozo.layers.find((l) => l.id === 'voz')!
    if (voz.kind === 'audio') expect(voz.trimStartMs).toBe(5000)

    expect(clip.durationMs).toBe(4000)
  })

  it('sliceEdl no toca el puntero de una capa que empieza dentro de la ventana', () => {
    const edl = parseEdl({
      slug: 'v',
      durationMs: 20000,
      layers: [
        {
          id: 'clip',
          kind: 'video',
          startMs: 6000,
          durationMs: 2000,
          src: 'a.mp4',
          trimStartMs: 300,
        },
      ],
    })
    const clip = sliceEdl(edl, 5000, 9000).layers[0]!
    if (clip.kind === 'video') expect(clip.trimStartMs).toBe(300)
    expect(clip.startMs).toBe(1000)
  })
})
