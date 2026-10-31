import { planDePeso } from '../ports'
import { describe, expect, it } from 'vitest'
import { parseEdl } from '../edl'
import {
  buildAssFile,
  buildFfmpegPlan,
  escapeAssText,
  escapeFilterPath,
  escapeFilterValue,
  quoteFilterPath,
  rectToPixels,
  toAssColor,
  toFfmpegColor,
  wrapText,
} from './plan'

const plan = (layers: unknown[], durationMs = 5000) =>
  buildFfmpegPlan(parseEdl({ slug: 'p', durationMs, layers }), '9:16', {
    outputPath: '/out/v.mp4',
    workDir: '/work',
    publicDir: '/public',
  })

const filtros = (p: ReturnType<typeof plan>) => p.args[p.args.indexOf('-filter_complex') + 1] ?? ''

describe('escapes de FFmpeg', () => {
  it('escapa rutas de Windows', () => {
    expect(escapeFilterPath('C:\\Users\\Alberto\\subs.ass')).toBe('C\\:/Users/Alberto/subs.ass')
  })

  /**
   * Las comillas no son opcionales y costó descubrirlo: sin ellas, FFmpeg toma
   * el resto de la ruta como la siguiente opción del filtro y falla con un
   * error que no menciona la ruta por ningún lado.
   */
  it('quoteFilterPath entrecomilla además de escapar', () => {
    expect(quoteFilterPath('C:\\x\\y.ass')).toBe("'C\\:/x/y.ass'")
  })

  it('escapa comas, comillas y dos puntos en valores', () => {
    expect(escapeFilterValue("Hola: mundo, 'test'")).toBe("Hola\\: mundo\\, \\'test\\'")
  })

  it('escapa llaves y saltos de línea en texto ASS', () => {
    expect(escapeAssText('a{b}c\nd')).toBe('a\\{b\\}c\\Nd')
  })
})

describe('colores', () => {
  it('convierte hex de 6 dígitos', () => {
    expect(toFfmpegColor('#f0b429')).toBe('0xF0B429')
  })

  it('expande hex de 3 dígitos', () => {
    expect(toFfmpegColor('#fff')).toBe('0xFFFFFF')
  })

  it('deja pasar lo que FFmpeg ya entiende', () => {
    expect(toFfmpegColor('black')).toBe('black')
  })

  // ASS invierte el orden de los canales: BGR, no RGB. Confundirlo pinta los
  // subtítulos del color equivocado y cuesta un rato descubrir por qué.
  it('ASS usa BGR invertido', () => {
    expect(toAssColor('#f0b429')).toBe('&H0029B4F0')
    expect(toAssColor('#ffffff')).toBe('&H00FFFFFF')
  })
})

describe('coordenadas relativas', () => {
  it('centra correctamente', () => {
    expect(
      rectToPixels(
        { x: 0.5, y: 0.5, width: 0.5, height: 0.25, anchor: 'center', rotation: 0 },
        1000,
        2000,
      ),
    ).toEqual({ x: 250, y: 750, w: 500, h: 500 })
  })

  it('respeta el anclaje en esquina', () => {
    expect(
      rectToPixels(
        { x: 0.1, y: 0.2, width: 0.5, height: 0.25, anchor: 'topLeft', rotation: 0 },
        1000,
        2000,
      ),
    ).toEqual({ x: 100, y: 400, w: 500, h: 500 })
  })

  it('el mismo rectángulo se adapta a cada formato', () => {
    const rect = { x: 0.5, y: 0.5, width: 0.8, height: 0.2, anchor: 'center' as const, rotation: 0 }
    expect(rectToPixels(rect, 1080, 1920).w).toBe(864)
    expect(rectToPixels(rect, 1920, 1080).w).toBe(1536)
  })
})

describe('reparto en líneas', () => {
  it('parte por palabras sin cortarlas', () => {
    expect(wrapText('uno dos tres cuatro', 9)).toEqual(['uno dos', 'tres', 'cuatro'])
  })

  it('una palabra más larga que el ancho ocupa su línea', () => {
    expect(wrapText('supercalifragilistico ok', 10)).toEqual(['supercalifragilistico', 'ok'])
  })

  it('texto corto se queda en una línea', () => {
    expect(wrapText('hola', 40)).toEqual(['hola'])
  })
})

describe('grafo de filtros', () => {
  it('siempre arranca de un lienzo de color con el tamaño del formato', () => {
    const p = plan([{ id: 'f', kind: 'solid', durationMs: 5000, color: '#112233' }])
    expect(p.args.join(' ')).toContain('color=c=0x112233:s=1080x1920:r=30')
    expect(p.width).toBe(1080)
    expect(p.height).toBe(1920)
  })

  /**
   * `drawtext` quedó descartado tras estrellarse contra la realidad:
   * `textfile=` está roto en la build 6.1.1 de ffmpeg-static, y escapar
   * `text=` a mano es un campo de minas. Todo el texto va por ASS.
   */
  it('no usa drawtext en absoluto', () => {
    const p = plan([{ id: 't', kind: 'text', durationMs: 3000, text: 'Hola' }])
    expect(filtros(p)).not.toContain('drawtext')
    expect(filtros(p)).toContain('subtitles=texto.ass')
  })

  it('el ASS se referencia por nombre relativo, sin ruta absoluta', () => {
    const p = plan([{ id: 't', kind: 'text', durationMs: 3000, text: 'Hola' }])
    // Sin letra de unidad no hay dos puntos que escapar dentro del filtro.
    expect(filtros(p)).toContain('subtitles=texto.ass')
    expect(filtros(p)).not.toContain('/work/')
    expect(filtros(p)).not.toContain('C\\:')
  })

  it('el texto conflictivo vive en el fichero, nunca en los argumentos', () => {
    const p = plan([
      { id: 't', kind: 'text', durationMs: 3000, text: 'Título: con «comillas», 100% real' },
    ])
    const ass = p.sidecars.find((s) => s.name === 'texto.ass')!
    // El texto se reparte en líneas, así que se comprueban fragmentos que
    // sobreviven al ajuste — no la cadena entera.
    expect(ass.content).toContain('«comillas»')
    expect(ass.content).toContain('100%')
    expect(ass.content).toContain('Título')
    // Y nada de eso aparece en la línea de comandos.
    expect(p.args.join(' ')).not.toContain('«comillas»')
    expect(p.args.join(' ')).not.toContain('100%')
  })

  it('acota las capas visuales a su ventana temporal', () => {
    const p = plan([{ id: 'i', kind: 'image', startMs: 1000, durationMs: 2000, src: 'a.jpg' }])
    expect(filtros(p)).toContain("enable='between(t,1.000,3.000)'")
  })

  it('las imágenes se superponen con fundido', () => {
    const p = plan([{ id: 'i', kind: 'image', durationMs: 2000, src: 'foto.jpg' }])
    expect(filtros(p)).toContain('overlay=')
    expect(filtros(p)).toContain('fade=t=in')
    expect(p.inputPaths).toContain('/public/foto.jpg')
  })

  it('Ken Burns se traduce a zoompan', () => {
    const p = plan([{ id: 'i', kind: 'image', durationMs: 2000, src: 'foto.jpg', kenBurns: 0.1 }])
    expect(filtros(p)).toContain('zoompan=')
  })

  it('las URLs remotas pasan tal cual, sin prefijar la carpeta pública', () => {
    const p = plan([
      { id: 'i', kind: 'image', durationMs: 1000, src: 'https://ejemplo.es/foto.jpg' },
    ])
    expect(p.inputPaths).toContain('https://ejemplo.es/foto.jpg')
  })

  it('respeta el orden z al componer', () => {
    const p = plan([
      { id: 'arriba', kind: 'image', durationMs: 1000, src: 'b.jpg', z: 50 },
      { id: 'abajo', kind: 'image', durationMs: 1000, src: 'a.jpg', z: 10 },
    ])
    expect(p.inputPaths.indexOf('/public/a.jpg')).toBeLessThan(
      p.inputPaths.indexOf('/public/b.jpg'),
    )
  })

  /** El texto va SIEMPRE por encima: un rótulo tapado por el B-roll no sirve. */
  it('el texto se aplica al final, por encima de las capas visuales', () => {
    const p = plan([
      { id: 't', kind: 'text', durationMs: 1000, text: 'x', z: 1 },
      { id: 'i', kind: 'image', durationMs: 1000, src: 'a.jpg', z: 900 },
    ])
    const f = filtros(p)
    expect(f.indexOf('overlay=')).toBeLessThan(f.indexOf('subtitles='))
  })
})

describe('audio', () => {
  it('una sola pista se mapea directamente', () => {
    const p = plan([{ id: 'a', kind: 'audio', durationMs: 5000, src: 'm.mp3', volume: 0.4 }])
    expect(p.args.join(' ')).toContain('volume=0.400')
    expect(p.args.join(' ')).toContain('-c:a aac')
    expect(filtros(p)).not.toContain('amix')
  })

  /**
   * `normalize=0` es imprescindible: por defecto amix divide el volumen entre
   * el número de pistas y todo el mundo se pregunta por qué suena bajísimo.
   */
  it('varias pistas se mezclan sin bajar el volumen', () => {
    const p = plan([
      { id: 'a1', kind: 'audio', durationMs: 5000, src: 'voz.mp3' },
      { id: 'a2', kind: 'audio', durationMs: 5000, src: 'musica.mp3', volume: 0.2 },
    ])
    expect(filtros(p)).toContain('amix=inputs=2:normalize=0')
  })

  it('el retardo coloca cada pista en su momento', () => {
    const p = plan([{ id: 'a', kind: 'audio', startMs: 1500, durationMs: 2000, src: 'x.mp3' }])
    expect(filtros(p)).toContain('adelay=1500|1500')
  })

  it('sin audio no se añade mapeo de audio', () => {
    const p = plan([{ id: 't', kind: 'text', durationMs: 1000, text: 'x' }])
    expect(p.args.join(' ')).not.toContain('-c:a')
  })
})

describe('fichero ASS', () => {
  const capas = (layers: unknown[]) => parseEdl({ slug: 'p', durationMs: 6000, layers }).layers

  it('devuelve null si no hay nada que escribir', () => {
    expect(
      buildAssFile(capas([{ id: 'f', kind: 'solid', durationMs: 1000 }]), 1080, 1920, 'Inter'),
    ).toBeNull()
  })

  it('genera cabecera válida con la resolución real', () => {
    const ass = buildAssFile(
      capas([{ id: 't', kind: 'text', durationMs: 1000, text: 'hola' }]),
      1080,
      1920,
      'Inter, sans-serif',
    )!
    expect(ass).toContain('[Script Info]')
    expect(ass).toContain('PlayResX: 1080')
    expect(ass).toContain('PlayResY: 1920')
    expect(ass).toContain('[V4+ Styles]')
    expect(ass).toContain('[Events]')
  })

  it('usa solo la primera familia tipográfica: ASS no entiende listas CSS', () => {
    const ass = buildAssFile(
      capas([{ id: 't', kind: 'text', durationMs: 1000, text: 'x' }]),
      1080,
      1920,
      'Inter, system-ui, sans-serif',
    )!
    expect(ass).toContain('Style: L_t,Inter,')
  })

  it('un estilo por capa: cada rótulo conserva su tipografía', () => {
    const ass = buildAssFile(
      capas([
        { id: 'a', kind: 'text', durationMs: 1000, text: 'x', typography: { size: 0.08 } },
        { id: 'b', kind: 'text', durationMs: 1000, text: 'y', typography: { size: 0.02 } },
      ]),
      1080,
      1920,
      'Inter',
    )!
    expect(ass).toContain('Style: L_a,')
    expect(ass).toContain('Style: L_b,')
    // 0,08 × 1920 = 153,6 → 154 ; 0,02 × 1920 = 38,4 → 38
    expect(ass).toContain(',154,')
    expect(ass).toContain(',38,')
  })

  it('posiciona con \\pos y centra con \\an5', () => {
    const ass = buildAssFile(
      capas([
        {
          id: 't',
          kind: 'text',
          durationMs: 1000,
          text: 'x',
          rect: { x: 0.5, y: 0.25, width: 0.8, height: 0.1 },
          animation: { in: 'none', out: 'none', inMs: 0, outMs: 0 },
        },
      ]),
      1000,
      2000,
      'Inter',
    )!
    expect(ass).toContain('{\\an5\\pos(500,500)}')
  })

  it('las animaciones de deslizamiento se traducen a \\move', () => {
    const ass = buildAssFile(
      capas([
        {
          id: 't',
          kind: 'text',
          durationMs: 1000,
          text: 'x',
          animation: { in: 'slideUp', out: 'fade', inMs: 400, outMs: 200 },
        },
      ]),
      1000,
      2000,
      'Inter',
    )!
    expect(ass).toContain('\\move(')
    expect(ass).toContain('\\fad(400,200)')
  })

  it('una línea de diálogo por tramo de subtítulo, con tiempos ASS', () => {
    const ass = buildAssFile(
      capas([
        {
          id: 's',
          kind: 'captions',
          durationMs: 6000,
          cues: [
            { fromMs: 0, toMs: 1500, text: 'Primera' },
            { fromMs: 1500, toMs: 3000, text: 'Segunda' },
          ],
        },
      ]),
      1080,
      1920,
      'Inter',
    )!
    const dialogos = ass.split('\n').filter((l) => l.startsWith('Dialogue:'))
    expect(dialogos).toHaveLength(2)
    expect(dialogos[0]).toContain('0:00:00.00,0:00:01.50')
    expect(dialogos[1]).toContain('Segunda')
  })

  /**
   * Karaoke ASS: libass resalta palabra a palabra por su cuenta. Es lo que
   * permite que el motor auxiliar cubra también los subtítulos resaltados.
   */
  it('el resaltado se traduce a etiquetas de karaoke', () => {
    const ass = buildAssFile(
      capas([
        {
          id: 's',
          kind: 'captions',
          durationMs: 2000,
          highlight: true,
          cues: [{ fromMs: 0, toMs: 900, text: 'tres palabras aquí' }],
        },
      ]),
      1080,
      1920,
      'Inter',
    )!
    expect(ass).toMatch(/\{\\k\d+\}tres \{\\k\d+\}palabras \{\\k\d+\}aquí/)
  })

  it('sin resaltado no hay karaoke', () => {
    const ass = buildAssFile(
      capas([
        {
          id: 's',
          kind: 'captions',
          durationMs: 2000,
          highlight: false,
          cues: [{ fromMs: 0, toMs: 900, text: 'sin karaoke' }],
        },
      ]),
      1080,
      1920,
      'Inter',
    )!
    expect(ass).not.toContain('\\k')
  })

  it('desplaza los tramos por el inicio de la capa', () => {
    const ass = buildAssFile(
      capas([
        {
          id: 's',
          kind: 'captions',
          startMs: 2000,
          durationMs: 3000,
          cues: [{ fromMs: 0, toMs: 1000, text: 'x' }],
        },
      ]),
      1080,
      1920,
      'Inter',
    )!
    expect(ass).toContain('0:00:02.00,0:00:03.00')
  })
})

describe('salida', () => {
  it('produce H.264 compatible con reproductores y plataformas', () => {
    const p = plan([{ id: 'f', kind: 'solid', durationMs: 1000 }])
    const s = p.args.join(' ')
    expect(s).toContain('-c:v libx264')
    expect(s).toContain('-pix_fmt yuv420p')
    expect(s).toContain('-movflags +faststart')
    expect(p.args[p.args.length - 1]).toBe('/out/v.mp4')
  })

  it('el techo de caudal mantiene el CRF y frena solo lo complejo', () => {
    const edl = parseEdl({ slug: 'p', durationMs: 1000, layers: [] })
    const opciones = { outputPath: '/o.mp4', workDir: '/w', publicDir: '/p', maxVideoKbps: 900 }
    const s = buildFfmpegPlan(edl, '9:16', opciones).args.join(' ')
    expect(s).toContain('-crf 23')
    expect(s).toContain('-maxrate 900k -bufsize 1800k')
  })

  it('un techo de peso se reparte según la duración, y baja a 720p si el caudal no da', () => {
    const corto = planDePeso(7_700_000, 30_000)
    expect(corto).toMatchObject({ audioKbps: 128, escala: 1 })
    expect(corto.videoKbps).toBeGreaterThan(1500)

    const minuto = planDePeso(7_700_000, 60_000)
    expect(minuto.escala).toBeCloseTo(2 / 3)
    expect(minuto.videoKbps).toBeGreaterThan(700)

    const largo = planDePeso(7_700_000, 900_000)
    expect(largo.audioKbps).toBe(64)
    expect(largo.videoKbps).toBe(150)
  })

  it('la escala reducida mantiene dimensiones pares', () => {
    const p = buildFfmpegPlan(parseEdl({ slug: 'p', durationMs: 1000, layers: [] }), '9:16', {
      outputPath: '/o.mp4',
      workDir: '/w',
      publicDir: '/p',
      scale: 0.333,
    })
    expect(p.width % 2).toBe(0)
    expect(p.height % 2).toBe(0)
  })
})
