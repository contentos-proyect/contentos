import { createHash } from 'node:crypto'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { parseWorkflowSpec, type ProjectId, type WorkflowSpec } from '@contentos/core'
import { guardarObjeto } from '@contentos/db'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import { createRun, tick, type EngineDeps } from '@contentos/engine'
import { MediaProbe, type MediaStack, type ProbeResult, type QuotaStore } from '@contentos/media'
import { createRegistry } from '../builtin'

/**
 * Lo que sube alguien desde el navegador, hasta FFmpeg.
 *
 * El camino de siempre —`filePath`— apunta a un archivo que ya está en la
 * máquina. Este va al revés: los bytes llegan por la red, se guardan en el
 * almacén, y el paso tiene que volcarlos a un archivo para que FFmpeg pueda
 * leerlos, porque FFmpeg no sabe leer de Postgres.
 *
 * Lo que se comprueba aquí es justo lo que no se ve mirando el código:
 *
 * - que a la sonda le llega un archivo de VERDAD y con los bytes correctos;
 * - que el activo que creó la pantalla se ACTUALIZA en vez de duplicarse, que
 *   es lo que pasaría si este paso creara la fila como hace el otro camino;
 * - que repetir no vuelve a escribir nada.
 *
 * La sonda es un doble: aquí no se está probando FFmpeg, se está probando que
 * lo que le damos a FFmpeg existe.
 */

/** Un «vídeo»: no lo es, pero solo lo va a leer una sonda falsa. */
function videoFalso(semilla: string): Buffer {
  return Buffer.concat([Buffer.from('ftypmp42'), Buffer.from(semilla.repeat(20))])
}

class SondaFalsa extends MediaProbe {
  /** Cada ruta que se le pidió sondar, en orden. */
  rutas: string[] = []
  /** Lo que había dentro de cada una. Es el corazón de la prueba. */
  contenidos: Buffer[] = []

  override async isAvailable(): Promise<{ ok: boolean; reason?: string; version?: string }> {
    return { ok: true, version: 'falsa' }
  }

  override async probe(filePath: string): Promise<ProbeResult> {
    this.rutas.push(filePath)
    this.contenidos.push(await readFile(filePath))
    return {
      info: {
        durationMs: 42_000,
        hasVideo: true,
        hasAudio: true,
        width: 1080,
        height: 1920,
        fps: 30,
        videoCodec: 'h264',
        audioCodec: 'aac',
        audioSampleRate: 48_000,
        bitrateKbps: 2500,
      },
      scenes: [1_000, 8_000],
      silences: [],
      speech: [],
      loudness: null,
      speechRatio: 0.6,
    }
  }
}

/** Solo la sonda: lo que viene después ya tiene sus pruebas y pide credenciales. */
const SONDA: WorkflowSpec = parseWorkflowSpec({
  key: 'test.ingest',
  version: 1,
  steps: [{ key: 'ingest', uses: 'media.ingest', lane: 'heavy', priority: 5, timeoutS: 60 }],
})

const quota: QuotaStore = {
  usedToday: async () => ({ requests: 0 }),
  record: async () => {},
}

let h: TestHarness
let VACAS: ProjectId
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
    registry: createRegistry({ media: { stack: stack(), workDir, quota } }),
    worker: 'test',
  }
}

async function correr(con: Record<string, unknown>): Promise<void> {
  await createRun(h.db, {
    projectId: VACAS,
    spec: { ...SONDA, steps: SONDA.steps.map((s) => ({ ...s, with: con })) },
    trigger: { type: 'manual', detail: { origin: 'test' } },
    idempotencyKey: `test:sonda:${++contador}`,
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

/**
 * Lo que hace la pantalla al recibir un archivo: guarda los bytes y registra el
 * activo. Está aquí escrito a mano a propósito —la acción de servidor vive en
 * la aplicación web y este paquete no la puede importar—, así que si aquella
 * cambia de forma, esto deja de representarla y hay que venir a mirarlo.
 */
async function subido(nombre: string, cuerpo: Buffer): Promise<{ id: string; key: string }> {
  return await h.db.withProject(VACAS, async (sql) => {
    const objeto = await guardarObjeto(sql, VACAS, {
      body: cuerpo,
      mimeType: 'video/mp4',
      carpeta: 'video',
      origin: 'upload',
    })
    const fila = await sql.one<{ id: string }>(
      `insert into assets (project_id, kind, origin, storage_key, filename, bytes, checksum, status)
       values ($1, 'video', 'upload', $2, $3, $4, $5, 'registered')
       on conflict (project_id, checksum) do update set filename = excluded.filename
       returning id`,
      [VACAS, objeto.key, nombre, objeto.bytes, createHash('sha256').update(cuerpo).digest()],
    )
    return { id: fila.id, key: objeto.key }
  })
}

interface FilaActivo {
  id: string
  kind: string
  path: string | null
  storage_key: string | null
  duration_ms: number | null
  width: number | null
  height: number | null
  has_audio: boolean
  status: string
  probe: { scenes?: number[]; speechRatio?: number } | null
}

const activos = () =>
  h.db.withProject(VACAS, (sql) =>
    sql.query<FilaActivo>(
      `select id, kind, path, storage_key, duration_ms, width, height, has_audio, status, probe
         from assets order by created_at`,
    ),
  )

beforeAll(async () => {
  h = await createTestDb()
  VACAS = await h.createProject('vacas', 'Vacas')
  workDir = await mkdtemp(join(tmpdir(), 'contentos-subida-'))
}, 120_000)

afterAll(async () => {
  await h?.close()
})

beforeEach(async () => {
  sonda = new SondaFalsa()
  for (const t of ['jobs', 'runs', 'cost_ledger', 'assets', 'objects', 'events']) {
    await h.db.withSystem((sql) => sql.query(`delete from ${t}`))
  }
})

describe('sondar lo que se subió por el navegador', () => {
  it('vuelca el objeto a un archivo y sonda ESE archivo', async () => {
    const cuerpo = videoFalso('vacas')
    const { id } = await subido('reel.mp4', cuerpo)

    await correr({ assetId: id })

    const run = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ status: string }>(`select status from runs`),
    )
    expect(run.status).toBe('succeeded')

    // Lo que de verdad importa: a FFmpeg le llegó un archivo con los bytes que
    // alguien subió, ni truncados ni de otro.
    expect(sonda.rutas).toHaveLength(1)
    expect(sonda.contenidos[0]?.equals(cuerpo)).toBe(true)
    expect(sonda.rutas[0]?.startsWith(workDir)).toBe(true)
  })

  it('actualiza el activo que ya existía en vez de crear otro', async () => {
    const { id, key } = await subido('reel.mp4', videoFalso('vacas'))
    await correr({ assetId: id })

    const act = await activos()
    expect(act).toHaveLength(1)
    const a = act[0]!
    expect(a.id).toBe(id)
    expect(a.status).toBe('ready')
    expect(a.duration_ms).toBe(42_000)
    expect(a.width).toBe(1080)
    expect(a.height).toBe(1920)
    expect(a.has_audio).toBe(true)
    expect(a.probe?.scenes).toEqual([1_000, 8_000])
    // Sigue sin ruta en disco: su sitio es el almacén, y el archivo volcado es
    // temporal. Apuntarlo aquí sería guardar una ruta que mañana no existe.
    expect(a.path).toBeNull()
    expect(a.storage_key).toBe(key)
  })

  it('deja dicho en el registro qué encontró', async () => {
    const { id } = await subido('reel.mp4', videoFalso('vacas'))
    await correr({ assetId: id })

    const ev = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ summary: string; data: { desdeElAlmacen?: boolean } }>(
        `select summary, data from events where kind = 'media.ingested'`,
      ),
    )
    expect(ev.summary).toContain('reel.mp4')
    expect(ev.summary).toContain('42s')
    expect(ev.data.desdeElAlmacen).toBe(true)
  })

  /**
   * El nombre del archivo volcado lleva el hash del contenido, así que si ya
   * está ES el contenido correcto y no hace falta volver a escribirlo. Esto
   * comprueba que esa idea sobrevive a una segunda vuelta.
   */
  it('la segunda vuelta reaprovecha el archivo ya volcado', async () => {
    const cuerpo = videoFalso('vacas')
    const { id } = await subido('reel.mp4', cuerpo)

    await correr({ assetId: id })
    await correr({ assetId: id })

    expect(sonda.rutas).toHaveLength(2)
    expect(sonda.rutas[0]).toBe(sonda.rutas[1])
    expect(sonda.contenidos[1]?.equals(cuerpo)).toBe(true)
    expect(await activos()).toHaveLength(1)
  })

  it('dos archivos distintos no comparten volcado', async () => {
    const uno = await subido('uno.mp4', videoFalso('uno'))
    const dos = await subido('dos.mp4', videoFalso('dos'))

    await correr({ assetId: uno.id })
    await correr({ assetId: dos.id })

    expect(sonda.rutas[0]).not.toBe(sonda.rutas[1])
    expect(await activos()).toHaveLength(2)
  })

  it('un activo que no existe falla y lo dice, sin dejar el run a medias', async () => {
    await correr({ assetId: '00000000-0000-7000-8000-000000000000' })

    const run = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ status: string }>(`select status from runs`),
    )
    expect(run.status).toBe('failed')
    expect(sonda.rutas).toHaveLength(0)
  })

  /** Sin ninguna de las dos cosas no hay nada que sondar, y hay que decirlo. */
  it('sin assetId ni filePath no se inventa un trabajo', async () => {
    await correr({})

    const run = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ status: string }>(`select status from runs`),
    )
    expect(run.status).toBe('failed')
  })
})
