import { tmpdir } from 'node:os'
import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest'
import { parseWorkflowSpec, type ProjectId, type WorkflowSpec } from '@contentos/core'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import { createRun, tick, type EngineDeps } from '@contentos/engine'
import {
  MediaProbe,
  type Availability,
  type GeneratedImage,
  type ImageGenProvider,
  type ImageGenRequest,
  type MediaStack,
  type ProviderResult,
  type QuotaStore,
} from '@contentos/media'
import { IMAGE_WORKFLOW, createRegistry } from '../builtin'

/**
 * El camino completo de «genera una imagen de esto».
 *
 * Esta prueba NO necesita FFmpeg ni claves, y eso es deliberado: el generador
 * es un doble, porque lo que hay que comprobar no es que Cloudflare dibuje —eso
 * lo comprueba Cloudflare— sino que los bytes acaben guardados UNA sola vez,
 * que el activo apunte a ellos, que el tamaño apuntado sea el medido y que sin
 * credenciales el sistema lo diga en vez de inventarse una imagen.
 */

/**
 * JPEG sintético con cabecera de verdad.
 *
 * Lleva a propósito un APP0, un DQT y un DHT antes del SOF0: el lector de
 * medidas tiene que saltárselos, y el DHT (0xC4) cae dentro del rango de los
 * marcadores de fotograma sin serlo —es el error clásico al leer un JPEG a
 * mano—. `variante` cambia el contenido del DQT, así que dos variantes son dos
 * imágenes distintas con el mismo tamaño: justo lo que hace falta para
 * distinguir «deduplicó» de «generó dos».
 */
const u16 = (n: number): number[] => [(n >> 8) & 0xff, n & 0xff]

/** Segmento JPEG. El campo de longitud se cuenta a sí mismo: de ahí el `+ 2`. */
const segmento = (marcador: number, carga: number[]): number[] => [
  0xff,
  marcador,
  ...u16(carga.length + 2),
  ...carga,
]

function jpegFalso(width: number, height: number, variante = 0): Uint8Array {
  return Uint8Array.from([
    0xff,
    0xd8, // SOI
    ...segmento(0xe0, [0x00, 0x00]), // APP0 vacío
    ...segmento(0xdb, [variante & 0xff, 0x00, 0x00]), // DQT: cambia con la variante
    ...segmento(0xc4, [0x00, 0x00]), // DHT: en el rango de SOF sin ser SOF
    ...segmento(0xc0, [0x08, ...u16(height), ...u16(width), 0x01, 0x01, 0x11, 0x00]), // SOF0
    0xff,
    0xd9, // EOI
  ])
}

class FakeImageGen implements ImageGenProvider {
  llamadas = 0
  prompts: string[] = []
  peticiones: ImageGenRequest[] = []

  constructor(
    readonly name = 'fake-flux',
    readonly free = true,
    readonly locality: 'cloud' | 'local' = 'cloud',
    readonly dailyLimit: number | null = null,
    private readonly disponible: Availability = { ok: true },
    /** `false` = cada llamada devuelve bytes distintos (variantes de verdad). */
    private readonly deterministico = true,
    readonly quotaKey?: string,
  ) {}

  async isAvailable(): Promise<Availability> {
    return this.disponible
  }

  async generate(req: ImageGenRequest): Promise<ProviderResult<GeneratedImage>> {
    this.llamadas++
    this.prompts.push(req.prompt)
    this.peticiones.push(req)
    const bytes = jpegFalso(640, 480, this.deterministico ? 0 : this.llamadas)
    return {
      value: { bytes, mimeType: 'image/jpeg', width: 640, height: 480 },
      usage: {
        provider: this.name,
        locality: this.locality,
        free: this.free,
        costCents: 0,
        units: 1,
        unitType: 'images',
        elapsedMs: 7,
      },
    }
  }
}

const cuotaMemoria = (inicial: Record<string, number> = {}): QuotaStore => {
  const datos = new Map<string, number>(Object.entries(inicial))
  return {
    usedToday: async (p) => ({ requests: datos.get(p) ?? 0 }),
    record: async (p, u) => {
      datos.set(p, (datos.get(p) ?? 0) + (u.requests ?? 0))
    },
  }
}

/** Solo la poda, para comprobar los huérfanos sin arrastrar el mantenimiento entero. */
const PODA: WorkflowSpec = parseWorkflowSpec({
  key: 'test.prune',
  version: 1,
  steps: [{ key: 'prune', uses: 'system.prune', priority: 8, timeoutS: 60 }],
})

let h: TestHarness
let VACAS: ProjectId
let OTRO: ProjectId
let gen: FakeImageGen
let quota: QuotaStore
let contador = 0

function stack(): MediaStack {
  return {
    probe: new MediaProbe(),
    transcription: [],
    multimodal: [],
    imageGen: gen ? [gen] : [],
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
      media: { stack: stack(), workDir: tmpdir(), quota },
    }),
    worker: 'test',
  }
}

async function correr(projectId: ProjectId, spec: WorkflowSpec, con: Record<string, unknown> = {}) {
  await createRun(h.db, {
    projectId,
    spec: { ...spec, steps: spec.steps.map((s) => ({ ...s, with: con })) },
    trigger: { type: 'manual', detail: { origin: 'test' } },
    idempotencyKey: `test:${spec.key}:${++contador}`,
  })
  for (let i = 0; i < 8; i++) {
    const r = await tick(deps(), {
      batch: 5,
      lanes: ['inline', 'heavy', 'local'],
      concurrencyPerProject: 4,
    })
    if (r.processed === 0 && r.runsCreated === 0) break
  }
}

const generar = (projectId: ProjectId, con: Record<string, unknown>) =>
  correr(projectId, IMAGE_WORKFLOW, con)

interface FilaObjeto {
  key: string
  mime_type: string
  bytes: number
  origin: string
}

const objetos = (p: ProjectId) =>
  h.db.withProject(p, (sql) =>
    sql.query<FilaObjeto>(`select key, mime_type, bytes, origin from objects order by created_at`),
  )

interface FilaActivo {
  kind: string
  origin: string
  path: string | null
  storage_key: string | null
  filename: string | null
  bytes: string | null
  width: number | null
  height: number | null
  prompt: string | null
  generator: string | null
  status: string
}

const activos = (p: ProjectId) =>
  h.db.withProject(p, (sql) =>
    sql.query<FilaActivo>(
      `select kind, origin, path, storage_key, filename, bytes, width, height,
              prompt, generator, status
         from assets order by created_at`,
    ),
  )

beforeAll(async () => {
  h = await createTestDb()
  VACAS = await h.createProject('vacas', 'Vacas')
  OTRO = await h.createProject('ropa', 'Ropa infantil')
}, 120_000)

afterAll(async () => {
  await h?.close()
})

beforeEach(async () => {
  gen = new FakeImageGen()
  quota = cuotaMemoria()
  for (const t of [
    'jobs',
    'runs',
    'cost_ledger',
    'assets',
    'objects',
    'project_config_revisions',
    'events',
    'brand_style',
  ]) {
    await h.db.withSystem((sql) => sql.query(`delete from ${t}`))
  }
})

describe('generación de imagen', () => {
  it('guarda los bytes en el almacén y un activo que apunta a ellos', async () => {
    await generar(VACAS, { prompt: 'Un plato de pasta recién servido' })

    const run = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ status: string }>(`select status from runs`),
    )
    expect(run.status).toBe('succeeded')

    const objs = await objetos(VACAS)
    expect(objs).toHaveLength(1)
    expect(objs[0]?.key).toMatch(/^imagenes\/[0-9a-f]{64}\.jpg$/)
    expect(objs[0]?.mime_type).toBe('image/jpeg')
    expect(Number(objs[0]?.bytes)).toBeGreaterThan(0)
    expect(objs[0]?.origin).toBe('generated')

    const act = await activos(VACAS)
    expect(act).toHaveLength(1)
    const a = act[0]!
    expect(a.kind).toBe('image')
    expect(a.origin).toBe('generated')
    expect(a.status).toBe('ready')
    // El activo NO tiene ruta en disco: el disco de una función serverless no
    // sobrevive a la invocación. Apunta al almacén.
    expect(a.path).toBeNull()
    expect(a.storage_key).toBe(objs[0]?.key)
    expect(a.filename).toBe('un-plato-de-pasta-recien-servido.jpg')
    expect(a.generator).toBe('fake-flux')
    expect(a.prompt).toContain('Un plato de pasta')
    // Medido de la cabecera, no copiado de lo que se pidió.
    expect(a.width).toBe(640)
    expect(a.height).toBe(480)
    expect(Number(a.bytes)).toBe(Number(objs[0]?.bytes))
  })

  it('apunta el gasto como una petición y deja constancia en el timeline', async () => {
    await generar(VACAS, { prompt: 'una vaca en un prado' })

    const costes = await h.db.withProject(VACAS, (sql) =>
      sql.query<{ category: string; unit_type: string; provider: string; free: boolean }>(
        `select category, unit_type, provider, free from cost_ledger`,
      ),
    )
    expect(costes).toHaveLength(1)
    // `requests` y no `images`: la bolsa de Cloudflare cuenta peticiones, y es la
    // misma bolsa que se come la transcripción.
    expect(costes[0]).toMatchObject({ category: 'render', unit_type: 'requests', free: true })

    const evento = await h.db.withProject(VACAS, (sql) =>
      sql.maybeOne<{ summary: string; data: { imagenes: number } }>(
        `select summary, data from events where kind = 'media.image_generated'`,
      ),
    )
    expect(evento?.summary).toContain('640×480')
    expect(evento?.data.imagenes).toBe(1)
  })

  /**
   * La razón de que la clave sea el hash del contenido: un reintento no puede
   * costar el doble de espacio.
   */
  it('los mismos bytes dos veces no duplican ni el objeto ni el activo', async () => {
    await generar(VACAS, { prompt: 'una vaca en un prado' })
    await generar(VACAS, { prompt: 'una vaca en un prado' })

    // Se generó dos veces de verdad —no se saltó el paso—, y aun así hay una
    // sola fila de cada cosa.
    expect(gen.llamadas).toBe(2)
    expect(await objetos(VACAS)).toHaveLength(1)
    expect(await activos(VACAS)).toHaveLength(1)
  })

  it('varias variantes son varias imágenes, y el techo son cuatro', async () => {
    gen = new FakeImageGen('fake-flux', true, 'cloud', null, { ok: true }, false)
    await generar(VACAS, { prompt: 'tres versiones de lo mismo', n: 3 })

    expect(gen.llamadas).toBe(3)
    expect(await objetos(VACAS)).toHaveLength(3)
    expect(await activos(VACAS)).toHaveLength(3)

    gen = new FakeImageGen('fake-flux', true, 'cloud', null, { ok: true }, false)
    await generar(OTRO, { prompt: 'pedir nueve no da nueve', n: 9 })
    expect(gen.llamadas).toBe(4)
  })

  it('la semilla se desplaza por variante para que no salgan cuatro iguales', async () => {
    gen = new FakeImageGen('fake-flux', true, 'cloud', null, { ok: true }, false)
    await generar(VACAS, { prompt: 'con semilla', n: 3, seed: 100 })
    expect(gen.peticiones.map((p) => p.seed)).toEqual([100, 101, 102])
  })
})

describe('el estilo de la marca', () => {
  const conMarca = async (): Promise<void> => {
    await h.db.withProject(VACAS, (sql) =>
      sql.query(
        `insert into project_config_revisions (project_id, revision, config, changed_by)
         values ($1, 1, $2, 'test')`,
        [
          VACAS,
          JSON.stringify({
            brand: { visualStyle: 'fotografía natural, luz de ventana', colors: ['#0b3', '#fff'] },
          }),
        ],
      ),
    )
  }

  it('se añade al prompt sin que haya que repetirlo cada vez', async () => {
    await conMarca()
    await generar(VACAS, { prompt: 'un plato de pasta' })

    const enviado = gen.prompts[0] ?? ''
    expect(enviado).toContain('un plato de pasta')
    expect(enviado).toContain('fotografía natural')
    expect(enviado).toContain('paleta: #0b3, #fff')
  })

  it('con plain se genera sin estilo, para imágenes de apoyo', async () => {
    await conMarca()
    await generar(VACAS, { prompt: 'un plato de pasta', plain: true })

    expect(gen.prompts[0]).toBe('un plato de pasta')
  })

  const aprendido = async (): Promise<void> => {
    await h.db.withProject(VACAS, (sql) =>
      sql.query(`insert into brand_style (project_id, estilo, muestras) values ($1, $2, 3)`, [
        VACAS,
        JSON.stringify({
          paleta: ['#AA3355'],
          elementos: ['madera'],
          resumen: 'luz suave de tarde; composición centrada; tono cálido; paleta #AA3355',
        }),
      ]),
    )
  }

  it('lo aprendido de sus imágenes va detrás de lo escrito, sin pedir una segunda paleta', async () => {
    await conMarca()
    await aprendido()
    await generar(VACAS, { prompt: 'un plato de pasta' })

    const enviado = gen.prompts[0] ?? ''
    expect(enviado.indexOf('fotografía natural')).toBeLessThan(enviado.indexOf('luz suave'))
    expect(enviado).toContain('tono cálido')
    expect(enviado).not.toContain('#AA3355')
  })

  it('sin nada escrito, lo aprendido va entero, paleta incluida', async () => {
    await aprendido()
    await generar(VACAS, { prompt: 'un plato de pasta' })
    expect(gen.prompts[0]).toBe(
      'un plato de pasta. luz suave de tarde; composición centrada; tono cálido; paleta #AA3355',
    )
  })

  it('sin marca configurada el prompt va tal cual', async () => {
    await generar(VACAS, { prompt: 'un plato de pasta' })
    expect(gen.prompts[0]).toBe('un plato de pasta')
  })
})

describe('cuando no se puede generar', () => {
  it('sin generador configurado dice exactamente qué variables faltan', async () => {
    gen = undefined as unknown as FakeImageGen
    await generar(VACAS, { prompt: 'algo' })

    const paso = await h.db.withProject(VACAS, (sql) =>
      sql.maybeOne<{ status: string; error: { message: string } }>(
        `select status, error from run_steps where step_key = 'image'`,
      ),
    )
    expect(paso?.status).toBe('failed')
    expect(paso?.error.message).toContain('CLOUDFLARE_ACCOUNT_ID')
    expect(paso?.error.message).toContain('CLOUDFLARE_API_TOKEN')
    // Y no se inventó nada: ni bytes ni activo.
    expect(await objetos(VACAS)).toHaveLength(0)
    expect(await activos(VACAS)).toHaveLength(0)
  })

  it('con la bolsa diaria agotada no se intenta la llamada', async () => {
    gen = new FakeImageGen('cloudflare-image', true, 'cloud', 40, { ok: true }, true, 'cloudflare')
    // La bolsa es compartida: 40 imágenes al día bajo la clave 'cloudflare', ya
    // gastadas por la transcripción.
    quota = cuotaMemoria({ cloudflare: 40 })
    await generar(VACAS, { prompt: 'algo' })

    expect(gen.llamadas).toBe(0)
    const paso = await h.db.withProject(VACAS, (sql) =>
      sql.maybeOne<{ status: string }>(`select status from run_steps where step_key = 'image'`),
    )
    expect(paso?.status).toBe('failed')
  })

  it('sin prompt no hay nada que generar y se dice', async () => {
    await generar(VACAS, { prompt: '   ' })

    const paso = await h.db.withProject(VACAS, (sql) =>
      sql.maybeOne<{ status: string; error: { message: string } }>(
        `select status, error from run_steps where step_key = 'image'`,
      ),
    )
    expect(paso?.status).toBe('failed')
    expect(paso?.error.message).toMatch(/sin prompt/i)
    expect(gen.llamadas).toBe(0)
  })
})

describe('aislamiento y limpieza', () => {
  it('la imagen de un proyecto no la ve el otro', async () => {
    await generar(VACAS, { prompt: 'una vaca' })
    expect(await objetos(VACAS)).toHaveLength(1)
    expect(await objetos(OTRO)).toHaveLength(0)
    expect(await activos(OTRO)).toHaveLength(0)
  })

  it('la poda retira los bytes huérfanos y conserva los que usa un activo', async () => {
    await generar(VACAS, { prompt: 'una vaca' })
    const usada = (await objetos(VACAS))[0]!.key

    // Un objeto que ningún activo referencia, con una semana y un día encima:
    // es lo que deja un activo borrado a mano.
    await h.db.withProject(VACAS, (sql) =>
      sql.query(
        `insert into objects (project_id, key, mime_type, body, created_at)
         values ($1, 'imagenes/huerfano.jpg', 'image/jpeg', $2, now() - interval '8 days')`,
        [VACAS, Buffer.from(jpegFalso(16, 16, 9))],
      ),
    )
    // Y otro huérfano recién hecho: todavía puede ser el de un paso a medias.
    await h.db.withProject(VACAS, (sql) =>
      sql.query(
        `insert into objects (project_id, key, mime_type, body)
         values ($1, 'imagenes/reciente.jpg', 'image/jpeg', $2)`,
        [VACAS, Buffer.from(jpegFalso(16, 16, 8))],
      ),
    )

    await correr(VACAS, PODA)

    const quedan = (await objetos(VACAS)).map((o) => o.key)
    expect(quedan).toContain(usada)
    expect(quedan).toContain('imagenes/reciente.jpg')
    expect(quedan).not.toContain('imagenes/huerfano.jpg')
  })

  /**
   * El incidente del 16/09/2026, tal cual: la poda de `objects` falló («relation
   * objects does not exist») y, como todas iban en una transacción, no se aplicó
   * ninguna. Ahora cada parte va sola: la rota se apunta y las demás siguen.
   */
  it('una poda que falla no se lleva a las demás, y lo dice', async () => {
    await h.db.withSystem(async (sql) => {
      await sql.query(
        `insert into alert_log (project_id, clave, titulo, cuerpo, canal, created_at)
         values ($1, 'viejo:2026-01-01', 'viejo', 'viejo', 'ntfy', now() - interval '120 days'),
                ($1, 'reciente:hoy', 'reciente', 'reciente', 'ntfy', now())`,
        [VACAS],
      )
      await sql.query(`alter table objects rename to objects_apartada`)
    })
    try {
      await correr(VACAS, PODA)
    } finally {
      await h.db.withSystem((sql) => sql.query(`alter table objects_apartada rename to objects`))
    }

    const claves = await h.db.withProject(VACAS, (sql) =>
      sql.query<{ clave: string }>(`select clave from alert_log order by clave`),
    )
    expect(claves.map((c) => c.clave)).toEqual(['reciente:hoy'])

    const aviso = await h.db.withProject(VACAS, (sql) =>
      sql.maybeOne<{ data: { fallos: { parte: string }[] } }>(
        `select data from events where kind = 'system.prune_failed' order by at desc limit 1`,
      ),
    )
    expect(aviso?.data.fallos.map((f) => f.parte)).toEqual(['objetos', 'videos'])
  })
})
