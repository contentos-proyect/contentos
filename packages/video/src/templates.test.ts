import { describe, expect, it } from 'vitest'
import { ASPECTS, outsideSafeArea, type Aspect } from './edl'
import {
  alinearNarracion,
  captionedClipEdl,
  newsDigestEdl,
  partible,
  quoteCardEdl,
  safeCenterY,
  scriptEdl,
} from './templates'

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

describe('voz en off', () => {
  const PARTES = ['Hola a todos.', 'Primera idea.', 'Adiós.']
  // Como las devuelve el transcriptor: sin puntuación y con una pausa larga
  // antes de la segunda parte, que un reparto por caracteres no vería.
  const PALABRAS = [
    { text: 'Hola', fromMs: 0, toMs: 300 },
    { text: 'a', fromMs: 300, toMs: 400 },
    { text: 'todos', fromMs: 400, toMs: 900 },
    { text: 'Primera', fromMs: 2000, toMs: 2500 },
    { text: 'idea', fromMs: 2500, toMs: 3000 },
    { text: 'Adiós', fromMs: 3500, toMs: 4000 },
  ]

  it('cada parte empieza cuando la voz empieza a decirla', () => {
    const { tramos, cues } = alinearNarracion(PARTES, 4000, PALABRAS)
    expect(tramos).toEqual([
      { fromMs: 0, toMs: 2000 },
      { fromMs: 2000, toMs: 3500 },
      { fromMs: 3500, toMs: 4000 },
    ])
    expect(cues[1]).toEqual([{ fromMs: 2000, toMs: 3500, text: 'Primera idea.' }])
  })

  it('sin tiempos por palabra reparte por caracteres, sin huecos ni solapes', () => {
    const partes = [
      'Un gancho corto.',
      'Una escena con bastantes más palabras que contar aquí.',
      'Fin.',
    ]
    const { tramos, cues } = alinearNarracion(partes, 10_000)
    expect(tramos[0]!.fromMs).toBe(0)
    expect(tramos.at(-1)!.toMs).toBe(10_000)
    for (let i = 1; i < tramos.length; i++) expect(tramos[i]!.fromMs).toBe(tramos[i - 1]!.toMs)
    // La escena larga se lleva más tiempo que el gancho corto.
    expect(tramos[1]!.toMs - tramos[1]!.fromMs).toBeGreaterThan(tramos[0]!.toMs)

    const todas = cues.flat()
    for (let i = 1; i < todas.length; i++)
      expect(todas[i]!.fromMs).toBeGreaterThanOrEqual(todas[i - 1]!.toMs)
    // Ninguna palabra se pierde por el camino.
    expect(todas.map((c) => c.text).join(' ')).toBe(partes.join(' '))
  })

  it('los subtítulos van en grupos cortos, cortados en la puntuación', () => {
    const { cues } = alinearNarracion(['Uno dos tres cuatro cinco seis, siete ocho.'], 8000)
    expect(cues[0]!.map((c) => c.text)).toEqual([
      'Uno dos tres cuatro',
      'cinco seis,',
      'siete ocho.',
    ])
  })

  const GUION_VOZ = {
    slug: 'con-voz',
    hook: 'Hola a todos',
    scenes: [{ text: 'Primera idea', source: 'Ejemplo Ganadero' }],
    cta: 'Adiós',
    formats: ['9:16', '1:1'] as Aspect[],
  }
  const narracion = (() => {
    const { tramos, cues } = alinearNarracion(PARTES, 4000, PALABRAS)
    return { src: 'objeto:audio/voz.mp3', durationMs: 4000, tramos, cues: cues[1]! }
  })()

  it('con voz, el vídeo dura lo que la voz y cada escena sigue su tramo', () => {
    const edl = scriptEdl({ ...GUION_VOZ, narracion })
    expect(edl.durationMs).toBe(4700)
    expect(edl.layers.find((l) => l.id === 'gancho')?.durationMs).toBe(2000)
    expect(edl.layers.find((l) => l.id === 'fuente-1')?.startMs).toBe(2000 + 250)
    expect(edl.layers.find((l) => l.id === 'cierre')?.startMs).toBe(3500)
    expect(edl.layers.find((l) => l.id === 'cierre')?.durationMs).toBe(1200)
  })

  it('con voz, el texto lo llevan los subtítulos y no sale repetido en grande', () => {
    const edl = scriptEdl({ ...GUION_VOZ, narracion })
    expect(edl.layers.some((l) => l.id === 'texto-1')).toBe(false)
    const voz = edl.layers.find((l) => l.id === 'voz')
    expect(voz?.kind).toBe('audio')
    const subs = edl.layers.find((l) => l.id === 'subtitulos')
    expect(subs?.kind === 'captions' && subs.highlight).toBe(true)
    expect(subs?.kind === 'captions' ? subs.cues : []).toEqual([
      { fromMs: 2000, toMs: 3500, text: 'Primera idea.' },
    ])
    // La procedencia no se pierde aunque no haya capa de texto por escena.
    expect(edl.provenance['escena-1']).toBe('Ejemplo Ganadero')
    for (const aspect of edl.formats) expect(outsideSafeArea(edl, aspect), aspect).toEqual([])
  })

  it('una voz que no cuadra con el guion se ignora antes que desincronizar', () => {
    const cojo = { ...narracion, tramos: narracion.tramos.slice(0, 2) }
    const edl = scriptEdl({ ...GUION_VOZ, narracion: cojo })
    expect(edl.layers.some((l) => l.id === 'voz')).toBe(false)
    expect(edl.layers.some((l) => l.id === 'texto-1')).toBe(true)
  })

  it('con voz, la música baja para no taparla', () => {
    const con = scriptEdl({ ...GUION_VOZ, narracion, music: 'musica.mp3' })
    const sin = scriptEdl({ ...GUION_VOZ, music: 'musica.mp3' })
    const vol = (e: typeof con) => {
      const m = e.layers.find((l) => l.id === 'musica')
      return m?.kind === 'audio' ? m.volume : null
    }
    expect(vol(con)).toBe(0.1)
    expect(vol(sin)).toBe(0.25)
  })

  it('las fotos de la marca van de fondo en la portada y en cada escena', () => {
    const edl = scriptEdl({
      slug: 'fotos',
      hook: 'h',
      scenes: [{ text: 'uno' }, { text: 'dos' }, { text: 'tres', image: 'propia.jpg' }],
      fondos: ['a.jpg', 'b.jpg'],
    })
    const src = (id: string) => {
      const l = edl.layers.find((x) => x.id === id)
      return l?.kind === 'image' ? l.src : null
    }
    expect(src('img-0')).toBe('a.jpg')
    expect(src('img-1')).toBe('b.jpg')
    expect(src('img-2')).toBe('a.jpg')
    // La imagen que el guion pidió manda sobre las de la Biblioteca.
    expect(src('img-3')).toBe('propia.jpg')
  })

  it('cada escena puede llevar su clip: sin sonido, repetido si dura menos, con velo encima', () => {
    const edl = scriptEdl({
      slug: 'clips',
      hook: 'Una portada corta',
      scenes: [{ text: 'una escena que se lee en bastante más de tres segundos, con calma' }],
      planos: [undefined, { src: 'objetos/clip.mp4', tipo: 'video', durationMs: 2000 }],
      fondos: ['a.jpg'],
    })
    const clips = edl.layers.filter((l) => l.kind === 'video')
    // La escena dura más que el clip: se encadena, sin huecos.
    expect(clips.length).toBeGreaterThan(1)
    expect(clips.every((c) => c.kind === 'video' && c.muted && c.src === 'objetos/clip.mp4')).toBe(
      true,
    )
    const escena = edl.layers.find((l) => l.id === 'texto-1')!
    const fin = Math.max(...clips.map((c) => c.startMs + c.durationMs))
    expect(fin).toBeGreaterThanOrEqual(escena.startMs + escena.durationMs)
    // La portada, sin plano propio, tira de los fondos de la Biblioteca.
    expect(edl.layers.find((l) => l.id === 'img-0')).toMatchObject({ kind: 'image', src: 'a.jpg' })
    // El velo va por encima de los fondos y por debajo de todo el texto.
    const velo = edl.layers.find((l) => l.id === 'velo')!
    expect(velo.z).toBeGreaterThan(5)
    expect(edl.layers.filter((l) => l.kind === 'text').every((t) => t.z > velo.z)).toBe(true)
  })

  it('sin ningún fondo no hay velo que oscurezca nada', () => {
    const edl = scriptEdl({ slug: 'liso', hook: 'h', scenes: [{ text: 'uno' }] })
    expect(edl.layers.some((l) => l.id === 'velo')).toBe(false)
  })
})

describe('textos que caben', () => {
  it('el guion no separable pasa a guion normal para que el renglón pueda cortarse', () => {
    expect(partible('primavera\u2011verano 2026\u00a0ya')).toBe('primavera-verano 2026 ya')
    const edl = scriptEdl({
      slug: 'guiones',
      hook: '¡Frescura esta primavera\u2011verano!',
      scenes: [{ text: 'Ropa ligera\u2011fresca', heading: 'Tela\u2011suave' }],
    })
    const textos = JSON.stringify(edl.layers)
    expect(textos).not.toContain('\u2011')
    expect(textos).toContain('primavera-verano')
  })

  it('un gancho largo sale más pequeño para no salirse de su hueco', () => {
    const tam = (hook: string) => {
      const g = scriptEdl({ slug: 't', hook, scenes: [{ text: 'uno' }] }).layers.find(
        (l) => l.id === 'gancho',
      )
      return g?.kind === 'text' ? g.typography.size : 0
    }
    const corto = tam('Gancho corto')
    const medio = tam('x'.repeat(80))
    const largo = tam('x'.repeat(120))
    expect(medio).toBeLessThan(corto)
    expect(largo).toBeLessThan(medio)
  })
})
