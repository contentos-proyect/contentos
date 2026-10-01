import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ProjectId } from '@contentos/core'
import { guardarObjeto, huellaDe } from '@contentos/db'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import { createRun, tick, type EngineDeps } from '@contentos/engine'
import { MediaProbe, type MediaStack, type PlanLienzo, type QuotaStore } from '@contentos/media'
import { IMAGE_FORMAT_WORKFLOW, createRegistry } from '../builtin'

/**
 * Adaptar una imagen al lienzo de cada sitio, visto desde el paso.
 *
 * Aquí FFmpeg es un doble a propósito. Que el grafo de filtros produzca
 * exactamente 1080×1920 y que el relleno llegue al borde ya está comprobado
 * contra el binario de verdad en `packages/media/src/lienzo.integration.test.ts`,
 * leyendo píxeles del archivo. Repetirlo aquí serían dos minutos de codificación
 * por cada vuelta de las pruebas para comprobar lo mismo dos veces.
 *
 * Lo que SÍ hace falta comprobar en este nivel es lo que el binario no sabe: que
 * la derivada queda apuntando a su original, que la segunda vez no se vuelve a
 * codificar, que un formato que el original ya tiene no genera una copia peor, y
 * que el gasto queda apuntado a cero.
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

/**
 * FFmpeg, pero de mentira.
 *
 * Escribe un JPEG con la cabecera del tamaño que dice el plan, que es justo el
 * contrato que el paso necesita del binario. Y guarda los planes: así se puede
 * comprobar que la segunda vuelta NO lo llamó, que es la afirmación que importa.
 */
class SondaFalsa extends MediaProbe {
  planes: PlanLienzo[] = []
  private n = 0

  constructor(private readonly disponible = true) {
    super()
  }

  override async isAvailable(): Promise<{ ok: boolean; reason?: string; version?: string }> {
    return this.disponible
      ? { ok: true, version: 'falsa' }
      : { ok: false, reason: 'FFmpeg no encontrado. Se instala con `npm i ffmpeg-static`.' }
  }

  override async adaptarImagen(
    _entrada: string,
    salida: string,
    plan: PlanLienzo,
  ): Promise<number> {
    this.planes.push(plan)
    const bytes = jpegFalso(plan.destino.width, plan.destino.height, ++this.n)
    await writeFile(salida, bytes)
    return bytes.length
  }
}

const cuotaMemoria = (): QuotaStore => ({
  usedToday: async () => ({ requests: 0 }),
  record: async () => undefined,
})

let h: TestHarness
let VACAS: ProjectId
let OTRO: ProjectId
let sonda: SondaFalsa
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
    registry: createRegistry({ media: { stack: stack(), workDir, quota: cuotaMemoria() } }),
    worker: 'test',
  }
}

async function adaptar(projectId: ProjectId, con: Record<string, unknown>): Promise<void> {
  await createRun(h.db, {
    projectId,
    spec: {
      ...IMAGE_FORMAT_WORKFLOW,
      steps: IMAGE_FORMAT_WORKFLOW.steps.map((s) => ({ ...s, with: con })),
    },
    trigger: { type: 'manual', detail: { origin: 'test' } },
    idempotencyKey: `test:lienzo:${++contador}`,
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

/** Una imagen ya guardada, como la que deja la generación o una subida. */
async function imagenFuente(
  p: ProjectId,
  width: number,
  height: number,
  opts: { filename?: string; kind?: string; sinMedidas?: boolean } = {},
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
        opts.sinMedidas ? null : width,
        opts.sinMedidas ? null : height,
      ],
    )
    return fila.id
  })
}

interface Derivada {
  id: string
  filename: string | null
  variant: string | null
  source_asset_id: string | null
  width: number | null
  height: number | null
  generator: string | null
  storage_key: string | null
  status: string
}

const derivadas = (p: ProjectId): Promise<Derivada[]> =>
  h.db.withProject(p, (sql) =>
    sql.query<Derivada>(
      `select id, filename, variant, source_asset_id, width, height, generator, storage_key, status
         from assets where source_asset_id is not null order by created_at`,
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
  OTRO = await h.createProject('ropa', 'Ropa infantil')
  workDir = await mkdtemp(join(tmpdir(), 'contentos-lienzo-paso-'))
}, 120_000)

afterAll(async () => {
  await h?.close()
  if (workDir) await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
})

beforeEach(async () => {
  sonda = new SondaFalsa()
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

describe('adaptar una imagen a otro lienzo', () => {
  it('deja una derivada que sabe de quién viene y en qué formato', async () => {
    const origen = await imagenFuente(VACAS, 640, 480)
    await adaptar(VACAS, { assetId: origen })

    expect((await pasoDe(VACAS))?.status).toBe('succeeded')

    const d = await derivadas(VACAS)
    expect(d).toHaveLength(1)
    expect(d[0]).toMatchObject({
      source_asset_id: origen,
      // 640×480 a vertical pierde el 58%: recortar sería mutilar, así que el
      // ajuste automático difumina los lados.
      variant: '9:16:difuminar',
      width: 1080,
      height: 1920,
      generator: 'ffmpeg-lienzo',
      status: 'ready',
    })
    expect(d[0]?.filename).toBe('plato-9x16.jpg')
    // Los bytes van al almacén, no al disco: el disco de una función no
    // sobrevive a la invocación.
    expect(d[0]?.storage_key).toMatch(/^imagenes\/[0-9a-f]{64}\.jpg$/)
  })

  it('el original se queda como estaba', async () => {
    const origen = await imagenFuente(VACAS, 640, 480)
    await adaptar(VACAS, { assetId: origen })

    const o = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ width: number; variant: string | null; source_asset_id: string | null }>(
        `select width, variant, source_asset_id from assets where id = $1`,
        [origen],
      ),
    )
    expect(o).toEqual({ width: 640, variant: null, source_asset_id: null })
  })

  it('pide varios lienzos y salen varios, cada uno con su variante', async () => {
    const origen = await imagenFuente(VACAS, 640, 480)
    await adaptar(VACAS, { assetId: origen, formats: ['9:16', '1:1', '4:5', '16:9'] })

    const variantes = (await derivadas(VACAS)).map((x) => x.variant)
    expect(variantes).toHaveLength(4)
    // Sin orden: qué hace la base con los dos puntos depende del cotejo, y esto
    // no es una prueba sobre el cotejo.
    //
    // Un 4:3 pierde EXACTAMENTE el 25% tanto al cuadrado como al 16:9 —justo el
    // umbral, que se acepta— y el 40% al 4:5. Ese reparto es el que hay que ver
    // aquí: el ajuste no es una preferencia, sale de la cuenta.
    for (const v of ['9:16:difuminar', '1:1:recortar', '4:5:difuminar', '16:9:recortar']) {
      expect(variantes).toContain(v)
    }
    expect(sonda.planes).toHaveLength(4)
  })

  it('repetirlo no vuelve a codificar nada', async () => {
    const origen = await imagenFuente(VACAS, 640, 480)
    await adaptar(VACAS, { assetId: origen, formats: ['9:16', '1:1'] })
    expect(sonda.planes).toHaveLength(2)

    await adaptar(VACAS, { assetId: origen, formats: ['9:16', '1:1'] })
    // Ni una llamada más, ni una fila más.
    expect(sonda.planes).toHaveLength(2)
    expect(await derivadas(VACAS)).toHaveLength(2)
  })

  it('si el original ya tiene ese lienzo, no se hace una copia peor', async () => {
    const origen = await imagenFuente(VACAS, 1080, 1080)
    await adaptar(VACAS, { assetId: origen, formats: ['1:1'] })

    expect(sonda.planes).toHaveLength(0)
    expect(await derivadas(VACAS)).toHaveLength(0)
    expect((await pasoDe(VACAS))?.status).toBe('succeeded')
  })

  it('sin medidas en la ficha se leen de los bytes', async () => {
    const origen = await imagenFuente(VACAS, 800, 600, { sinMedidas: true })
    await adaptar(VACAS, { assetId: origen })

    expect(sonda.planes[0]?.origen).toEqual({ width: 800, height: 600 })
    expect(await derivadas(VACAS)).toHaveLength(1)
  })

  it('el activo puede venir en el payload del run y no en el paso', async () => {
    const origen = await imagenFuente(VACAS, 640, 480)
    await createRun(h.db, {
      projectId: VACAS,
      spec: IMAGE_FORMAT_WORKFLOW,
      input: { assetId: origen },
      trigger: { type: 'manual', detail: { origin: 'test' } },
      idempotencyKey: `test:lienzo:payload:${++contador}`,
    })
    for (let i = 0; i < 6; i++) {
      const r = await tick(deps(), {
        batch: 5,
        lanes: ['inline', 'heavy', 'local'],
        concurrencyPerProject: 4,
      })
      if (r.processed === 0 && r.runsCreated === 0) break
    }

    expect(await derivadas(VACAS)).toHaveLength(1)
  })
})

describe('cómo se elige el ajuste', () => {
  it('se puede forzar el recorte aunque se pierda media imagen', async () => {
    const origen = await imagenFuente(VACAS, 640, 480)
    await adaptar(VACAS, { assetId: origen, ajuste: 'recortar' })

    expect((await derivadas(VACAS))[0]?.variant).toBe('9:16:recortar')
    expect(sonda.planes[0]?.filtro).toContain('crop=1080:1920')
    expect(sonda.planes[0]?.recorte).toBeGreaterThan(0.5)
  })

  it('el relleno de color sale de la paleta de la marca', async () => {
    await h.db.withProject(VACAS, (sql) =>
      sql.query(
        `insert into project_config_revisions (project_id, revision, config, changed_by)
         values ($1, 1, $2, 'test')`,
        [VACAS, JSON.stringify({ brand: { colors: ['#0b3', '#fff'] } })],
      ),
    )
    const origen = await imagenFuente(VACAS, 640, 480)
    await adaptar(VACAS, { assetId: origen, ajuste: 'color' })

    expect(sonda.planes[0]?.filtro).toContain('color=c=0x00bb33')
  })

  /**
   * La paleta la escribe una persona en un formulario y acaba dentro de un
   * grafo de filtros donde una coma abre otro filtro. Si esto se rompe, se
   * rompe hacia el lado peligroso.
   */
  it('un color con una coma dentro no se convierte en otro filtro', async () => {
    await h.db.withProject(VACAS, (sql) =>
      sql.query(
        `insert into project_config_revisions (project_id, revision, config, changed_by)
         values ($1, 1, $2, 'test')`,
        [VACAS, JSON.stringify({ brand: { colors: ['red,crop=1:1'] } })],
      ),
    )
    const origen = await imagenFuente(VACAS, 640, 480)
    await adaptar(VACAS, { assetId: origen, ajuste: 'color' })

    const filtro = sonda.planes[0]?.filtro ?? ''
    expect(filtro).toContain('color=c=black')
    expect(filtro).not.toContain('red')
  })

  it('un ajuste o un formato que no existen se ignoran, no rompen', async () => {
    const origen = await imagenFuente(VACAS, 640, 480)
    await adaptar(VACAS, { assetId: origen, ajuste: 'psicodelico', formats: ['21:9', 'historia'] })

    // Ajuste desconocido → automático. Formatos desconocidos → el vertical.
    expect((await derivadas(VACAS))[0]?.variant).toBe('9:16:difuminar')
  })
})

describe('lo que queda apuntado', () => {
  it('el gasto es cero pero se apunta, y el evento cuenta lo hecho', async () => {
    const origen = await imagenFuente(VACAS, 640, 480)
    await adaptar(VACAS, { assetId: origen, formats: ['9:16', '1:1'] })

    const costes = await h.db.withProject(VACAS, (sql) =>
      sql.query<{ category: string; provider: string; units: string; cost_cents: string }>(
        `select category, provider, units, cost_cents from cost_ledger`,
      ),
    )
    expect(costes).toHaveLength(1)
    expect(costes[0]).toMatchObject({ category: 'render', provider: 'ffmpeg-lienzo' })
    expect(Number(costes[0]?.cost_cents)).toBe(0)
    expect(Number(costes[0]?.units)).toBe(2)

    const evento = await h.db.withProject(VACAS, (sql) =>
      sql.maybeOne<{ summary: string; data: { nuevas: number; formatos: string[] } }>(
        `select summary, data from events where kind = 'media.image_formatted'`,
      ),
    )
    expect(evento?.summary).toContain('640×480')
    expect(evento?.data.nuevas).toBe(2)
    expect(evento?.data.formatos).toEqual(['9:16', '1:1'])
  })

  it('cuando no hay nada nuevo que hacer no se apunta gasto', async () => {
    const origen = await imagenFuente(VACAS, 1080, 1920)
    await adaptar(VACAS, { assetId: origen, formats: ['9:16'] })

    const costes = await h.db.withProject(VACAS, (sql) => sql.query(`select 1 from cost_ledger`))
    expect(costes).toHaveLength(0)
  })

  it('los bytes de la derivada quedan en el almacén, listos para publicar', async () => {
    const origen = await imagenFuente(VACAS, 640, 480)
    await adaptar(VACAS, { assetId: origen })

    const clave = (await derivadas(VACAS))[0]?.storage_key
    const fila = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ mime_type: string; bytes: string }>(
        `select mime_type, bytes from objects where key = $1`,
        [clave],
      ),
    )
    expect(fila.mime_type).toBe('image/jpeg')
    expect(Number(fila.bytes)).toBeGreaterThan(0)
  })
})

describe('cuando no se puede', () => {
  it('sin FFmpeg lo dice y no inventa una imagen', async () => {
    sonda = new SondaFalsa(false)
    const origen = await imagenFuente(VACAS, 640, 480)
    await adaptar(VACAS, { assetId: origen })

    const paso = await pasoDe(VACAS)
    expect(paso?.status).toBe('failed')
    expect(paso?.error?.message).toContain('FFmpeg')
    expect(await derivadas(VACAS)).toHaveLength(0)
  })

  it('un vídeo no se adapta: ahí el formato lo decide el render', async () => {
    const origen = await imagenFuente(VACAS, 1920, 1080, { kind: 'video' })
    await adaptar(VACAS, { assetId: origen })

    const paso = await pasoDe(VACAS)
    expect(paso?.status).toBe('failed')
    expect(paso?.error?.message).toMatch(/no una imagen/i)
    expect(sonda.planes).toHaveLength(0)
  })

  it('sin activo que adaptar lo dice', async () => {
    await adaptar(VACAS, {})

    const paso = await pasoDe(VACAS)
    expect(paso?.status).toBe('failed')
    expect(paso?.error?.message).toMatch(/sin assetId/i)
  })

  it('la imagen de otro proyecto no existe para este', async () => {
    const ajeno = await imagenFuente(OTRO, 640, 480)
    await adaptar(VACAS, { assetId: ajeno })

    const paso = await pasoDe(VACAS)
    expect(paso?.status).toBe('failed')
    expect(paso?.error?.message).toContain('No existe el activo')
    expect(await derivadas(OTRO)).toHaveLength(0)
  })
})

describe('el archivo intermedio', () => {
  /**
   * El paso escribe en `workDir` y lee de ahí para guardar los bytes. Si esa
   * ruta cambiara sin querer, el activo apuntaría a un objeto vacío y nadie se
   * enteraría hasta ver la imagen publicada.
   */
  it('lo que se guarda es exactamente lo que escribió FFmpeg', async () => {
    const origen = await imagenFuente(VACAS, 640, 480)
    await adaptar(VACAS, { assetId: origen })

    const clave = (await derivadas(VACAS))[0]!.storage_key!
    const enAlmacen = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ body: Buffer }>(`select body from objects where key = $1`, [clave]),
    )
    const enDisco = await readFile(join(workDir, `${origen}-9x16.jpg`))
    expect(Buffer.from(enAlmacen.body).equals(enDisco)).toBe(true)
  })
})
