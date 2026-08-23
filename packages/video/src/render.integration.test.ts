import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { chooseRenderer } from './ports'
import { FfmpegRenderer } from './ffmpeg/renderer'
import { RemotionRenderer, defaultRemotionPaths } from './remotion/renderer'
import { newsDigestEdl, quoteCardEdl } from './templates'

/**
 * Pruebas de integración: renderizan vídeo DE VERDAD.
 *
 * Son lentas por naturaleza (FFmpeg codifica; Remotion arranca un navegador),
 * así que se saltan en CI. Pero se ejecutan en local, porque un motor de vídeo
 * que solo se prueba con dobles no está probado: los fallos de este dominio
 * están justo en el binario, en los escapes y en el navegador.
 */
const EN_CI = process.env['CI'] === 'true' || process.env['CI'] === '1'

let workDir: string
let publicDir: string

beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'contentos-video-'))
  publicDir = join(workDir, 'public')
})

afterAll(async () => {
  if (workDir) await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
})

const edlCorto = () =>
  quoteCardEdl({
    slug: 'prueba-integracion',
    quote: 'Las vacas producen más leche con música clásica',
    attribution: 'Universidad de Leicester',
    durationMs: 1200,
    formats: ['9:16'],
  })

describe.skipIf(EN_CI)('FFmpeg renderiza de verdad', () => {
  const renderer = () => new FfmpegRenderer({ publicDir, preset: 'ultrafast', crf: 30 })

  it('está disponible sin instalar nada a mano', async () => {
    const d = await renderer().isAvailable()
    expect(d.ok, d.reason).toBe(true)
    expect(d.version).toBeTruthy()
  })

  it('produce un MP4 reproducible a partir de un EDL', async () => {
    const out = join(workDir, 'ffmpeg.mp4')
    const r = await renderer().render({
      edl: edlCorto(),
      aspect: '9:16',
      outputPath: out,
      workDir,
      // Escala reducida: la prueba comprueba el circuito, no la calidad.
      scale: 0.25,
    })

    expect(r.renderer).toBe('ffmpeg')
    expect(r.bytes).toBeGreaterThan(1000)
    expect((await stat(out)).size).toBe(r.bytes)
    expect(r.costCents).toBe(0)
  }, 180_000)

  it('informa del progreso mientras codifica', async () => {
    const avances: number[] = []
    await renderer().render({
      edl: edlCorto(),
      aspect: '1:1',
      outputPath: join(workDir, 'progreso.mp4'),
      workDir,
      scale: 0.25,
      onProgress: (p) => avances.push(p.progress),
    })
    expect(avances.length).toBeGreaterThan(0)
    expect(avances[avances.length - 1]).toBe(1)
  }, 180_000)

  /** El mismo documento, dos formatos: la promesa central del EDL. */
  it('el mismo EDL sale en vertical y en horizontal', async () => {
    const edl = edlCorto()
    const vertical = await renderer().render({
      edl,
      aspect: '9:16',
      outputPath: join(workDir, 'v.mp4'),
      workDir,
      scale: 0.25,
    })
    const horizontal = await renderer().render({
      edl,
      aspect: '16:9',
      outputPath: join(workDir, 'h.mp4'),
      workDir,
      scale: 0.25,
    })
    expect(vertical.height).toBeGreaterThan(vertical.width)
    expect(horizontal.width).toBeGreaterThan(horizontal.height)
  }, 240_000)

  it('un EDL con subtítulos y varias capas también renderiza', async () => {
    const edl = newsDigestEdl({
      slug: 'digest-prueba',
      headline: 'Hallazgos de hoy',
      items: [
        { title: 'Primera noticia sobre ganado', source: 'Fuente A' },
        { title: 'Segunda noticia sobre piensos', source: 'Fuente B' },
      ],
      secondsPerItem: 2.5,
      formats: ['9:16'],
    })
    const r = await renderer().render({
      edl,
      aspect: '9:16',
      outputPath: join(workDir, 'digest.mp4'),
      workDir,
      scale: 0.25,
    })
    expect(r.bytes).toBeGreaterThan(1000)
    expect(r.durationMs).toBe(edl.durationMs)
  }, 240_000)
})

describe.skipIf(EN_CI)('Remotion renderiza de verdad', () => {
  it('está disponible y encuentra su punto de entrada', async () => {
    const paths = await defaultRemotionPaths()
    const d = await new RemotionRenderer(paths).isAvailable()
    expect(d.ok, d.reason).toBe(true)
  })

  /**
   * La primera ejecución descarga Chrome Headless Shell (~150 MB) y compila el
   * bundle. De ahí el tiempo máximo generoso: es un coste que se paga una vez.
   */
  it('produce un MP4 con tipografía animada', async () => {
    const paths = await defaultRemotionPaths()
    const out = join(workDir, 'remotion.mp4')
    const r = await new RemotionRenderer({ ...paths, concurrency: 2, crf: 30 }).render({
      edl: edlCorto(),
      aspect: '9:16',
      outputPath: out,
      workDir,
      scale: 0.25,
    })

    expect(r.renderer).toBe('remotion')
    expect(r.bytes).toBeGreaterThan(1000)
    expect(r.width).toBe(1080)
    expect(r.costCents).toBe(0)
  }, 900_000)
})

describe.skipIf(EN_CI)('selección entre motores reales', () => {
  it('con ambos disponibles, gana Remotion para texto animado', async () => {
    const paths = await defaultRemotionPaths()
    const elegido = await chooseRenderer(
      [new RemotionRenderer(paths), new FfmpegRenderer({ publicDir })],
      edlCorto(),
    )
    expect(elegido?.renderer.name).toBe('remotion')
    expect(elegido?.missing).toEqual([])
  }, 60_000)

  /**
   * El plan de contingencia frente al precipicio de licencia de Remotion.
   *
   * Tras pasar el texto a ASS, el motor auxiliar cubre también tipografía
   * animada y subtítulos resaltados: si mañana hubiera que prescindir de
   * Remotion, no se perdería nada de lo que estas plantillas usan.
   */
  it('sin Remotion, FFmpeg cubre solo estas plantillas', async () => {
    const elegido = await chooseRenderer([new FfmpegRenderer({ publicDir })], edlCorto())
    expect(elegido?.renderer.name).toBe('ffmpeg')
    expect(elegido?.missing).toEqual([])
  }, 60_000)
})
