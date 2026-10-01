import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ProjectId } from '@contentos/core'
import { guardarObjeto, huellaDe } from '@contentos/db'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import { createRun, tick, type EngineDeps } from '@contentos/engine'
import { MediaProbe, type MediaStack, type PlanLienzo, type QuotaStore } from '@contentos/media'
import {
  ASPECT_SIZES,
  collageGrid,
  type Aspect,
  type Edl,
  type StillRequest,
  type StillResult,
} from '@contentos/video'
import { IMAGE_CARD_WORKFLOW, createRegistry } from '../builtin'
import type { MotorDeImagen } from './handlers'

/**
 * El titular encima de la foto, visto desde el paso.
 *
 * Que el fotograma salga con el texto pintado —y no en negro, que es el fallo
 * de verdad de este dominio— ya se comprueba contra el binario en
 * `packages/video/src/render.integration.test.ts`, midiendo la luminancia del
 * JPEG. Aquí FFmpeg es un doble a propósito: lo que hace falta comprobar en
 * este nivel es lo que el binario no sabe.
 *
 * Y lo que no sabe es casi todo lo que puede salir mal: que el rótulo quede
 * apuntando a su foto, que la variante lleve el formato dentro, que el fondo
 * pase por `planLienzo` en vez de recortarse por el centro, y que cada viñeta
 * del collage se encaje en SU hueco y no en el lienzo entero.
 */

const u16 = (n: number): number[] => [(n >> 8) & 0xff, n & 0xff]

const segmento = (marcador: number, carga: number[]): number[] => [
  0xff,
  marcador,
  ...u16(carga.length + 2),
  ...carga,
]

/** JPEG sintético con cabecera legible: `medirImagen` tiene que poder leerlo. */
function jpegFalso(width: number, height: number, variante = 0): Uint8Array {
  return Uint8Array.from([
    0xff,
    0xd8,
    ...segmento(0xdb, [variante & 0xff, 0x00, 0x00]),
    ...segmento(0xc0, [0x08, ...u16(height), ...u16(width), 0x01, 0x01, 0x11, 0x00]),
    0xff,
    0xd9,
  ])
}

class SondaFalsa extends MediaProbe {
  planes: PlanLienzo[] = []

  override async isAvailable(): Promise<{ ok: boolean; reason?: string; version?: string }> {
    return { ok: true, version: 'falsa' }
  }

  override async adaptarImagen(
    _entrada: string,
    salida: string,
    plan: PlanLienzo,
  ): Promise<number> {
    this.planes.push(plan)
    const bytes = jpegFalso(plan.destino.width, plan.destino.height, this.planes.length)
    await writeFile(salida, bytes)
    return bytes.length
  }
}

/** Todo el texto de un EDL, en orden de capa. */
const textoDe = (edl: Edl): string[] =>
  edl.layers.flatMap((l) => (l.kind === 'text' ? [l.text] : []))

/**
 * El motor de imagen, pero de mentira.
 *
 * Guarda el EDL que le llega —que es el contrato entero entre el paso y el
 * motor— y escribe un JPEG cuyos bytes dependen SOLO de lo que se le pidió.
 * Eso último no es un detalle: la idempotencia del paso se apoya en que los
 * mismos ingredientes den los mismos bytes, y un doble que devolviera algo
 * distinto cada vez comprobaría lo contrario de lo que pasa en producción.
 */
class MotorFalso implements MotorDeImagen {
  peticiones: { edl: Edl; aspect: Aspect }[] = []

  async renderStill(req: StillRequest): Promise<StillResult> {
    this.peticiones.push({ edl: req.edl, aspect: req.aspect })
    const { width, height } = ASPECT_SIZES[req.aspect]
    const firma = (textoDe(req.edl).join('|').length + req.edl.layers.length + width) % 251
    const bytes = jpegFalso(width, height, firma)
    await writeFile(req.outputPath, bytes)
    return {
      outputPath: req.outputPath,
      bytes: bytes.length,
      width,
      height,
      elapsedMs: 1,
      renderer: 'falso',
      engineVersion: 'test',
      costCents: 0,
    }
  }
}

const cuotaMemoria = (): QuotaStore => ({
  usedToday: async () => ({ requests: 0 }),
  record: async () => undefined,
})

let h: TestHarness
let VACAS: ProjectId
let sonda: SondaFalsa
let motor: MotorFalso
let workDir: string
let contador = 0

function stack(): MediaStack {
  return {
    probe: sonda,
    transcription: [],
    multimodal: [],
    imageGen: [],
    ocr: [],
    bancos: [],
    speech: [],
    allowPaid: false,
  }
}

function deps(): EngineDeps {
  return {
    db: h.db,
    registry: createRegistry({
      media: { stack: stack(), workDir, quota: cuotaMemoria(), still: motor },
    }),
    worker: 'test',
  }
}

async function rotular(projectId: ProjectId, con: Record<string, unknown>): Promise<void> {
  await createRun(h.db, {
    projectId,
    spec: {
      ...IMAGE_CARD_WORKFLOW,
      steps: IMAGE_CARD_WORKFLOW.steps.map((s) => ({ ...s, with: con })),
    },
    trigger: { type: 'manual', detail: { origin: 'test' } },
    idempotencyKey: `test:rotulo:${++contador}`,
  })
  for (let i = 0; i < 6; i++) {
    const r = await tick(deps(), {
      batch: 5,
      lanes: ['inline', 'heavy', 'local'],
      concurrencyPerProject: 4,
    })
    if (r.processed === 0 && r.runsCreated === 0) break
  }
}

async function imagenFuente(
  p: ProjectId,
  width: number,
  height: number,
  opts: { filename?: string; kind?: string } = {},
): Promise<string> {
  const bytes = jpegFalso(width, height, width % 251)
  return await h.db.withProject(p, async (sql) => {
    const objeto = await guardarObjeto(sql, p, {
      body: bytes,
      mimeType: 'image/jpeg',
      carpeta: 'imagenes',
      origin: 'generated',
    })
    const fila = await sql.one<{ id: string }>(
      `insert into assets
         (project_id, kind, origin, storage_key, filename, bytes, checksum, width, height, status)
       values ($1,$2,'generated',$3,$4,$5,$6,$7,$8,'ready')
       returning id`,
      [
        p,
        opts.kind ?? 'image',
        objeto.key,
        opts.filename ?? 'plato.jpg',
        objeto.bytes,
        Buffer.from(huellaDe(bytes), 'hex'),
        width,
        height,
      ],
    )
    return fila.id
  })
}

interface Rotulo {
  id: string
  filename: string | null
  variant: string | null
  source_asset_id: string | null
  prompt: string | null
  generator: string | null
  width: number | null
  height: number | null
  storage_key: string | null
  status: string
}

const rotulos = (p: ProjectId): Promise<Rotulo[]> =>
  h.db.withProject(p, (sql) =>
    sql.query<Rotulo>(
      `select id, filename, variant, source_asset_id, prompt, generator,
              width, height, storage_key, status
         from assets where generator = 'ffmpeg-rotulo' order by created_at`,
    ),
  )

const pasoDe = (p: ProjectId) =>
  h.db.withProject(p, (sql) =>
    sql.maybeOne<{ status: string; error: { message: string } | null }>(
      `select status, error from run_steps where step_key = 'image'`,
    ),
  )

beforeAll(async () => {
  h = await createTestDb()
  VACAS = await h.createProject('vacas', 'Vacas')
  workDir = await mkdtemp(join(tmpdir(), 'contentos-rotulo-'))
}, 120_000)

afterAll(async () => {
  await h?.close()
  if (workDir) await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
})

beforeEach(async () => {
  sonda = new SondaFalsa()
  motor = new MotorFalso()
  for (const t of [
    'jobs',
    'runs',
    'cost_ledger',
    'assets',
    'objects',
    'project_config_revisions',
    'events',
  ]) {
    await h.db.withSystem((sql) => sql.query(`delete from ${t}`))
  }
})

describe('un titular encima de la foto', () => {
  it('deja un activo que sabe de qué foto viene y para qué lienzo es', async () => {
    const fondo = await imagenFuente(VACAS, 1024, 1024)
    await rotular(VACAS, {
      assetId: fondo,
      titulo: 'Las vacas dan mas leche con musica clasica',
      pie: '@lacuenta',
    })

    expect((await pasoDe(VACAS))?.status).toBe('succeeded')

    const r = await rotulos(VACAS)
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({
      source_asset_id: fondo,
      // El formato va DENTRO de la variante: el mismo fondo puede dar cuatro
      // rótulos y con un `rotulo` a secas chocarían entre ellos.
      variant: 'rotulo:9:16',
      generator: 'ffmpeg-rotulo',
      prompt: 'Las vacas dan mas leche con musica clasica',
      width: 1080,
      height: 1920,
      status: 'ready',
    })
    expect(r[0]?.storage_key).toBeTruthy()
    expect(r[0]?.filename).toBe('las-vacas-dan-mas-leche-con-musica-clasica-9x16.jpg')
  })

  it('el texto llega al EDL, que es por donde pasa a ASS', async () => {
    const fondo = await imagenFuente(VACAS, 1024, 1024)
    await rotular(VACAS, {
      assetId: fondo,
      titulo: 'Titular',
      subtitulo: 'Segunda linea',
      pie: 'Fuente',
    })

    expect(motor.peticiones).toHaveLength(1)
    const edl = motor.peticiones[0]?.edl as Edl
    expect(textoDe(edl)).toEqual(['Titular', 'Segunda linea', 'Fuente'])
    // Un solo fotograma, y quieto: si alguna capa conservara su fundido, en el
    // milisegundo cero sería transparente y el rótulo saldría en negro.
    expect(edl.fps).toBe(1)
    expect(edl.layers.every((l) => l.animation.in === 'none')).toBe(true)
  })

  it('el fondo pasa por el encuadre en vez de recortarse por el centro', async () => {
    const fondo = await imagenFuente(VACAS, 640, 480)
    await rotular(VACAS, { assetId: fondo, titulo: 'Apaisada en vertical' })

    // 640×480 a 9:16 pierde el 58% al recortar, así que el ajuste automático
    // difumina los lados. Que el paso lo consulte es la prueba: la capa de
    // imagen del EDL dibuja con `cover`, y sin este encaje previo se comería
    // media foto sin avisar.
    expect(sonda.planes).toHaveLength(1)
    expect(sonda.planes[0]).toMatchObject({
      ajuste: 'difuminar',
      destino: { width: 1080, height: 1920 },
    })
  })

  it('una tarjeta de solo texto no necesita ninguna foto', async () => {
    await rotular(VACAS, { titulo: 'Sin foto', formats: ['1:1'] })

    expect((await pasoDe(VACAS))?.status).toBe('succeeded')
    expect(sonda.planes).toHaveLength(0)

    const r = await rotulos(VACAS)
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ source_asset_id: null, variant: 'rotulo:1:1', width: 1080 })
  })

  it('sin titulo no hay rótulo que valga', async () => {
    const fondo = await imagenFuente(VACAS, 1024, 1024)
    await rotular(VACAS, { assetId: fondo })

    const paso = await pasoDe(VACAS)
    expect(paso?.status).toBe('failed')
    expect(paso?.error?.message).toMatch(/titulo/i)
    expect(await rotulos(VACAS)).toHaveLength(0)
  })

  it('un vídeo no se rotula: el texto de un vídeo va en el render', async () => {
    const video = await imagenFuente(VACAS, 1920, 1080, { kind: 'video', filename: 'clip.mp4' })
    await rotular(VACAS, { assetId: video, titulo: 'Nada' })

    const paso = await pasoDe(VACAS)
    expect(paso?.status).toBe('failed')
    expect(paso?.error?.message).toMatch(/no una imagen/i)
  })

  it('cada formato pedido sale por su lado y el gasto queda a cero', async () => {
    const fondo = await imagenFuente(VACAS, 1024, 1024)
    await rotular(VACAS, { assetId: fondo, titulo: 'Dos lienzos', formats: ['9:16', '1:1'] })

    const r = await rotulos(VACAS)
    expect(r.map((x) => x.variant)).toEqual(['rotulo:9:16', 'rotulo:1:1'])
    expect(r.map((x) => x.height)).toEqual([1920, 1080])

    const libro = await h.db.withProject(VACAS, (sql) =>
      sql.query<{ provider: string; units: string; cost_cents: string; free: boolean }>(
        `select provider, units::text, cost_cents::text, free from cost_ledger`,
      ),
    )
    expect(libro).toHaveLength(1)
    expect(libro[0]?.provider).toBe('ffmpeg-rotulo')
    expect(libro[0]?.free).toBe(true)
    // Las columnas son numéricas y vuelven con su escala (`2.0000`), así que se
    // comparan como números: comparar la cadena sería comprobar el tipo de la
    // columna, no lo que costó.
    expect(Number(libro[0]?.units)).toBe(2)
    expect(Number(libro[0]?.cost_cents)).toBe(0)
  })

  /**
   * Idempotencia sin pre-chequeo.
   *
   * El paso no pregunta si ya existe un rótulo de este fondo: preguntarlo por
   * `(origen, variante)` devolvería el de ayer cuando lo que cambió es el
   * titular. Lo que da la idempotencia es el hash del contenido, y por eso hay
   * que comprobarlo desde fuera: mismos ingredientes, un solo activo.
   */
  it('repetir el mismo rótulo no duplica nada', async () => {
    const fondo = await imagenFuente(VACAS, 1024, 1024)
    const con = { assetId: fondo, titulo: 'El mismo titular' }
    await rotular(VACAS, con)
    await rotular(VACAS, con)

    expect(await rotulos(VACAS)).toHaveLength(1)
  })
})

describe('varias fotos en un lienzo', () => {
  it('cada viñeta se encaja en SU hueco, no en el lienzo entero', async () => {
    const a = await imagenFuente(VACAS, 1024, 1024, { filename: 'a.jpg' })
    const b = await imagenFuente(VACAS, 800, 600, { filename: 'b.jpg' })
    await rotular(VACAS, { imageIds: [a, b], titulo: 'Dos fotos' })

    expect((await pasoDe(VACAS))?.status).toBe('succeeded')

    // La caja de cada encaje es la de la rejilla del collage, en píxeles. Es
    // la afirmación central del collage: encajar las dos al lienzo entero y
    // luego meterlas en media pantalla sería recortar dos veces.
    const esperadas = collageGrid(2, '9:16').map((r) => ({
      width: Math.round(r.width * 1080),
      height: Math.round(r.height * 1920),
    }))
    expect(sonda.planes.map((p) => p.destino)).toEqual(esperadas)
    expect(esperadas[0]?.height).toBeLessThan(1920)

    const edl = motor.peticiones[0]?.edl as Edl
    expect(edl.layers.filter((l) => l.kind === 'image')).toHaveLength(2)
    expect(textoDe(edl)).toEqual(['Dos fotos'])
  })

  it('se queda con las cuatro primeras y el rótulo apunta a la primera', async () => {
    const ids: string[] = []
    for (let i = 0; i < 6; i++) ids.push(await imagenFuente(VACAS, 900 + i, 700, {}))
    await rotular(VACAS, { imageIds: ids, titulo: 'Muchas' })

    expect((await pasoDe(VACAS))?.status).toBe('succeeded')
    const edl = motor.peticiones[0]?.edl as Edl
    expect(edl.layers.filter((l) => l.kind === 'image')).toHaveLength(4)
    expect((await rotulos(VACAS))[0]?.source_asset_id).toBe(ids[0])
  })
})
