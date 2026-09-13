import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { resolveFfmpeg, runFfmpeg } from './ffmpeg'
import { formatoDe, medirImagen } from './medidas'
import { planLienzo, type Ajuste } from './lienzo'
import { MediaProbe } from './probe/probe'

/**
 * Encuadrar de verdad: aquí se ejecuta FFmpeg.
 *
 * Las cuentas ya están probadas aparte. Lo que falta comprobar es lo que solo
 * dice el binario: que el grafo de filtros que escribimos es un grafo que
 * FFmpeg acepta, que lo que sale mide EXACTAMENTE lo que se pidió, y que el
 * relleno de color llega al borde en vez de quedarse en negro.
 *
 * Se salta en CI porque codificar es lento, igual que las de vídeo. En local
 * se ejecuta, y tiene que ejecutarse: un motor de imagen probado solo con
 * dobles no está probado, porque los fallos de este dominio están en el
 * binario y en los redondeos, no en la lógica.
 */
const EN_CI = process.env['CI'] === 'true' || process.env['CI'] === '1'

const LIENZOS = {
  '9:16': { width: 1080, height: 1920 },
  '1:1': { width: 1080, height: 1080 },
  '16:9': { width: 1920, height: 1080 },
  '4:5': { width: 1080, height: 1350 },
} as const

let dir: string
let bin: string
const sonda = new MediaProbe()

/** Una imagen de prueba con detalle suficiente para que el recorte se note. */
async function fuente(nombre: string, width: number, height: number): Promise<string> {
  const ruta = join(dir, nombre)
  await runFfmpeg(bin, [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    `testsrc2=size=${width}x${height}:d=1`,
    '-frames:v',
    '1',
    '-update',
    '1',
    ruta,
  ])
  return ruta
}

/** El color de un píxel concreto, leído del archivo ya codificado. */
async function pixel(ruta: string, x: number, y: number): Promise<[number, number, number]> {
  const crudo = join(dir, `pixel-${Date.now()}-${x}-${y}.raw`)
  await runFfmpeg(bin, [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    ruta,
    // El `format` va ANTES del recorte: un fotograma de 1×1 en yuv420p no
    // existe —el croma va a mitad de resolución— y FFmpeg lo rechaza.
    '-vf',
    `format=rgb24,crop=1:1:${x}:${y}`,
    '-frames:v',
    '1',
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgb24',
    crudo,
  ])
  const b = await readFile(crudo)
  return [b[0] as number, b[1] as number, b[2] as number]
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'contentos-lienzo-'))
  const encontrado = await resolveFfmpeg()
  expect(encontrado, 'FFmpeg no está disponible: esta prueba lo necesita').toBeTruthy()
  bin = encontrado as string
}, 60_000)

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined)
})

describe.skipIf(EN_CI)('llevar una imagen al lienzo, de verdad', () => {
  const AJUSTES: Ajuste[] = ['recortar', 'difuminar', 'color']

  it.each(AJUSTES)(
    'con %s sale exactamente el lienzo pedido, en los cuatro formatos',
    async (a) => {
      const origen = await fuente(`origen-${a}.png`, 512, 512)
      for (const [nombre, lienzo] of Object.entries(LIENZOS)) {
        const salida = join(dir, `${a}-${nombre.replace(':', 'x')}.jpg`)
        const plan = planLienzo({ width: 512, height: 512 }, lienzo, a, { color: '#ff8800' })
        const bytes = await sonda.adaptarImagen(origen, salida, plan)
        expect(bytes, `${a} ${nombre}`).toBeGreaterThan(0)

        const contenido = await readFile(salida)
        expect(formatoDe(contenido), `${a} ${nombre}`).toBe('image/jpeg')
        expect(medirImagen(contenido), `${a} ${nombre}`).toEqual(lienzo)
      }
    },
    120_000,
  )

  /**
   * Que el color llegue al borde no es evidente: `pad` habría dejado negro el
   * trozo transparente del original, y en una imagen de prueba opaca eso no se
   * vería. Leer el píxel de la esquina es la única comprobación honesta.
   */
  it('el relleno de color llega a la esquina', async () => {
    const origen = await fuente('cuadrada.png', 400, 400)
    const salida = join(dir, 'relleno.jpg')
    const plan = planLienzo({ width: 400, height: 400 }, LIENZOS['9:16'], 'color', {
      color: '#ff8800',
    })
    await sonda.adaptarImagen(origen, salida, plan)

    const [r, g, b] = await pixel(salida, 4, 4)
    // JPEG y 4:2:0 mueven el color unas unidades; lo que se comprueba es que es
    // NARANJA y no negro, no que sea el naranja exacto.
    expect(r).toBeGreaterThan(200)
    expect(g).toBeGreaterThan(100)
    expect(g).toBeLessThan(190)
    expect(b).toBeLessThan(60)
  }, 60_000)

  it('un color que no se entiende acaba en negro, no en un filtro', async () => {
    const origen = await fuente('cuadrada2.png', 400, 400)
    const salida = join(dir, 'relleno-negro.jpg')
    const plan = planLienzo({ width: 400, height: 400 }, LIENZOS['9:16'], 'color', {
      color: 'red,crop=1:1',
    })
    await sonda.adaptarImagen(origen, salida, plan)

    expect(medirImagen(await readFile(salida))).toEqual(LIENZOS['9:16'])
    const [r, g, b] = await pixel(salida, 4, 4)
    expect(Math.max(r, g, b)).toBeLessThan(40)
  }, 60_000)

  /** Ampliar mucho se ve blando, pero tiene que FUNCIONAR y decir cuánto amplía. */
  it('amplía una imagen diminuta sin negarse', async () => {
    const origen = await fuente('diminuta.png', 64, 64)
    const salida = join(dir, 'ampliada.jpg')
    const plan = planLienzo({ width: 64, height: 64 }, LIENZOS['9:16'], 'difuminar')
    expect(plan.ampliacion).toBeCloseTo(1080 / 64, 3)

    await sonda.adaptarImagen(origen, salida, plan)
    expect(medirImagen(await readFile(salida))).toEqual(LIENZOS['9:16'])
  }, 60_000)

  /**
   * De un GIF animado sale UNA imagen. Sin `-frames:v 1` FFmpeg escribiría una
   * secuencia y el archivo acabaría siendo el último fotograma, o nada.
   */
  it('de un GIF animado se queda con el primer fotograma', async () => {
    const gif = join(dir, 'animado.gif')
    await runFfmpeg(bin, [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=200x200:r=4:d=1',
      '-frames:v',
      '4',
      gif,
    ])

    const salida = join(dir, 'de-gif.jpg')
    const plan = planLienzo({ width: 200, height: 200 }, LIENZOS['1:1'], 'recortar')
    await sonda.adaptarImagen(gif, salida, plan)

    const contenido = await readFile(salida)
    expect(formatoDe(contenido)).toBe('image/jpeg')
    expect(medirImagen(contenido)).toEqual(LIENZOS['1:1'])
  }, 60_000)

  /** Lo que se ejecuta es lo que dice el plan: si el plan miente, esto lo caza. */
  it('el recorte se lleva la parte que se pidió', async () => {
    // Mitad izquierda roja, mitad derecha verde. Con el foco a la izquierda el
    // resultado tiene que ser rojo entero; con el foco a la derecha, verde.
    const ancha = join(dir, 'mitades.png')
    await runFfmpeg(bin, [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=red:s=400x400',
      '-f',
      'lavfi',
      '-i',
      'color=c=lime:s=400x400',
      '-filter_complex',
      '[0:v][1:v]hstack=inputs=2[out]',
      '-map',
      '[out]',
      '-frames:v',
      '1',
      '-update',
      '1',
      ancha,
    ])

    const izq = join(dir, 'izquierda.jpg')
    await sonda.adaptarImagen(
      ancha,
      izq,
      planLienzo({ width: 800, height: 400 }, LIENZOS['1:1'], 'recortar', {
        foco: { x: 0, y: 0.5 },
      }),
    )
    const [r1, g1] = await pixel(izq, 20, 20)
    expect(r1).toBeGreaterThan(150)
    expect(g1).toBeLessThan(100)

    const der = join(dir, 'derecha.jpg')
    await sonda.adaptarImagen(
      ancha,
      der,
      planLienzo({ width: 800, height: 400 }, LIENZOS['1:1'], 'recortar', {
        foco: { x: 1, y: 0.5 },
      }),
    )
    const [r2, g2] = await pixel(der, 20, 20)
    expect(g2).toBeGreaterThan(150)
    expect(r2).toBeLessThan(100)
  }, 120_000)
})
