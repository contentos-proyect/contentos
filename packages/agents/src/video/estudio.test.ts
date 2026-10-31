import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import { createRunBatch, tick, retryStudioRun } from '@contentos/engine'
import type { ProjectId } from '@contentos/core'
import { defaultRemotionPaths, RemotionRenderer, type VideoRenderer } from '@contentos/video'
import { createRegistry } from '../builtin'
import { entenderOrden } from '../gino/orden'
import { necesitaConfirmacion } from '../gino/catalogo'
import {
  ESTUDIO_WORKFLOW,
  separarEncargos,
  validarEncargoVideo,
  type EncargoVideo,
} from './estudio'

const base: EncargoVideo = {
  texto: 'Cuida tus prendas.\nSigue su etiqueta y lávalas con suavidad.',
  modo: 'guion',
  durationS: 15,
  estilo: 'claro',
  voz: false,
  subtitulos: false,
  musica: false,
  material: 'texto',
  formato: '9:16',
  plataformas: [],
}
let h: TestHarness
let p: ProjectId
let otro: ProjectId
beforeAll(async () => {
  h = await createTestDb()
  p = await h.createProject('estudio')
  otro = await h.createProject('otro-estudio')
}, 60_000)
afterAll(async () => h?.close())
beforeEach(async () => {
  await h.db.withSystem(async (sql) => {
    for (const t of [
      'dead_letters',
      'jobs',
      'video_renders',
      'video_edls',
      'scripts',
      'content_ideas',
      'runs',
      'events',
    ])
      await sql.query(`delete from ${t}`)
  })
})
const item = (input = base, key = 'studio:test', projectId = p) => ({
  projectId,
  spec: ESTUDIO_WORKFLOW,
  trigger: { type: 'manual' as const, detail: { origin: 'user' } },
  input,
  idempotencyKey: key,
})
describe('entrada del estudio', () => {
  it('separa temas y conserva las líneas del guion', () => {
    expect(separarEncargos('Uno\nDos', 'tema')).toEqual(['Uno', 'Dos'])
    expect(separarEncargos('Gancho\nCuerpo\n---\nOtro\nCuerpo', 'guion')).toHaveLength(2)
  })
  it('rechaza lotes vacíos, repetidos o superiores a cinco', () => {
    for (const t of ['', 'a\na', 'a\nb\nc\nd\ne\nf'])
      expect(() => separarEncargos(t, 'tema')).toThrow()
  })
  it.each([
    { durationS: NaN },
    { durationS: 0 },
    { durationS: 900 },
    { modo: 'publicar' },
    { voz: 'http://interno' },
    { voz: 'eleven:../../fuera' },
    { estilo: 'inventado' },
    { material: 'internet' },
    { formato: '99:99' },
    { musica: 'true' },
    { plataformas: ['ftp'] },
    { texto: 'mi contraseña: tokenPrivadoEjemplo123' },
  ])('rechaza opciones manipuladas %j', (c) => {
    expect(() => validarEncargoVideo({ ...base, ...c })).toThrow()
  })
  it('acepta una voz de ElevenLabs de la cuenta', () => {
    expect(validarEncargoVideo({ ...base, voz: 'eleven:21m00Tcm4TlvDq8ikWAM' }).voz).toBe(
      'eleven:21m00Tcm4TlvDq8ikWAM',
    )
  })
  it('GINO propone un lote literal y exige confirmar; no publica', () => {
    const orden = entenderOrden('crea vídeos: ropa infantil; cuidado de prendas', {
      proyectos: [{ slug: 'estudio', name: 'Estudio' }],
      proyectoActual: 'estudio',
    })
    expect(orden.pasos).toEqual([
      { tipo: 'crear_videos', args: { temas: ['ropa infantil', 'cuidado de prendas'] } },
    ])
    expect(necesitaConfirmacion(orden)).toBe(true)
  })
  it('una pregunta o negación no se convierte en un encargo de estudio', () => {
    for (const texto of ['¿puedes crear vídeos?', 'no crees un vídeo sobre ropa'])
      expect(
        entenderOrden(texto, { proyectos: [] }).pasos.some((s) => s.tipo === 'crear_videos'),
      ).toBe(false)
  })
})
describe('persistencia, aislamiento y recuperación', () => {
  it('enviar dos veces devuelve los mismos IDs; no duplica pasos ni trabajos', async () => {
    const a = await createRunBatch(h.db, [
      item(),
      item({ ...base, texto: 'Otro gancho\nOtro cuerpo' }, 'studio:2'),
    ])
    const b = await createRunBatch(h.db, [
      item(),
      item({ ...base, texto: 'Otro gancho\nOtro cuerpo' }, 'studio:2'),
    ])
    expect(a).toEqual(b)
    const filas = await h.db.withProject(p, (sql) => sql.query('select id from runs'))
    expect(filas).toHaveLength(2)
  })
  it('una clave enviada con otro texto se rechaza sin crear el resto del lote', async () => {
    await createRunBatch(h.db, [item()])
    await expect(
      createRunBatch(h.db, [item({ ...base, texto: 'Texto cambiado' }), item(base, 'studio:new')]),
    ).rejects.toThrow('otras opciones')
    expect(await h.db.withProject(p, (sql) => sql.query('select id from runs'))).toHaveLength(1)
  })
  it('mismo token en otro proyecto no revela ni reutiliza sus encargos', async () => {
    const a = await createRunBatch(h.db, [item()])
    const b = await createRunBatch(h.db, [item(base, 'studio:test', otro)])
    expect(a).not.toEqual(b)
    expect(await retryStudioRun(h.db, otro, a[0]!)).toBe(false)
  })
  it('rechaza proyecto pausado y lotes mezclados', async () => {
    await expect(createRunBatch(h.db, [item(), item(base, 'studio:b', otro)])).rejects.toThrow()
    await h.db.withSystem((sql) =>
      sql.query("update projects set status='paused' where id=$1", [p]),
    )
    await expect(createRunBatch(h.db, [item()])).rejects.toThrow('Reanuda')
    await h.db.withSystem((sql) =>
      sql.query("update projects set status='active' where id=$1", [p]),
    )
  })
  it('limita a veinte encargos activos y permite reenviar uno existente', async () => {
    for (let i = 0; i < 4; i++)
      await createRunBatch(
        h.db,
        Array.from({ length: 5 }, (_, j) => item(base, `limit:${i}:${j}`)),
      )
    await expect(createRunBatch(h.db, [item()])).rejects.toThrow('veinte')
    await expect(createRunBatch(h.db, [item(base, 'limit:0:0')])).resolves.toHaveLength(1)
  })
  it('un tema sin evidencia falla explícitamente sin reutilizar un guion antiguo', async () => {
    const [id] = await createRunBatch(h.db, [
      item({ ...base, modo: 'tema', texto: 'Tema sin hallazgos' }),
    ])
    await tick(
      { db: h.db, registry: createRegistry({ content: {} }), worker: 'studio-test' },
      { batch: 5, budgetMs: 10000 },
    )
    const run = await h.db.withProject(p, (sql) =>
      sql.one<{ status: string }>('select status from runs where id=$1', [id]),
    )
    expect(run.status).toBe('failed')
    expect(await h.db.withProject(p, (sql) => sql.query('select id from scripts'))).toHaveLength(0)
    expect(await retryStudioRun(h.db, p, id!)).toBe(true)
  })
  it('un guion propio se guarda una sola vez y omitir destinos no crea textos', async () => {
    const [id] = await createRunBatch(h.db, [item()])
    const registry = createRegistry({ content: {} })
    await tick({ db: h.db, registry, worker: 'studio-test' }, { batch: 3, budgetMs: 10000 })
    const scripts = await h.db.withProject(p, (sql) =>
      sql.query<{ run_id: string }>('select run_id from scripts'),
    )
    expect(scripts).toEqual([{ run_id: id }])
    expect(
      await h.db.withProject(p, (sql) => sql.query('select id from social_copy')),
    ).toHaveLength(0)
  })
  it('las cifras sin respaldo de un guion propio no llegan al montaje', async () => {
    await createRunBatch(h.db, [
      item({ ...base, texto: 'Tenemos un descuento del 45 por ciento.\nCompra ahora.' }),
    ])
    await tick(
      { db: h.db, registry: createRegistry({ content: {} }), worker: 'studio-test' },
      { batch: 3, budgetMs: 10000 },
    )
    expect(await h.db.withProject(p, (sql) => sql.query('select id from scripts'))).toHaveLength(0)
  })
  it('conserva el guion al recuperar el montaje y limita a tres recuperaciones', async () => {
    const [id] = await createRunBatch(h.db, [item({ ...base, musica: true })])
    const registry = createRegistry({
      content: {},
      video: { renderers: [], outDir: tmpdir(), publicDir: tmpdir(), workDir: tmpdir() },
    })
    for (let intento = 0; intento < 4; intento++) {
      await tick({ db: h.db, registry, worker: 'studio-retry' }, { batch: 12, budgetMs: 10000 })
      // El error de configuración no admite reintentos automáticos.
      expect(await h.db.withProject(p, (sql) => sql.query('select id from scripts'))).toHaveLength(
        1,
      )
      const guion = await h.db.withProject(p, (sql) =>
        sql.one<{ status: string }>(
          'select status from run_steps where run_id=$1 and step_key=$2',
          [id, 'guion'],
        ),
      )
      expect(guion.status).toBe('succeeded')
      expect(await retryStudioRun(h.db, p, id!)).toBe(intento < 3)
    }
  })
  it('no sustituye la voz solicitada ni genera un montaje silencioso como éxito', async () => {
    const [id] = await createRunBatch(h.db, [item({ ...base, voz: 'aquila' })])
    await tick(
      {
        db: h.db,
        registry: createRegistry({
          content: {},
          video: { renderers: [], outDir: tmpdir(), publicDir: tmpdir(), workDir: tmpdir() },
        }),
        worker: 'studio-voice',
      },
      { batch: 12, budgetMs: 10000 },
    )
    const fallo = await h.db.withProject(p, (sql) =>
      sql.one<{ error: { message: string } }>(
        'select error from run_steps where run_id=$1 and step_key=$2',
        [id, 'video'],
      ),
    )
    expect(fallo.error.message).toContain('Cloudflare')
    expect(await h.db.withProject(p, (sql) => sql.query('select id from video_edls'))).toHaveLength(
      0,
    )
  })
})

describe.skipIf(process.env['CI'] === 'true' || process.env['CI'] === '1')(
  'archivo real, sin proveedores ni gasto',
  () => {
    it('rechaza un falso MP4 aunque el renderizador diga que terminó', async () => {
      const carpeta = await mkdtemp(join(tmpdir(), 'contentos-studio-corrupto-'))
      try {
        const renderer: VideoRenderer = {
          name: 'render-invalido-de-prueba',
          capabilities: {
            animatedText: true,
            highlightedCaptions: true,
            compositing: true,
            kenBurns: true,
            audioDucking: true,
            resumable: false,
          },
          isAvailable: async () => ({ ok: true, version: 'prueba' }),
          render: async (req) => {
            await writeFile(req.outputPath, 'no es un mp4')
            return {
              outputPath: req.outputPath,
              bytes: 12,
              width: 1080,
              height: 1920,
              durationMs: req.edl.durationMs,
              elapsedMs: 1,
              renderer: 'render-invalido-de-prueba',
              engineVersion: 'prueba',
              costCents: 0,
            }
          },
        }
        const registry = createRegistry({
          content: {},
          video: { renderers: [renderer], outDir: carpeta, publicDir: carpeta, workDir: carpeta },
        })
        const [id] = await createRunBatch(h.db, [item()])
        for (let i = 0; i < 8; i++)
          await tick(
            { db: h.db, registry, worker: 'studio-corrupto' },
            { batch: 2, lanes: ['inline', 'heavy'], budgetMs: 10000 },
          )
        const revision = await h.db.withProject(p, (sql) =>
          sql.one<{ status: string; output: unknown }>(
            'select status,output from run_steps where run_id=$1 and step_key=$2',
            [id, 'revision'],
          ),
        )
        expect(revision.status).toBe('failed')
        expect(revision.output).toBeNull()
      } finally {
        await rm(carpeta, { recursive: true, force: true })
      }
    }, 30000)
    it('monta, guarda, decodifica y verifica un MP4 del encargo', async () => {
      const carpeta = await mkdtemp(join(tmpdir(), 'contentos-studio-test-'))
      try {
        const paths = await defaultRemotionPaths()
        const real = new RemotionRenderer({ ...paths, publicDir: carpeta })
        const renderer: VideoRenderer = {
          name: real.name,
          capabilities: real.capabilities,
          isAvailable: () => real.isAvailable(),
          render: (req) => real.render({ ...req, scale: 0.25 }),
        }
        const registry = createRegistry({
          content: {},
          video: { renderers: [renderer], outDir: carpeta, publicDir: carpeta, workDir: carpeta },
        })
        const [id] = await createRunBatch(h.db, [item()])
        for (let i = 0; i < 8; i++)
          await tick(
            { db: h.db, registry, worker: 'studio-real' },
            { batch: 2, lanes: ['inline', 'heavy'], budgetMs: 180000 },
          )
        const steps = await h.db.withProject(p, (sql) =>
          sql.query<{
            step_key: string
            status: string
            error: unknown
            output: { verificado?: boolean }
          }>('select step_key,status,error,output from run_steps where run_id=$1', [id]),
        )
        expect(
          steps.filter((s) => s.status === 'failed'),
          JSON.stringify(steps),
        ).toEqual([])
        expect(steps.find((s) => s.step_key === 'revision')?.output.verificado).toBe(true)
        const run = await h.db.withProject(p, (sql) =>
          sql.one<{ status: string }>('select status from runs where id=$1', [id]),
        )
        expect(run.status).toBe('succeeded')
        expect(
          await h.db.withProject(p, (sql) => sql.query('select id from publications')),
        ).toHaveLength(0)
      } finally {
        await rm(carpeta, { recursive: true, force: true })
      }
    }, 240000)
  },
)
