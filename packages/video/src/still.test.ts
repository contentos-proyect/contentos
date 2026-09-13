import { describe, expect, it } from 'vitest'
import { ASPECTS, outsideSafeArea, parseEdl, type Aspect, type Edl, type Rect } from './edl'
import { captionedClipEdl, newsDigestEdl } from './templates'
import {
  MAXIMO_VINETAS,
  buildStillPlan,
  cardEdl,
  collageEdl,
  collageGrid,
  stillEdl,
  type Posicion,
} from './still'

const OPCIONES = { outputPath: 'salida.jpg', workDir: '/tmp/w', publicDir: '/pub' }

const TITULAR_LARGO =
  'Las vacas producen mas leche cuando suena musica clasica en el establo por la tarde'

/** Altura del titular. No todas las capas tienen rectángulo, así que se comprueba. */
const yTitular = (edl: Edl): number => {
  const capa = edl.layers.find((l) => l.id === 'titular')
  if (!capa || !('rect' in capa)) throw new Error('la tarjeta no tiene titular')
  return capa.rect.y
}

// ---------------------------------------------------------------------------
// Congelar
// ---------------------------------------------------------------------------

describe('stillEdl', () => {
  /**
   * La prueba que justifica el módulo entero.
   *
   * Una capa con entrada en fundido es TRANSPARENTE en el milisegundo cero. Si
   * congelar no apagara las animaciones, cualquier plantilla de vídeo daría una
   * tarjeta en negro — y el fallo no se parecería en nada a su causa.
   */
  it('apaga todas las animaciones', () => {
    const edl = newsDigestEdl({
      slug: 'digest',
      headline: 'Hallazgos de hoy',
      items: [{ title: 'Una noticia', source: 'Fuente' }],
    })
    expect(edl.layers.some((l) => l.animation.in !== 'none')).toBe(true)

    const fijo = stillEdl(edl, 0)
    expect(fijo.layers.length).toBeGreaterThan(0)
    for (const l of fijo.layers) {
      expect(l.animation.in).toBe('none')
      expect(l.animation.out).toBe('none')
      expect(l.animation.inMs).toBe(0)
      expect(l.animation.outMs).toBe(0)
    }
  })

  it('deja el documento en un fotograma', () => {
    const fijo = stillEdl(cardEdl({ slug: 'x', aspect: '1:1', headline: 'Hola' }))
    expect(fijo.fps).toBe(1)
    expect(fijo.durationMs).toBe(1000)
    expect(fijo.layers.every((l) => l.startMs === 0)).toBe(true)
  })

  it('descarta el audio: un fotograma no suena', () => {
    const edl = newsDigestEdl({
      slug: 'digest',
      headline: 'Con musica',
      items: [{ title: 'Una noticia' }],
      music: 'musica.mp3',
    })
    expect(edl.layers.some((l) => l.kind === 'audio')).toBe(true)
    expect(stillEdl(edl, 0).layers.some((l) => l.kind === 'audio')).toBe(false)
  })

  it('descarta lo que no se ve en ese instante', () => {
    const edl = newsDigestEdl({
      slug: 'digest',
      headline: 'Portada',
      items: [{ title: 'Primera' }, { title: 'Segunda' }],
      secondsPerItem: 3,
    })
    const enPortada = stillEdl(edl, 0).layers.map((l) => l.id)
    expect(enPortada).toContain('portada')
    expect(enPortada).not.toContain('titulo-1')

    const enPrimera = stillEdl(edl, 3000).layers.map((l) => l.id)
    expect(enPrimera).toContain('titulo-1')
    expect(enPrimera).not.toContain('portada')
  })

  it('quita el zoom de Ken Burns', () => {
    const edl = newsDigestEdl({
      slug: 'digest',
      headline: 'Portada',
      items: [{ title: 'Primera', image: 'foto.jpg' }],
      secondsPerItem: 3,
    })
    const imagen = stillEdl(edl, 3000).layers.find((l) => l.kind === 'image')
    expect(imagen?.kind === 'image' && imagen.kenBurns).toBe(0)
  })

  /** Miniatura de un vídeo: hay que avanzar el puntero dentro del archivo. */
  it('adelanta el vídeo al instante congelado', () => {
    const edl = captionedClipEdl({
      slug: 'clip',
      videoSrc: 'clip.mp4',
      durationMs: 10_000,
      cues: [
        { fromMs: 0, toMs: 3000, text: 'primera frase' },
        { fromMs: 3000, toMs: 6000, text: 'segunda frase' },
      ],
    })
    const video = stillEdl(edl, 4000).layers.find((l) => l.kind === 'video')
    expect(video?.kind === 'video' && video.trimStartMs).toBe(4000)
  })

  /**
   * El karaoke se rellena con el tiempo: parado en un instante no resalta nada.
   * Se queda el subtítulo entero, que es lo que se querría leer en una portada.
   */
  it('deja solo el subtítulo de ese instante, y sin karaoke', () => {
    const edl = captionedClipEdl({
      slug: 'clip',
      videoSrc: 'clip.mp4',
      durationMs: 10_000,
      cues: [
        { fromMs: 0, toMs: 3000, text: 'primera frase' },
        { fromMs: 3000, toMs: 6000, text: 'segunda frase' },
      ],
      highlight: true,
    })
    const subs = stillEdl(edl, 4000).layers.find((l) => l.kind === 'captions')
    expect(subs?.kind).toBe('captions')
    if (subs?.kind !== 'captions') return
    expect(subs.cues).toHaveLength(1)
    expect(subs.cues[0]?.text).toBe('segunda frase')
    expect(subs.cues[0]).toMatchObject({ fromMs: 0, toMs: 1000 })
    expect(subs.highlight).toBe(false)
  })

  it('sin subtítulo en ese instante, no deja la capa vacía', () => {
    const edl = captionedClipEdl({
      slug: 'clip',
      videoSrc: 'clip.mp4',
      durationMs: 10_000,
      cues: [{ fromMs: 0, toMs: 3000, text: 'primera frase' }],
    })
    expect(stillEdl(edl, 8000).layers.some((l) => l.kind === 'captions')).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

describe('buildStillPlan', () => {
  it('escribe un fotograma y no un vídeo', () => {
    const plan = buildStillPlan(cardEdl({ slug: 'c', aspect: '1:1', headline: 'Hola' }), '1:1', {
      ...OPCIONES,
      quality: 2,
    })
    expect(plan.args.slice(-7)).toEqual([
      '-frames:v',
      '1',
      '-update',
      '1',
      '-q:v',
      '2',
      'salida.jpg',
    ])
    expect(plan.args).not.toContain('libx264')
    expect(plan.args).not.toContain('-c:a')
    expect(plan.args).not.toContain('+faststart')
  })

  it('acota la calidad al rango que entiende FFmpeg', () => {
    const edl = cardEdl({ slug: 'c', aspect: '1:1', headline: 'Hola' })
    const alta = buildStillPlan(edl, '1:1', { ...OPCIONES, quality: 0 })
    const baja = buildStillPlan(edl, '1:1', { ...OPCIONES, quality: 99 })
    expect(alta.args[alta.args.indexOf('-q:v') + 1]).toBe('1')
    expect(baja.args[baja.args.indexOf('-q:v') + 1]).toBe('31')
  })

  /** Abrir la música para no usarla sería decodificar un archivo para nada. */
  it('no abre las pistas de audio', () => {
    const edl = newsDigestEdl({
      slug: 'digest',
      headline: 'Con musica',
      items: [{ title: 'Una noticia' }],
      music: 'musica.mp3',
    })
    const plan = buildStillPlan(edl, '9:16', OPCIONES)
    expect(plan.args.filter((a) => a === '-i')).toHaveLength(1)
    expect(plan.inputPaths).toEqual([])
    expect(plan.args.join(' ')).not.toContain('musica.mp3')
  })

  /** La decisión de `plan.ts`: todo el texto por ASS, nunca por `drawtext`. */
  it('el texto va por ASS', () => {
    const plan = buildStillPlan(
      cardEdl({ slug: 'c', aspect: '9:16', headline: 'Titular de prueba' }),
      '9:16',
      OPCIONES,
    )
    expect(plan.args.join(' ')).not.toContain('drawtext')
    expect(plan.sidecars.map((s) => s.name)).toEqual(['texto.ass'])
    expect(plan.sidecars[0]?.content).toContain('Titular de prueba')
    expect(plan.args.join(' ')).toContain('subtitles=texto.ass')
  })

  it('congela por dentro: quien pide una imagen no piensa en fundidos', () => {
    const conFundidos = newsDigestEdl({
      slug: 'digest',
      headline: 'Hallazgos de hoy',
      items: [{ title: 'Una noticia' }],
    })
    const plan = buildStillPlan(conFundidos, '9:16', OPCIONES)
    expect(plan.args.join(' ')).not.toContain('fade=')
    expect(plan.sidecars[0]?.content).not.toContain('\\fad(')
  })

  it('el instante elegido decide qué se pinta', () => {
    const edl = newsDigestEdl({
      slug: 'digest',
      headline: 'Portada',
      items: [{ title: 'Primera noticia' }],
      secondsPerItem: 3,
    })
    const portada = buildStillPlan(edl, '9:16', OPCIONES)
    const primera = buildStillPlan(edl, '9:16', { ...OPCIONES, atMs: 3000 })
    // La portada del resumen va en mayúsculas por plantilla; congelarla no cambia eso.
    expect(portada.sidecars[0]?.content).toContain('PORTADA')
    expect(primera.sidecars[0]?.content).toContain('Primera noticia')
  })
})

// ---------------------------------------------------------------------------
// Tarjeta
// ---------------------------------------------------------------------------

describe('cardEdl', () => {
  const POSICIONES: Posicion[] = ['top', 'center', 'bottom']

  it.each(ASPECTS)('respeta la zona segura en %s', (aspect) => {
    for (const position of POSICIONES) {
      const edl = cardEdl({
        slug: 'tarjeta',
        aspect,
        headline: TITULAR_LARGO,
        subtitle: 'Un subtitulo que explica el titular con algo mas de detalle',
        footer: '@lacuenta · 13 de septiembre',
        position,
      })
      expect(outsideSafeArea(edl, aspect), `${aspect}/${position}`).toEqual([])
    }
  })

  it('sin imagen no hay velo que oscurezca el fondo', () => {
    const edl = cardEdl({ slug: 'c', aspect: '1:1', headline: 'Hola' })
    expect(edl.layers.map((l) => l.id)).not.toContain('velo')
    expect(edl.layers.some((l) => l.kind === 'image')).toBe(false)
  })

  it('con imagen pone velo para que el titular se lea', () => {
    const edl = cardEdl({ slug: 'c', aspect: '1:1', headline: 'Hola', image: 'foto.jpg' })
    const velo = edl.layers.find((l) => l.id === 'velo')
    expect(velo?.opacity).toBeCloseTo(0.38)
    const imagen = edl.layers.find((l) => l.kind === 'image')
    // El velo va por encima de la foto y por debajo del texto, o no serviría.
    expect(velo!.z).toBeGreaterThan(imagen!.z)
    expect(velo!.z).toBeLessThan(edl.layers.find((l) => l.id === 'titular')!.z)
  })

  it('se puede quitar el velo', () => {
    const edl = cardEdl({ slug: 'c', aspect: '1:1', headline: 'Hola', image: 'f.jpg', scrim: 0 })
    expect(edl.layers.map((l) => l.id)).not.toContain('velo')
  })

  it('subtítulo y pie son opcionales', () => {
    const solo = cardEdl({ slug: 'c', aspect: '1:1', headline: 'Hola' })
    expect(solo.layers.map((l) => l.id)).toEqual(['fondo', 'acento', 'titular'])

    const todo = cardEdl({ slug: 'c', aspect: '1:1', headline: 'Hola', subtitle: 'S', footer: 'F' })
    expect(todo.layers.map((l) => l.id)).toContain('subtitulo')
    expect(todo.layers.map((l) => l.id)).toContain('pie')
  })

  it('las tres posiciones dan tres alturas distintas', () => {
    const y = (position: Posicion) =>
      yTitular(cardEdl({ slug: 'c', aspect: '9:16', headline: 'Hola', position }))
    expect(y('top')).toBeLessThan(y('center'))
    expect(y('center')).toBeLessThan(y('bottom'))
  })

  /**
   * Un texto que no cabe se centra pase lo que pase: pegarlo arriba o abajo lo
   * sacaría por un solo lado, y centrado al menos se pierde lo mismo por los dos.
   */
  it('un titular imposible se centra en vez de desbordar por un lado', () => {
    const imposible = 'palabra '.repeat(120).trim()
    const arriba = cardEdl({ slug: 'c', aspect: '9:16', headline: imposible, position: 'top' })
    const abajo = cardEdl({ slug: 'c', aspect: '9:16', headline: imposible, position: 'bottom' })
    expect(yTitular(arriba)).toBeCloseTo(yTitular(abajo))
  })

  it('el tema del proyecto manda sobre el de la casa', () => {
    const edl = cardEdl({
      slug: 'c',
      aspect: '1:1',
      headline: 'Hola',
      theme: { primary: '#ff0000' },
    })
    expect(edl.theme.primary).toBe('#ff0000')
    expect(edl.layers.find((l) => l.id === 'acento')).toMatchObject({ color: '#ff0000' })
    // Lo que no se dice se hereda, no se pierde.
    expect(edl.theme.background).toBe('#0b0d10')
  })

  it('el titular no lleva contorno explícito: lo pone el generador de ASS', () => {
    const edl = cardEdl({ slug: 'c', aspect: '1:1', headline: 'Hola' })
    const titular = edl.layers.find((l) => l.id === 'titular')
    expect(titular?.kind === 'text' && titular.typography.stroke).toBe(0)
    const plan = buildStillPlan(edl, '1:1', OPCIONES)
    // Contorno = 5% del cuerpo: 0.065 * 1080 = 70 px → 4.
    expect(plan.sidecars[0]?.content).toContain('Style: L_titular')
    expect(plan.sidecars[0]?.content).toMatch(/Style: L_titular,[^\n]*,4,2,5,/)
  })
})

// ---------------------------------------------------------------------------
// Collage
// ---------------------------------------------------------------------------

const solapan = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

describe('collageGrid', () => {
  it.each(ASPECTS)('las viñetas no se solapan ni se salen en %s', (aspect: Aspect) => {
    for (let n = 1; n <= MAXIMO_VINETAS; n++) {
      const rejilla = collageGrid(n, aspect)
      expect(rejilla).toHaveLength(n)
      for (const r of rejilla) {
        expect(r.anchor).toBe('topLeft')
        expect(r.x).toBeGreaterThanOrEqual(0)
        expect(r.y).toBeGreaterThanOrEqual(0)
        expect(r.x + r.width).toBeLessThanOrEqual(1.0001)
        expect(r.y + r.height).toBeLessThanOrEqual(1.0001)
        expect(r.width).toBeGreaterThan(0.1)
        expect(r.height).toBeGreaterThan(0.1)
      }
      for (let i = 0; i < rejilla.length; i++) {
        for (let j = i + 1; j < rejilla.length; j++) {
          expect(solapan(rejilla[i]!, rejilla[j]!), `${aspect} n=${n} ${i}/${j}`).toBe(false)
        }
      }
    }
  })

  /** Lo que se ve tiene que ser un hueco, no dos huecos distintos. */
  it('la separación se ve igual en los dos ejes', () => {
    const [a, b] = collageGrid(4, '9:16', 0.02)
    const huecoX = b!.x - (a!.x + a!.width)
    const huecoY = collageGrid(4, '9:16', 0.02)[2]!.y - (a!.y + a!.height)
    const { width, height } = { width: 1080, height: 1920 }
    expect(huecoX * width).toBeCloseTo(huecoY * height, 5)
  })

  it('en vertical dos viñetas se apilan; en horizontal se ponen al lado', () => {
    const vertical = collageGrid(2, '9:16')
    expect(vertical[0]!.width).toBe(1)
    expect(vertical[1]!.y).toBeGreaterThan(0)

    const horizontal = collageGrid(2, '16:9')
    expect(horizontal[0]!.height).toBe(1)
    expect(horizontal[1]!.x).toBeGreaterThan(0)
  })

  /** Tres iguales en tira dejan cada una demasiado estrecha para ver nada. */
  it('con tres, una manda', () => {
    const [grande, pequena] = collageGrid(3, '9:16')
    expect(grande!.height).toBeGreaterThan(pequena!.height)
    expect(grande!.width).toBeGreaterThan(pequena!.width)
  })

  it('no admite más viñetas de las que caben', () => {
    expect(collageGrid(9, '1:1')).toHaveLength(MAXIMO_VINETAS)
    expect(collageGrid(0, '1:1')).toHaveLength(1)
  })
})

describe('collageEdl', () => {
  it('una capa por foto, y las que sobran se quedan fuera', () => {
    const edl = collageEdl({
      slug: 'collage',
      aspect: '1:1',
      images: ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg', 'e.jpg', 'f.jpg'],
    })
    const fotos = edl.layers.filter((l) => l.kind === 'image')
    expect(fotos).toHaveLength(MAXIMO_VINETAS)
    expect(fotos.map((f) => f.kind === 'image' && f.src)).toEqual([
      'a.jpg',
      'b.jpg',
      'c.jpg',
      'd.jpg',
    ])
  })

  it('sin titular no hay ni texto ni velo', () => {
    const edl = collageEdl({ slug: 'c', aspect: '1:1', images: ['a.jpg', 'b.jpg'] })
    expect(edl.layers.some((l) => l.kind === 'text')).toBe(false)
    expect(edl.layers.map((l) => l.id)).not.toContain('velo')
  })

  it('con titular, el texto respeta la zona segura', () => {
    for (const aspect of ASPECTS) {
      const edl = collageEdl({
        slug: 'c',
        aspect,
        images: ['a.jpg', 'b.jpg', 'c.jpg'],
        headline: TITULAR_LARGO,
        footer: '@lacuenta',
      })
      expect(outsideSafeArea(edl, aspect), aspect).toEqual([])
    }
  })

  it('el hueco entre viñetas deja ver el fondo, no se pinta', () => {
    const edl = collageEdl({
      slug: 'c',
      aspect: '1:1',
      images: ['a.jpg', 'b.jpg'],
      theme: { background: '#123456' },
    })
    const fondo = edl.layers.find((l) => l.id === 'fondo')
    expect(fondo?.kind === 'solid' && fondo.color).toBe('#123456')
    expect(edl.layers.filter((l) => l.kind === 'shape')).toHaveLength(0)
  })

  it('las fotos vacías no cuentan', () => {
    const edl = collageEdl({ slug: 'c', aspect: '1:1', images: ['a.jpg', '  ', ''] })
    expect(edl.layers.filter((l) => l.kind === 'image')).toHaveLength(1)
  })

  it('sale un plan de un fotograma con cuatro entradas', () => {
    const edl = collageEdl({
      slug: 'c',
      aspect: '4:5',
      images: ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg'],
      headline: 'Cuatro fotos',
    })
    const plan = buildStillPlan(edl, '4:5', OPCIONES)
    // Una entrada por foto más el lienzo de fondo.
    expect(plan.args.filter((a) => a === '-i')).toHaveLength(5)
    expect(plan.inputPaths).toHaveLength(4)
    expect(plan.width).toBe(1080)
    expect(plan.height).toBe(1350)
    expect(plan.args.slice(-7, -2)).toEqual(['-frames:v', '1', '-update', '1', '-q:v'])
  })
})

// ---------------------------------------------------------------------------
// El documento sigue siendo un EDL válido
// ---------------------------------------------------------------------------

describe('lo que sale sigue siendo un EDL', () => {
  it('una tarjeta vuelve a parsearse sin tocar nada', () => {
    const edl = cardEdl({
      slug: 'tarjeta-de-prueba',
      aspect: '9:16',
      headline: TITULAR_LARGO,
      subtitle: 'Subtitulo',
      footer: 'Pie',
      image: 'foto.jpg',
    })
    expect(() => parseEdl(edl)).not.toThrow()
    expect(new Set(edl.layers.map((l) => l.id)).size).toBe(edl.layers.length)
  })

  it('congelar dos veces no cambia nada', () => {
    const edl = cardEdl({ slug: 'c', aspect: '1:1', headline: 'Hola', image: 'f.jpg' })
    expect(stillEdl(stillEdl(edl))).toEqual(stillEdl(edl))
  })
})
