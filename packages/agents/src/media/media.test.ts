import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ProjectId } from '@contentos/core'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import { guardarObjeto, huellaDe } from '@contentos/db'
import { createRun, tick, type EngineDeps } from '@contentos/engine'
import {
  MediaProbe,
  resolveFfmpeg,
  runFfmpeg,
  type Availability,
  type MediaStack,
  type MultimodalProvider,
  type MultimodalRequest,
  type ProviderResult,
  type QuotaStore,
  type TranscribeRequest,
  type Transcript,
  type TranscriptionProvider,
} from '@contentos/media'
import { AUDIO_WORKFLOW, MEDIA_UNDERSTAND_WORKFLOW, createRegistry } from '../builtin'

/**
 * Sonda REAL contra FFmpeg, proveedores de IA falsos.
 *
 * La mezcla es deliberada: los errores de la sonda están en los formatos de
 * salida y en las unidades, y solo aparecen ejecutando el binario. Los de los
 * proveedores están en el cableado, y para eso un doble es mejor —no gasta
 * cuota, no necesita claves y es determinista.
 */

class FakeTranscription implements TranscriptionProvider {
  llamadas = 0
  constructor(
    readonly name = 'fake-asr',
    readonly free = true,
    readonly locality: 'cloud' | 'local' = 'cloud',
    readonly dailyLimit: number | null = null,
    private readonly disponible: Availability = { ok: true },
  ) {}
  readonly maxBytes = 25_000_000

  async isAvailable(): Promise<Availability> {
    return this.disponible
  }

  async transcribe(_req: TranscribeRequest): Promise<ProviderResult<Transcript>> {
    this.llamadas++
    return {
      value: {
        text: 'Una vaca produce 1.400 litros de leche al año. Es un dato contrastado.',
        cues: [
          { fromMs: 0, toMs: 2500, text: 'Una vaca produce 1.400 litros de leche al año.' },
          { fromMs: 2500, toMs: 4000, text: 'Es un dato contrastado.' },
        ],
        language: 'es',
        durationMs: 4000,
        model: 'fake-whisper',
      },
      usage: {
        provider: this.name,
        locality: this.locality,
        free: this.free,
        costCents: 0,
        units: 4,
        unitType: 'seconds',
        elapsedMs: 12,
      },
    }
  }
}

class FakeMultimodal implements MultimodalProvider {
  llamadas = 0
  ultimaPeticion: MultimodalRequest | null = null
  respuesta = JSON.stringify({
    summary: 'Alguien explica la producción lechera de una vaca.',
    language: 'es',
    topics: ['ganadería', 'leche', 'producción'],
    entities: [{ name: 'vaca', type: 'animal' }],
    moments: [{ fromMs: 0, toMs: 2500, label: 'el dato', why: 'cifra concreta', score: 0.9 }],
    claims: [{ text: 'Una vaca produce 1.400 litros de leche al año', atMs: 500 }],
    broll: ['vaca pastando en un prado verde'],
  })

  constructor(
    readonly name = 'fake-mm',
    readonly free = true,
    readonly locality: 'cloud' | 'local' = 'cloud',
    readonly dailyLimit: number | null = null,
    private readonly disponible: Availability = { ok: true },
  ) {}
  readonly maxImages = 8

  async isAvailable(): Promise<Availability> {
    return this.disponible
  }

  async analyze(req: MultimodalRequest): Promise<ProviderResult<string>> {
    this.llamadas++
    this.ultimaPeticion = req
    return {
      value: this.respuesta,
      usage: {
        provider: this.name,
        locality: this.locality,
        free: this.free,
        costCents: 0,
        units: 900,
        unitType: 'tokens',
        elapsedMs: 30,
      },
    }
  }
}

const cuotaMemoria = (): QuotaStore => {
  const datos = new Map<string, number>()
  return {
    usedToday: async (p) => ({ requests: datos.get(p) ?? 0 }),
    record: async (p, u) => {
      datos.set(p, (datos.get(p) ?? 0) + (u.requests ?? 0))
    },
  }
}

/**
 * La sonda se resuelve en el propio módulo, no dentro de `beforeAll`.
 *
 * `it.runIf` se evalúa al RECOLECTAR los tests, y para entonces `beforeAll`
 * todavía no ha corrido. Con la bandera puesta en el hook, valía siempre
 * false y las doce pruebas se saltaban en silencio — que es la peor forma
 * posible de fallar: en verde.
 */
const workDir = await mkdtemp(join(tmpdir(), 'contentos-media-'))
const videoPath = join(workDir, 'prueba.mp4')
const ffmpegBin = await resolveFfmpeg()
if (ffmpegBin) {
  // Vídeo sintético con tono: ejercita la sonda de verdad sin depender de
  // ningún archivo externo ni de nada que haya que descargar.
  await runFfmpeg(ffmpegBin, [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=c=navy:s=320x240:d=2,format=yuv420p',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=2',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-shortest',
    videoPath,
  ])
}
const ffmpegDisponible = ffmpegBin !== null

let h: TestHarness
let VACAS: ProjectId
let OTRO: ProjectId
let asr: FakeTranscription
let mm: FakeMultimodal

function stack(): MediaStack {
  return {
    probe: new MediaProbe(),
    transcription: [asr],
    multimodal: [mm],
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
      media: { stack: stack(), workDir, quota: cuotaMemoria() },
    }),
    worker: 'test',
  }
}

async function ejecutar(projectId: ProjectId, params: Record<string, unknown> = {}): Promise<void> {
  await createRun(h.db, {
    projectId,
    spec: {
      ...MEDIA_UNDERSTAND_WORKFLOW,
      steps: MEDIA_UNDERSTAND_WORKFLOW.steps.map((s) =>
        s.key === 'ingest' ? { ...s, with: { filePath: videoPath, ...params } } : s,
      ),
    },
    trigger: { type: 'manual', detail: { origin: 'user' } },
    idempotencyKey: `media:${Date.now()}:${Math.round(performance.now())}`,
  })
  for (let i = 0; i < 12; i++) {
    const r = await tick(deps(), {
      batch: 5,
      lanes: ['inline', 'heavy', 'local'],
      concurrencyPerProject: 4,
    })
    if (r.processed === 0 && r.runsCreated === 0) break
  }
}

beforeAll(async () => {
  h = await createTestDb()
  VACAS = await h.createProject('vacas', 'Vacas')
  OTRO = await h.createProject('ropa', 'Ropa infantil')
}, 120_000)

afterAll(async () => {
  await h?.close()
  if (workDir) await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
})

beforeEach(async () => {
  asr = new FakeTranscription()
  mm = new FakeMultimodal()
  for (const t of [
    'jobs',
    'runs',
    'asset_factchecks',
    'asset_analysis',
    'transcripts',
    'assets',
    'claims',
    'knowledge_items',
    'events',
  ]) {
    await h.db.withSystem((sql) => sql.query(`delete from ${t}`))
  }
})

describe('sonda con FFmpeg real', () => {
  it.runIf(ffmpegDisponible)(
    'lee duración, resolución y pistas del vídeo',
    async () => {
      const info = await new MediaProbe().info(videoPath)
      expect(info.hasVideo).toBe(true)
      expect(info.hasAudio).toBe(true)
      expect(info.width).toBe(320)
      expect(info.height).toBe(240)
      expect(info.durationMs).toBeGreaterThan(1500)
    },
    60_000,
  )

  it.runIf(ffmpegDisponible)(
    'extrae audio a 16 kHz mono, mucho más ligero',
    async () => {
      const probe = new MediaProbe()
      const salida = join(workDir, 'audio.mp3')
      const bytes = await probe.extractAudio(videoPath, salida)
      expect(bytes).toBeGreaterThan(0)
      const info = await probe.info(salida)
      expect(info.hasVideo).toBe(false)
      expect(info.audioSampleRate).toBe(16000)
    },
    60_000,
  )

  it.runIf(ffmpegDisponible)(
    'saca fotogramas listos para enviar a un modelo',
    async () => {
      const probe = new MediaProbe()
      const resultado = await probe.probe(videoPath)
      const frames = await probe.keyframes(videoPath, resultado, join(workDir, 'kf'), { max: 3 })
      expect(frames.length).toBeGreaterThan(0)
      // En base64 porque su destino es el cuerpo de una petición, no el disco.
      expect(frames[0]?.base64.length).toBeGreaterThan(100)
      expect(frames[0]?.bytes).toBeGreaterThan(0)
    },
    90_000,
  )
})

describe('pipeline completo', () => {
  it.runIf(ffmpegDisponible)(
    'sonda, transcribe, comprende y contrasta',
    async () => {
      await ejecutar(VACAS)

      const asset = await h.db.withProject(VACAS, (sql) =>
        sql.one<{ id: string; duration_ms: number; has_audio: boolean; status: string }>(
          `select id, duration_ms, has_audio, status from assets`,
        ),
      )
      expect(asset.status).toBe('ready')
      expect(asset.has_audio).toBe(true)
      expect(asset.duration_ms).toBeGreaterThan(1000)

      const transcripcion = await h.db.withProject(VACAS, (sql) =>
        sql.one<{ language: string; cues: unknown[] }>(`select language, cues from transcripts`),
      )
      expect(transcripcion.language).toBe('es')
      expect(transcripcion.cues).toHaveLength(2)

      const analisis = await h.db.withProject(VACAS, (sql) =>
        sql.one<{ topics: string[]; moments: unknown[]; summary: string }>(
          `select topics, moments, summary from asset_analysis`,
        ),
      )
      expect(analisis.topics).toContain('ganadería')
      expect(analisis.moments).toHaveLength(1)
      expect(analisis.summary).toContain('lechera')
    },
    180_000,
  )

  /** El orden del pipeline es el orden del coste: lo gratis va primero. */
  it.runIf(ffmpegDisponible)(
    'la sonda no gasta y el modelo sí se registra',
    async () => {
      await ejecutar(VACAS)
      const costes = await h.db.withProject(VACAS, (sql) =>
        sql.query<{ category: string; provider: string; free: boolean }>(
          `select category, provider, free from cost_ledger order by at`,
        ),
      )
      expect(costes.some((c) => c.provider === 'ffmpeg-probe' && c.free)).toBe(true)
      expect(costes.some((c) => c.category === 'transcription')).toBe(true)
      expect(costes.some((c) => c.category === 'llm')).toBe(true)
      // Todo gratuito: ninguna línea con coste.
      expect(costes.every((c) => c.free)).toBe(true)
    },
    180_000,
  )

  /**
   * La decisión que sostiene coste y privacidad: al modelo le llega la
   * transcripción y un puñado de fotogramas, nunca el vídeo.
   */
  it.runIf(ffmpegDisponible)(
    'al modelo le llega el destilado, no el archivo',
    async () => {
      await ejecutar(VACAS)
      expect(mm.llamadas).toBe(1)
      const peticion = mm.ultimaPeticion!
      expect(peticion.text).toContain('Una vaca produce')
      expect((peticion.images ?? []).length).toBeGreaterThan(0)
      expect((peticion.images ?? []).length).toBeLessThanOrEqual(8)
      // El contenido externo va envuelto como dato, nunca en la instrucción.
      expect(peticion.system).not.toContain('Una vaca produce')
    },
    180_000,
  )

  it.runIf(ffmpegDisponible)(
    'el mismo archivo dos veces no se procesa dos veces',
    async () => {
      await ejecutar(VACAS)
      const primera = asr.llamadas
      await ejecutar(VACAS)

      const assets = await h.db.withProject(VACAS, (sql) => sql.query(`select 1 from assets`))
      expect(assets).toHaveLength(1)
      // La segunda pasada detecta el duplicado por checksum y no vuelve a
      // transcribir: transcribir es lo caro.
      expect(asr.llamadas).toBe(primera)
      expect(mm.llamadas).toBe(1)
    },
    240_000,
  )
})

describe('contraste con lo investigado', () => {
  it.runIf(ffmpegDisponible)(
    'avisa si el vídeo dice una cifra que no cuadra',
    async () => {
      // La base de conocimiento dice 2.100; el vídeo dice 1.400.
      await h.db.withProject(VACAS, async (sql) => {
        const k = await sql.one<{ id: string }>(
          `insert into knowledge_items (project_id, title) values ($1, $2) returning id`,
          [VACAS, 'Estudio sobre producción lechera'],
        )
        await sql.query(
          `insert into claims (project_id, knowledge_item_id, subject, predicate, object)
         values ($1,$2,$3,$4,$5)`,
          [VACAS, k.id, 'leche litros produce vaca', 'produce', '2100 litro'],
        )
      })

      await ejecutar(VACAS)

      const checks = await h.db.withProject(VACAS, (sql) =>
        sql.query<{ verdict: string; claim_text: string }>(
          `select verdict, claim_text from asset_factchecks`,
        ),
      )
      expect(checks.length).toBeGreaterThan(0)
      expect(checks.some((c) => c.verdict === 'contradicted')).toBe(true)

      const aviso = await h.db.withProject(VACAS, (sql) =>
        sql.maybeOne<{ severity: string }>(
          `select severity from events where kind = 'media.factcheck_failed'`,
        ),
      )
      expect(aviso?.severity).toBe('warn')
    },
    180_000,
  )

  it.runIf(ffmpegDisponible)(
    'sin nada investigado, la afirmación queda sin verificar',
    async () => {
      await ejecutar(VACAS)
      const checks = await h.db.withProject(VACAS, (sql) =>
        sql.query<{ verdict: string }>(`select verdict from asset_factchecks`),
      )
      expect(checks.every((c) => c.verdict === 'unverified')).toBe(true)
    },
    180_000,
  )
})

describe('degradación sin claves', () => {
  /**
   * Lo importante: sin proveedor de modelo el pipeline NO falla. La sonda y la
   * transcripción ya dejaron valor, y el paso que no puede hacerse lo dice.
   */
  it.runIf(ffmpegDisponible)(
    'sin multimodal, el run termina bien igualmente',
    async () => {
      mm = new FakeMultimodal('fake-mm', true, 'cloud', null, {
        ok: false,
        reason: 'falta GOOGLE_AI_API_KEY',
      })
      await ejecutar(VACAS)

      const run = await h.db.withProject(VACAS, (sql) =>
        sql.one<{ status: string }>(`select status from runs`),
      )
      expect(run.status).toBe('succeeded')

      // El activo y la transcripción sí están.
      expect(
        await h.db.withProject(VACAS, (sql) => sql.query(`select 1 from assets`)),
      ).toHaveLength(1)
      expect(
        await h.db.withProject(VACAS, (sql) => sql.query(`select 1 from transcripts`)),
      ).toHaveLength(1)
      expect(
        await h.db.withProject(VACAS, (sql) => sql.query(`select 1 from asset_analysis`)),
      ).toHaveLength(0)
    },
    180_000,
  )

  it.runIf(ffmpegDisponible)(
    'sin transcripción disponible, el paso falla con mensaje útil',
    async () => {
      asr = new FakeTranscription('fake-asr', true, 'cloud', null, {
        ok: false,
        reason: 'falta GROQ_API_KEY',
      })
      await ejecutar(VACAS)

      const paso = await h.db.withProject(VACAS, (sql) =>
        sql.maybeOne<{ status: string; error: { message: string } }>(
          `select status, error from run_steps where step_key = 'transcribe'`,
        ),
      )
      expect(paso?.status).toBe('failed')
      expect(paso?.error.message).toMatch(/GROQ_API_KEY|transcripción/i)
    },
    180_000,
  )
})

describe('aislamiento del material', () => {
  it.skipIf(!ffmpegDisponible)(
    'el agente Audio procesa con FFmpeg real, conserva el original y reutiliza la derivada',
    async () => {
      const path = join(workDir, 'voz-original.wav')
      await runFfmpeg(ffmpegBin!, [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=2',
        path,
      ])
      const body = await readFile(path)
      const asset = await h.db.withProject(VACAS, async (sql) => {
        const object = await guardarObjeto(sql, VACAS, {
          body,
          mimeType: 'audio/wav',
          carpeta: 'audio',
        })
        return sql.one<{ id: string }>(
          `insert into assets(project_id,kind,origin,storage_key,filename,bytes,checksum,status) values($1,'audio','upload',$2,'voz-original.wav',$3,$4,'ready') returning id`,
          [VACAS, object.key, body.length, Buffer.from(huellaDe(body), 'hex')],
        )
      })
      for (let i = 0; i < 2; i++) {
        await createRun(h.db, {
          projectId: VACAS,
          spec: AUDIO_WORKFLOW,
          input: { assetId: asset.id },
          trigger: { type: 'manual', detail: { origin: 'user' } },
        })
        await tick(deps(), { batch: 5, lanes: ['heavy', 'inline'] })
      }
      const assets = await h.db.withProject(VACAS, (sql) =>
        sql.query<{ source_asset_id: string | null; variant: string | null }>(
          'select source_asset_id,variant from assets',
        ),
      )
      expect(assets).toHaveLength(2)
      expect(assets.some((a) => a.source_asset_id === null)).toBe(true)
      expect(
        assets.some((a) => a.source_asset_id === asset.id && a.variant === 'audio:voz-v1'),
      ).toBe(true)
      expect(await h.db.withProject(OTRO, (sql) => sql.query('select id from assets'))).toEqual([])
      expect(
        await h.db.withProject(VACAS, (sql) => sql.query('select status from runs')),
      ).toMatchObject([{ status: 'succeeded' }, { status: 'succeeded' }])
    },
    60_000,
  )
  it.runIf(ffmpegDisponible)(
    'el vídeo de Vacas no lo ve Ropa infantil',
    async () => {
      await ejecutar(VACAS)
      expect(
        await h.db.withProject(VACAS, (sql) => sql.query(`select 1 from assets`)),
      ).toHaveLength(1)
      expect(await h.db.withProject(OTRO, (sql) => sql.query(`select 1 from assets`))).toHaveLength(
        0,
      )
      expect(
        await h.db.withProject(OTRO, (sql) => sql.query(`select 1 from transcripts`)),
      ).toHaveLength(0)
    },
    180_000,
  )
})
