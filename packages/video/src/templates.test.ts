import { describe, expect, it } from 'vitest'
import { ASPECTS, outsideSafeArea, type Aspect } from './edl'
import { captionedClipEdl, newsDigestEdl, quoteCardEdl, safeCenterY, scriptEdl } from './templates'

describe('resumen de hallazgos', () => {
  const edl = newsDigestEdl({
    slug: 'vacas-hoy',
    headline: 'Vacas · lo que encontré hoy',
    items: [
      {
        title: 'Una vaca produce 1400 litros al año',
        source: 'Ejemplo Ganadero',
        url: 'https://a.es/1',
      },
      { title: 'Pastoreo rotacional en Galicia', source: 'Otra Fuente', url: 'https://b.es/2' },
    ],
    formats: ['9:16', '1:1'],
  })

  it('produce un EDL válido con portada y un tramo por hallazgo', () => {
    expect(edl.slug).toBe('vacas-hoy')
    expect(edl.layers.some((l) => l.id === 'portada')).toBe(true)
    expect(edl.layers.some((l) => l.id === 'titulo-1')).toBe(true)
    expect(edl.layers.some((l) => l.id === 'titulo-2')).toBe(true)
  })

  it('la duración cuadra con portada más tramos', () => {
    // 2500 de portada + 2 × 3500
    expect(edl.durationMs).toBe(2500 + 2 * 3500)
  })

  /** La atribución no es opcional: un hallazgo sin fuente no es investigación. */
  it('pinta la fuente de cada hallazgo', () => {
    const fuente = edl.layers.find((l) => l.id === 'fuente-1')
    expect(fuente?.kind).toBe('text')
    if (fuente?.kind === 'text') expect(fuente.text).toBe('Ejemplo Ganadero')
  })

  it('guarda la procedencia para poder auditar el vídeo después', () => {
    expect(edl.provenance['titulo-1']).toBe('https://a.es/1')
    expect(edl.provenance['titulo-2']).toBe('https://b.es/2')
  })

  it('todo el texto respeta la zona segura de TODOS los formatos pedidos', () => {
    for (const aspect of edl.formats) {
      expect(outsideSafeArea(edl, aspect), `formato ${aspect}`).toEqual([])
    }
  })

  it('nunca baja de 2,5 s por hallazgo: menos no da tiempo a leer', () => {
    const rapido = newsDigestEdl({
      slug: 'x',
      headline: 'h',
      items: [{ title: 'a' }],
      secondsPerItem: 0.5,
    })
    expect(rapido.durationMs).toBe(2500 + 2500)
  })

  it('corta a 8 hallazgos: un resumen de 30 no lo ve nadie', () => {
    const largo = newsDigestEdl({
      slug: 'x',
      headline: 'h',
      items: Array.from({ length: 30 }, (_, i) => ({ title: `noticia ${i}` })),
    })
    expect(largo.layers.filter((l) => l.id.startsWith('titulo-'))).toHaveLength(8)
  })

  it('añade la imagen de fondo solo cuando se aporta', () => {
    const con = newsDigestEdl({
      slug: 'x',
      headline: 'h',
      items: [{ title: 'a', image: 'foto.jpg' }],
    })
    expect(con.layers.some((l) => l.kind === 'image')).toBe(true)

    const sin = newsDigestEdl({ slug: 'x', headline: 'h', items: [{ title: 'a' }] })
    expect(sin.layers.some((l) => l.kind === 'image')).toBe(false)
  })

  it('la música entra con fundidos y a volumen de fondo', () => {
    const conMusica = newsDigestEdl({
      slug: 'x',
      headline: 'h',
      items: [{ title: 'a' }],
      music: 'fondo.mp3',
    })
    const audio = conMusica.layers.find((l) => l.kind === 'audio')
    expect(audio?.kind).toBe('audio')
    if (audio?.kind === 'audio') {
      expect(audio.volume).toBeLessThan(0.5)
      expect(audio.fadeOutMs).toBeGreaterThan(0)
    }
  })
})

describe('clip con subtítulos', () => {
  const edl = captionedClipEdl({
    slug: 'clip',
    videoSrc: 'toma.mp4',
    durationMs: 12000,
    title: 'Lo que nadie te cuenta',
    cues: [
      { fromMs: 0, toMs: 2000, text: 'Primera frase' },
      { fromMs: 2000, toMs: 4500, text: 'Segunda frase' },
    ],
  })

  it('monta vídeo, subtítulos y rótulo', () => {
    expect(edl.layers.map((l) => l.kind)).toEqual(
      expect.arrayContaining(['solid', 'video', 'captions', 'text']),
    )
  })

  it('los subtítulos van por encima de todo', () => {
    const subs = edl.layers.find((l) => l.kind === 'captions')!
    const video = edl.layers.find((l) => l.kind === 'video')!
    expect(subs.z).toBeGreaterThan(video.z)
  })

  /**
   * El detalle que decide si el vídeo funciona en móvil: los subtítulos deben
   * quedar por encima de la franja que ocupa la interfaz de la plataforma.
   */
  it('los subtítulos quedan dentro de la zona segura en vertical', () => {
    expect(outsideSafeArea(edl, '9:16')).toEqual([])
  })

  it('el rótulo desaparece pronto y no tapa el resto del vídeo', () => {
    const rotulo = edl.layers.find((l) => l.id === 'rotulo')!
    expect(rotulo.durationMs).toBeLessThanOrEqual(3000)
  })

  it('sin título no se crea capa de rótulo', () => {
    const sinTitulo = captionedClipEdl({
      slug: 'c',
      videoSrc: 'a.mp4',
      durationMs: 5000,
      cues: [{ fromMs: 0, toMs: 1000, text: 'x' }],
    })
    expect(sinTitulo.layers.some((l) => l.id === 'rotulo')).toBe(false)
  })
})

describe('tarjeta de cita', () => {
  it('monta cita y atribución dentro de la zona segura', () => {
    const edl = quoteCardEdl({
      slug: 'cita',
      quote: 'Las vacas producen más leche escuchando música clásica',
      attribution: 'Universidad de Leicester',
      formats: ['1:1', '9:16'],
    })
    for (const aspect of edl.formats) {
      expect(outsideSafeArea(edl, aspect), `formato ${aspect}`).toEqual([])
    }
    expect(edl.layers.some((l) => l.id === 'atribucion')).toBe(true)
  })

  it('sin atribución no inventa una', () => {
    const edl = quoteCardEdl({ slug: 'c', quote: 'algo' })
    expect(edl.layers.some((l) => l.id === 'atribucion')).toBe(false)
  })
})

describe('zona segura por formato', () => {
  it('el centro útil se desplaza hacia arriba en vertical', () => {
    // En 9:16 la interfaz come más abajo que arriba, así que el centro útil
    // queda por encima de la mitad geométrica.
    expect(safeCenterY('9:16')).toBeLessThan(0.5)
    expect(safeCenterY('16:9')).toBeCloseTo(0.5, 2)
  })

  it('hay zona segura definida para todos los formatos soportados', () => {
    for (const a of ASPECTS) {
      expect(safeCenterY(a as Aspect)).toBeGreaterThan(0)
      expect(safeCenterY(a as Aspect)).toBeLessThan(1)
    }
  })
})

describe('guion escrito', () => {
  const GUION = {
    slug: 'vacas-guion',
    hook: 'Esto es lo que nadie te cuenta del pastoreo',
    scenes: [
      {
        heading: 'El dato',
        text: 'Una vaca en pastoreo rotacional produce más leche.',
        source: 'Ejemplo Ganadero',
      },
      { heading: 'Por qué', text: 'La hierba joven tiene más proteína que la madura.' },
    ],
    cta: 'Sigue para más',
    formats: ['9:16', '1:1'] as Aspect[],
  }

  it('monta portada, una escena por sección y cierre', () => {
    const edl = scriptEdl(GUION)
    expect(edl.layers.some((l) => l.id === 'gancho')).toBe(true)
    expect(edl.layers.some((l) => l.id === 'texto-1')).toBe(true)
    expect(edl.layers.some((l) => l.id === 'texto-2')).toBe(true)
    expect(edl.layers.some((l) => l.id === 'cierre')).toBe(true)
  })

  it('todo el texto respeta la zona segura de TODOS los formatos pedidos', () => {
    const edl = scriptEdl(GUION)
    for (const aspect of edl.formats) {
      expect(outsideSafeArea(edl, aspect), `formato ${aspect}`).toEqual([])
    }
  })

  /**
   * El ritmo lo decidió quien escribió el guion. Recalcularlo sería ignorarlo,
   * y donde se nota es justo donde importa: una pausa larga puesta a propósito.
   */
  it('cuando el guion trae su propio ritmo, manda el guion', () => {
    const edl = scriptEdl({
      slug: 'ritmo',
      hook: 'h',
      scenes: [
        { text: 'primera', atS: 3 },
        { text: 'segunda', atS: 11 },
      ],
    })
    expect(edl.layers.find((l) => l.id === 'texto-1')?.startMs).toBe(3120)
    expect(edl.layers.find((l) => l.id === 'texto-2')?.startMs).toBe(11_120)
  })

  /** Un modelo devuelve las marcas desordenadas más veces de las que parece. */
  it('si las marcas vienen desordenadas se estima por tiempo de lectura', () => {
    const edl = scriptEdl({
      slug: 'desorden',
      hook: 'h',
      scenes: [
        { text: 'primera', atS: 11 },
        { text: 'segunda', atS: 3 },
      ],
    })
    // Nada empieza en el segundo 11: las marcas se descartaron enteras.
    expect(edl.layers.every((l) => l.startMs < 11_000)).toBe(true)
  })

  /** Un texto largo metido en una escena corta no es un vídeo corto: es ilegible. */
  it('ninguna escena baja de 2,5 s', () => {
    const edl = scriptEdl({ slug: 'corto', hook: 'h', scenes: [{ text: 'sí' }] })
    expect(edl.layers.find((l) => l.id === 'texto-1')?.durationMs).toBe(2500 - 120)
  })

  it('el rótulo y la fuente solo aparecen cuando el guion los trae', () => {
    const edl = scriptEdl(GUION)
    expect(edl.layers.some((l) => l.id === 'rotulo-1')).toBe(true)
    expect(edl.layers.some((l) => l.id === 'fuente-1')).toBe(true)
    expect(edl.layers.some((l) => l.id === 'fuente-2')).toBe(false)
  })

  it('guarda la procedencia de lo que viene respaldado', () => {
    expect(scriptEdl(GUION).provenance['texto-1']).toBe('Ejemplo Ganadero')
  })

  it('corta a 12 secciones: un guion de treinta escenas no lo ve nadie', () => {
    const largo = scriptEdl({
      slug: 'largo',
      hook: 'h',
      scenes: Array.from({ length: 30 }, (_, i) => ({ text: `sección ${i}` })),
    })
    expect(largo.layers.filter((l) => l.id.startsWith('texto-'))).toHaveLength(12)
  })

  it('sin cierre no hay capa de cierre ni tiempo reservado para ella', () => {
    const con = scriptEdl({ slug: 'a', hook: 'h', scenes: [{ text: 'uno' }], cta: 'Sígueme' })
    const sin = scriptEdl({ slug: 'a', hook: 'h', scenes: [{ text: 'uno' }] })
    expect(sin.layers.some((l) => l.id === 'cierre')).toBe(false)
    expect(con.durationMs - sin.durationMs).toBe(3000)
  })
})
