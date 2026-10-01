import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cifrar, parseWorkflowSpec, type ProjectId, type WorkflowSpec } from '@contentos/core'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import { createRun, tick, type EngineDeps } from '@contentos/engine'
import { MediaProbe, type MediaStack, type ProbeResult, type QuotaStore } from '@contentos/media'
import { createRegistry } from '../builtin'

/**
 * La carpeta de Drive que se vigila sola.
 *
 * Aquí no se prueba Google: se prueba lo que hacemos NOSOTROS con lo que Google
 * contesta, que es donde están los errores caros y silenciosos. Por eso el
 * doble está puesto en `fetch` y no en el cliente: así el código que construye
 * la consulta, pagina, descarga a disco y calcula el hash se ejecuta de verdad.
 * Un doble del cliente entero habría dejado sin probar justo eso.
 *
 * Lo que se vigila en concreto:
 *
 * - que un archivo nuevo acabe siendo un activo con el SHA-256 de SUS bytes
 *   —no el MD5 que da Drive, que habría roto el deduplicado con lo subido—;
 * - que el segundo barrido no vuelva a bajar lo mismo;
 * - que lo que NO se pudo traer quede pendiente y no marcado como visto, que es
 *   la diferencia entre «se recuperará solo» y «se perdió en silencio»;
 * - que un vídeo grande, que no cabe en el almacén, siga siendo utilizable:
 *   cuando la sonda pide sus bytes, alguien va a buscarlos.
 */

const CARPETA_RAIZ = 'raiz-1'
const SUBCARPETA = 'sub-1'

interface ArchivoFalso {
  id: string
  name: string
  mimeType: string
  version: string
  cuerpo: Buffer
  padre: string
}

/** El Drive de mentira: lo que hay, y quién ha pedido qué. */
const drive = {
  archivos: [] as ArchivoFalso[],
  descargas: [] as string[],
  listados: 0,
  renovaciones: 0,
  /** Cuando se pone, la siguiente descarga falla con ese estado. */
  falloDescarga: null as number | null,
  /** Mientras esté puesto, listar ESA carpeta devuelve 500. */
  falloListado: null as string | null,
}

function contenido(semilla: string, kb: number): Buffer {
  return Buffer.alloc(kb * 1024, semilla)
}

function json(valor: unknown): Response {
  return new Response(JSON.stringify(valor), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

/**
 * Drive, lo justo para este paso.
 *
 * Entiende el `q` que construye el cliente porque ahí está media prueba: si
 * algún día se deja de filtrar por padre, o se pide la papelera, o se cuelan
 * las carpetas entre los archivos, esto lo nota.
 */
function fetchFalso(entrada: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof entrada === 'string' ? entrada : entrada.toString())

  if (url.href.startsWith('https://oauth2.googleapis.com/token')) {
    drive.renovaciones++
    const cuerpo = String(init?.body ?? '')
    expect(cuerpo).toContain('grant_type=refresh_token')
    return Promise.resolve(json({ access_token: 'token-nuevo', expires_in: 3600 }))
  }

  const media = /\/drive\/v3\/files\/([^/?]+)$/.exec(url.pathname)
  if (media && url.searchParams.get('alt') === 'media') {
    const id = decodeURIComponent(media[1] ?? '')
    if (drive.falloDescarga !== null) {
      const status = drive.falloDescarga
      drive.falloDescarga = null
      return Promise.resolve(new Response('no', { status }))
    }
    const archivo = drive.archivos.find((a) => a.id === id)
    if (!archivo) return Promise.resolve(new Response('no such file', { status: 404 }))
    drive.descargas.push(id)
    return Promise.resolve(new Response(archivo.cuerpo))
  }

  if (url.pathname === '/drive/v3/files') {
    drive.listados++
    const q = url.searchParams.get('q') ?? ''
    expect(q).toContain('trashed = false')
    const padre = /'([^']+)' in parents/.exec(q)?.[1] ?? ''
    if (drive.falloListado !== null && padre === drive.falloListado) {
      return Promise.resolve(new Response('boom', { status: 500 }))
    }
    const soloCarpetas = q.includes("mimeType = 'application/vnd.google-apps.folder'")
    const desde = /modifiedTime > '([^']+)'/.exec(q)?.[1]

    const files = drive.archivos
      .filter((a) => a.padre === padre)
      .filter((a) =>
        soloCarpetas
          ? a.mimeType === 'application/vnd.google-apps.folder'
          : a.mimeType !== 'application/vnd.google-apps.folder',
      )
      // La fecha se respeta como la respetaría Drive: todo lo de mentira se
      // considera modificado "ahora", así que un filtro con fecha futura no
      // devuelve nada y uno con fecha pasada lo devuelve todo.
      .filter(() => !desde || new Date(desde).getTime() <= Date.now())
      .map((a) => ({
        id: a.id,
        name: a.name,
        mimeType: a.mimeType,
        version: a.version,
        size: a.mimeType.startsWith('application/vnd.google-apps.')
          ? undefined
          : String(a.cuerpo.length),
        modifiedTime: new Date().toISOString(),
      }))
    return Promise.resolve(json({ files }))
  }

  throw new Error(`El doble de Drive no esperaba ${url.href}`)
}

class SondaFalsa extends MediaProbe {
  contenidos: Buffer[] = []

  override async isAvailable(): Promise<{ ok: boolean; reason?: string; version?: string }> {
    return { ok: true, version: 'falsa' }
  }

  override async probe(filePath: string): Promise<ProbeResult> {
    this.contenidos.push(await readFile(filePath))
    return {
      info: {
        durationMs: 30_000,
        hasVideo: true,
        hasAudio: true,
        width: 1920,
        height: 1080,
        fps: 25,
        videoCodec: 'h264',
        audioCodec: 'aac',
        audioSampleRate: 48_000,
        bitrateKbps: 2000,
      },
      scenes: [],
      silences: [],
      speech: [],
      loudness: null,
      speechRatio: 0.5,
    }
  }
}

const SYNC: WorkflowSpec = parseWorkflowSpec({
  key: 'test.drive',
  version: 1,
  steps: [{ key: 'sync', uses: 'drive.sync', lane: 'heavy', priority: 5, timeoutS: 120 }],
})

const SONDA: WorkflowSpec = parseWorkflowSpec({
  key: 'test.ingest',
  version: 1,
  steps: [{ key: 'ingest', uses: 'media.ingest', lane: 'heavy', priority: 5, timeoutS: 120 }],
})

const quota: QuotaStore = { usedToday: async () => ({ requests: 0 }), record: async () => {} }
const ENV = { GOOGLE_CLIENT_ID: 'cliente', GOOGLE_CLIENT_SECRET: 'secreto' }

let h: TestHarness
let VACAS: ProjectId
let sonda: SondaFalsa
let workDir: string
let contador = 0
let lanzados: string[] = []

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
      media: { stack: stack(), workDir, quota },
      drive: {
        workDir,
        env: ENV,
        entender: async (_p, assetId) => {
          lanzados.push(assetId)
          return 'run-falso'
        },
      },
    }),
    worker: 'test',
  }
}

async function correr(spec: WorkflowSpec, con: Record<string, unknown> = {}): Promise<void> {
  await createRun(h.db, {
    projectId: VACAS,
    spec: { ...spec, steps: spec.steps.map((s) => ({ ...s, with: con })) },
    trigger: { type: 'manual', detail: { origin: 'test' } },
    idempotencyKey: `${spec.key}:${++contador}`,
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

/** Una cuenta de Google conectada, escrita como la escribe la pantalla. */
async function conectarGoogle(expiraEnS: number | null): Promise<void> {
  const { ciphertext, nonce, keyVersion } = cifrar(
    JSON.stringify({ accessToken: 'token-viejo', refreshToken: 'permiso-largo' }),
    { projectId: VACAS, provider: 'google', label: 'default' },
    Buffer.from(process.env['CONTENTOS_KEK'] as string, 'hex'),
  )
  await h.db.withProject(VACAS, (sql) =>
    sql.query(
      `insert into credentials (project_id, provider, label, ciphertext, nonce, key_version, scopes, expires_at)
       values ($1,'google','default',$2,$3,$4,$5,$6)`,
      [
        VACAS,
        ciphertext,
        nonce,
        keyVersion,
        ['https://www.googleapis.com/auth/drive.readonly'],
        expiraEnS === null ? null : new Date(Date.now() + expiraEnS * 1000),
      ],
    ),
  )
}

async function vigilar(onNew: string, folderId = CARPETA_RAIZ): Promise<void> {
  await h.db.withProject(VACAS, (sql) =>
    sql.query(
      `insert into drive_folders (project_id, folder_id, folder_name, on_new)
       values ($1,$2,'Material',$3)`,
      [VACAS, folderId, onNew],
    ),
  )
}

interface FilaActivo {
  id: string
  kind: string
  origin: string
  path: string | null
  storage_key: string | null
  remote_uri: string | null
  filename: string | null
  bytes: string | number | null
  checksum: Uint8Array
  status: string
}

const activos = () =>
  h.db.withProject(VACAS, (sql) =>
    sql.query<FilaActivo>(
      `select id, kind, origin, path, storage_key, remote_uri, filename, bytes, checksum, status
         from assets order by created_at`,
    ),
  )

beforeAll(async () => {
  process.env['CONTENTOS_KEK'] = 'a'.repeat(64)
  h = await createTestDb()
  VACAS = await h.createProject('vacas', 'Vacas')
  workDir = await mkdtemp(join(tmpdir(), 'contentos-drive-'))
}, 60_000)

afterAll(async () => await h?.close())

beforeEach(async () => {
  sonda = new SondaFalsa()
  lanzados = []
  drive.archivos = []
  drive.descargas = []
  drive.listados = 0
  drive.renovaciones = 0
  drive.falloDescarga = null
  drive.falloListado = null
  vi.stubGlobal('fetch', fetchFalso)
  await h.db.withSystem(async (sql) => {
    for (const t of [
      'jobs',
      'runs',
      'cost_ledger',
      'assets',
      'objects',
      'events',
      'drive_folders',
      'drive_seen',
      'credentials',
    ]) {
      await sql.query(`delete from ${t}`)
    }
  })
})

afterEach(() => vi.unstubAllGlobals())

describe('drive.sync', () => {
  it('trae lo que hay en la carpeta y lo registra con el hash de sus bytes', async () => {
    const cuerpo = contenido('v', 40)
    drive.archivos.push({
      id: 'f1',
      name: 'vaca.mp4',
      mimeType: 'video/mp4',
      version: '3',
      cuerpo,
      padre: CARPETA_RAIZ,
    })
    await conectarGoogle(3600)
    await vigilar('ingest')

    await correr(SYNC)

    const filas = await activos()
    expect(filas).toHaveLength(1)
    const a = filas[0]!
    expect(a.kind).toBe('video')
    expect(a.origin).toBe('drive')
    expect(a.filename).toBe('vaca.mp4')
    // La versión va DENTRO del identificador: sin ella, el mismo archivo
    // editado sería el mismo contenido para siempre.
    expect(a.remote_uri).toBe('drive:f1@3')
    // Y el checksum es el de los bytes de verdad, no el que dijo nadie.
    expect(Buffer.from(a.checksum).toString('hex')).toBe(
      createHash('sha256').update(cuerpo).digest('hex'),
    )
    // 40 kB caben en el almacén, así que se comporta como una subida.
    expect(a.storage_key).not.toBeNull()
    expect(drive.descargas).toEqual(['f1'])
  })

  it('el segundo barrido no vuelve a bajar lo mismo', async () => {
    drive.archivos.push({
      id: 'f1',
      name: 'vaca.mp4',
      mimeType: 'video/mp4',
      version: '3',
      cuerpo: contenido('v', 10),
      padre: CARPETA_RAIZ,
    })
    await conectarGoogle(3600)
    await vigilar('ingest')

    await correr(SYNC)
    await correr(SYNC)

    expect(drive.descargas).toEqual(['f1'])
    expect(await activos()).toHaveLength(1)
  })

  it('una versión nueva del mismo archivo sí se vuelve a traer', async () => {
    drive.archivos.push({
      id: 'f1',
      name: 'vaca.mp4',
      mimeType: 'video/mp4',
      version: '3',
      cuerpo: contenido('v', 10),
      padre: CARPETA_RAIZ,
    })
    await conectarGoogle(3600)
    await vigilar('ingest')
    await correr(SYNC)

    drive.archivos[0]!.version = '4'
    drive.archivos[0]!.cuerpo = contenido('w', 12)
    await correr(SYNC)

    expect(drive.descargas).toEqual(['f1', 'f1'])
    const filas = await activos()
    expect(filas).toHaveLength(2)
    expect(filas.map((f) => f.remote_uri)).toEqual(['drive:f1@3', 'drive:f1@4'])
  })

  it('mira dentro de las subcarpetas', async () => {
    drive.archivos.push({
      id: 'sub-1',
      name: 'septiembre',
      mimeType: 'application/vnd.google-apps.folder',
      version: '1',
      cuerpo: Buffer.alloc(0),
      padre: CARPETA_RAIZ,
    })
    drive.archivos.push({
      id: 'f2',
      name: 'dentro.mp4',
      mimeType: 'video/mp4',
      version: '1',
      cuerpo: contenido('d', 8),
      padre: SUBCARPETA,
    })
    await conectarGoogle(3600)
    await vigilar('ingest')

    await correr(SYNC)

    const filas = await activos()
    expect(filas).toHaveLength(1)
    expect(filas[0]!.filename).toBe('dentro.mp4')
  })

  it('lo que no cabe queda pendiente, no marcado como visto', async () => {
    drive.archivos.push({
      id: 'grande',
      name: 'bruto.mp4',
      mimeType: 'video/mp4',
      version: '1',
      cuerpo: contenido('g', 2048),
      padre: CARPETA_RAIZ,
    })
    await conectarGoogle(3600)
    await vigilar('ingest')

    // Dos megas contra un techo de uno: se queda fuera sin bajarse.
    await correr(SYNC, { maxMb: 1 })
    expect(await activos()).toHaveLength(0)
    expect(drive.descargas).toEqual([])

    const vistos = await h.db.withProject(VACAS, (sql) =>
      sql.query(`select file_id from drive_seen`),
    )
    expect(vistos).toHaveLength(0)

    // Y con el techo subido, el mismo archivo entra sin que nadie lo toque.
    await correr(SYNC, { maxMb: 10 })
    expect(await activos()).toHaveLength(1)
    // Sola tarda ~2,5 s; con toda la batería en paralelo pasaba de los 5 s por
    // defecto y tumbaba la ejecución entera sin que nada estuviera mal.
  }, 20_000)

  it('los documentos nativos de Google se saltan con su motivo', async () => {
    drive.archivos.push({
      id: 'doc',
      name: 'guion',
      mimeType: 'application/vnd.google-apps.document',
      version: '1',
      cuerpo: Buffer.alloc(0),
      padre: CARPETA_RAIZ,
    })
    await conectarGoogle(3600)
    await vigilar('ingest')

    await correr(SYNC)

    expect(await activos()).toHaveLength(0)
    const eventos = await h.db.withProject(VACAS, (sql) =>
      sql.query<{ kind: string; data: { omitidos: { motivo: string }[] } }>(
        `select kind, data from events where kind = 'drive.files_skipped'`,
      ),
    )
    expect(eventos).toHaveLength(1)
    expect(eventos[0]!.data.omitidos[0]!.motivo).toContain('nativo')
  })

  it('con «procesarlo entero» arranca la comprensión, y solo de lo nuevo', async () => {
    drive.archivos.push({
      id: 'f1',
      name: 'vaca.mp4',
      mimeType: 'video/mp4',
      version: '1',
      cuerpo: contenido('v', 10),
      padre: CARPETA_RAIZ,
    })
    await conectarGoogle(3600)
    await vigilar('understand')

    await correr(SYNC)
    expect(lanzados).toHaveLength(1)

    // El segundo barrido no vuelve a pagar el análisis del mismo vídeo.
    await correr(SYNC)
    expect(lanzados).toHaveLength(1)
  })

  it('una carpeta en pausa o en «nada por ahora» no se toca', async () => {
    drive.archivos.push({
      id: 'f1',
      name: 'vaca.mp4',
      mimeType: 'video/mp4',
      version: '1',
      cuerpo: contenido('v', 10),
      padre: CARPETA_RAIZ,
    })
    await conectarGoogle(3600)
    await vigilar('ignore')

    await correr(SYNC)

    expect(drive.listados).toBe(0)
    expect(await activos()).toHaveLength(0)
  })

  it('renueva el acceso caducado y guarda el nuevo', async () => {
    drive.archivos.push({
      id: 'f1',
      name: 'vaca.mp4',
      mimeType: 'video/mp4',
      version: '1',
      cuerpo: contenido('v', 10),
      padre: CARPETA_RAIZ,
    })
    // Caducado hace un minuto.
    await conectarGoogle(-60)
    await vigilar('ingest')

    await correr(SYNC)

    expect(drive.renovaciones).toBe(1)
    expect(await activos()).toHaveLength(1)

    // Y la siguiente vez ya no hace falta renovar: se guardó.
    await correr(SYNC)
    expect(drive.renovaciones).toBe(1)
  })

  it('sin cuenta conectada lo dice en vez de fallar en abstracto', async () => {
    await vigilar('ingest')
    await correr(SYNC)

    const paso = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ status: string; error: { class: string; message: string } | null }>(
        `select status, error from run_steps order by created_at desc limit 1`,
      ),
    )
    expect(paso.status).not.toBe('succeeded')
    expect(paso.error?.class).toBe('needs_auth')
    expect(paso.error?.message).toContain('Conexiones')
  })

  it('una carpeta rota no se lleva por delante a las demás, y lo deja escrito', async () => {
    drive.archivos.push({
      id: 'f1',
      name: 'vaca.mp4',
      mimeType: 'video/mp4',
      version: '1',
      cuerpo: contenido('v', 10),
      padre: CARPETA_RAIZ,
    })
    await conectarGoogle(3600)
    await vigilar('ingest')
    await vigilar('ingest', 'raiz-rota')
    drive.falloListado = 'raiz-rota'

    await correr(SYNC)

    // El paso termina bien: un 500 en una carpeta es un problema de ESA carpeta.
    const paso = await h.db.withProject(VACAS, (sql) =>
      sql.one<{ status: string }>(`select status from run_steps order by created_at desc limit 1`),
    )
    expect(paso.status).toBe('succeeded')
    expect(await activos()).toHaveLength(1)

    const filas = await h.db.withProject(VACAS, (sql) =>
      sql.query<{
        folder_id: string
        last_sync_at: string | null
        last_error: { motivo?: string } | null
      }>(`select folder_id, last_sync_at, last_error from drive_folders`),
    )
    const buena = filas.find((f) => f.folder_id === CARPETA_RAIZ)!
    const rota = filas.find((f) => f.folder_id === 'raiz-rota')!
    expect(buena.last_sync_at).not.toBeNull()
    expect(buena.last_error).toBeNull()
    // Y la rota no miente diciendo que se revisó: dice qué pasó. Es lo que
    // enseña la pantalla de conexiones, así que la forma importa.
    expect(rota.last_sync_at).toBeNull()
    expect(rota.last_error?.motivo).toContain('500')
  })
})

describe('un activo que vive fuera', () => {
  it('la sonda recibe sus bytes aunque solo se guardara el identificador', async () => {
    // 9 MB: por encima del techo del almacén, así que el activo se queda solo
    // con su `remote_uri`. Es el caso que motivó la migración 0018.
    const cuerpo = contenido('g', 9 * 1024)
    drive.archivos.push({
      id: 'largo',
      name: 'entrevista.mp4',
      mimeType: 'video/mp4',
      version: '7',
      cuerpo,
      padre: CARPETA_RAIZ,
    })
    await conectarGoogle(3600)
    await vigilar('ingest')
    await correr(SYNC)

    const filas = await activos()
    expect(filas).toHaveLength(1)
    const activo = filas[0]!
    expect(activo.storage_key).toBeNull()
    expect(activo.remote_uri).toBe('drive:largo@7')

    // Se borra la copia en disco: lo que se prueba es que el sistema sabe
    // volver a buscarla, no que quedó una por casualidad.
    await rm(join(workDir, 'remoto_drive_largo_7'), { force: true })
    drive.descargas = []

    await correr(SONDA, { assetId: activo.id })

    expect(drive.descargas).toEqual(['largo'])
    expect(sonda.contenidos).toHaveLength(1)
    expect(sonda.contenidos[0]!.length).toBe(cuerpo.length)
    expect(createHash('sha256').update(sonda.contenidos[0]!).digest('hex')).toBe(
      createHash('sha256').update(cuerpo).digest('hex'),
    )

    const despues = await activos()
    expect(despues[0]!.status).toBe('ready')
  })

  it('una descarga cortada no deja un archivo a medias que parezca bueno', async () => {
    drive.archivos.push({
      id: 'f1',
      name: 'vaca.mp4',
      mimeType: 'video/mp4',
      version: '1',
      cuerpo: contenido('v', 10),
      padre: CARPETA_RAIZ,
    })
    await conectarGoogle(3600)
    await vigilar('ingest')
    drive.falloDescarga = 500

    await correr(SYNC)
    expect(await activos()).toHaveLength(0)

    // El reintento encuentra el camino libre, no un archivo trunco.
    await correr(SYNC)
    expect(await activos()).toHaveLength(1)
  })
})
