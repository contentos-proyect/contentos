import { randomBytes } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ProjectId } from '@contentos/core'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import type { StepContext } from '@contentos/engine'
import type {
  MediaStack,
  MultimodalProvider,
  MultimodalRequest,
  ProviderResult,
  QuotaStore,
} from '@contentos/media'
import {
  acentoDePaleta,
  agregarEstilos,
  createMediaEstilo,
  limpiarEstilo,
  type EstiloDeImagen,
} from './estilo'

let h: TestHarness
let P: ProjectId
let dir: string
let eventos: string[]

/** Un modelo de visión que contesta, por turno, lo que se le haya preparado. */
class VisionFalsa implements MultimodalProvider {
  readonly name = 'vision-falsa'
  readonly free = true
  readonly locality = 'cloud' as const
  readonly dailyLimit = null
  readonly maxImages = 8
  peticiones: MultimodalRequest[] = []
  constructor(private readonly respuestas: unknown[]) {}
  async isAvailable() {
    return { ok: true as const }
  }
  async analyze(req: MultimodalRequest): Promise<ProviderResult<string>> {
    const r = this.respuestas[this.peticiones.length % this.respuestas.length]
    this.peticiones.push(req)
    return {
      value: JSON.stringify(r),
      usage: {
        provider: this.name,
        locality: 'cloud',
        free: true,
        costCents: 0,
        units: 1,
        unitType: 'requests',
        elapsedMs: 1,
      },
    }
  }
}

const cuota = (): QuotaStore => ({
  usedToday: async () => ({ requests: 0 }),
  record: async () => {},
})

const media = (vision: MultimodalProvider | null) => ({
  stack: {
    probe: {} as MediaStack['probe'],
    transcription: [],
    multimodal: vision ? [vision] : [],
    imageGen: [],
    ocr: [],
    bancos: [],
    speech: [],
    allowPaid: false,
  } as MediaStack,
  workDir: dir,
  quota: cuota(),
})

function ctx(params: Record<string, unknown> = {}): StepContext {
  return {
    scope: { projectId: P, runId: null, actor: 'test' },
    db: { run: ((fn) => h.db.withProject(P, fn)) as StepContext['db']['run'] },
    input: {},
    outputs: {},
    params,
    emit: async (e: { kind: string }) => {
      eventos.push(e.kind)
    },
    spend: async () => {},
    logger: { log: () => {} },
    signal: new AbortController().signal,
  } as unknown as StepContext
}

async function imagenPropia(nombre: string, origin = 'upload'): Promise<string> {
  const ruta = join(dir, nombre)
  await writeFile(ruta, randomBytes(64))
  const [fila] = await h.db.withProject(P, (sql) =>
    sql.query<{ id: string }>(
      `insert into assets (project_id, kind, origin, path, filename, checksum, status)
       values ($1, 'image', $2, $3, $4, $5, 'ready') returning id`,
      [P, origin, ruta, nombre, randomBytes(16)],
    ),
  )
  return fila!.id
}

const estilo = (e: Partial<EstiloDeImagen>): EstiloDeImagen => ({
  paleta: [],
  composicion: '',
  fotografia: '',
  tipografia: '',
  tono: '',
  elementos: [],
  resumen: '',
  ...e,
})

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'contentos-estilo-'))
  h = await createTestDb()
  P = await h.createProject('estilo', 'Ropa')
}, 60_000)

afterAll(async () => {
  await h?.close()
  if (dir) await rm(dir, { recursive: true, force: true })
})

beforeEach(async () => {
  eventos = []
  await h.db.withSystem(async (s) => {
    for (const t of ['brand_style', 'asset_analysis', 'assets']) await s.query(`delete from ${t}`)
  })
})

describe('lo que el modelo devuelve', () => {
  it('se limpia: colores en #RRGGBB, sin repetidos, elementos en minúscula', () => {
    expect(
      limpiarEstilo({
        paleta: ['#abc', 'F5E6D3', 'no es un color', '#AABBCC'],
        elementos: ['Madera', 'madera', ''],
        tono: '  cálido   y   suave ',
      }),
    ).toEqual(
      estilo({ paleta: ['#AABBCC', '#F5E6D3'], elementos: ['madera'], tono: 'cálido y suave' }),
    )
  })
})

describe('el estilo de la marca', () => {
  it('cuenta colores parecidos como uno y toma las palabras de la imagen más típica', () => {
    const marca = agregarEstilos([
      // La más nueva, pero la menos típica: ni su color ni su elemento se repiten.
      estilo({ paleta: ['#112233'], elementos: ['neón'], fotografia: 'flash duro' }),
      estilo({
        paleta: ['#F5E6D3', '#C0506A'],
        elementos: ['madera', 'lino'],
        fotografia: 'luz natural',
        tono: 'cálido',
      }),
      estilo({ paleta: ['#F4E5D2', '#C1516B'], elementos: ['madera'], fotografia: 'luz de tarde' }),
    ])!
    expect(marca.paleta.slice(0, 2)).toEqual(['#F5E6D3', '#C0506A'])
    expect(marca.elementos[0]).toBe('madera')
    expect(marca.fotografia).toBe('luz natural')
    expect(marca.resumen).toMatch(/^luz natural; tono cálido; paleta #F5E6D3, #C0506A/)
    expect(marca.muestras).toBe(3)
  })

  it('el acento es el primer color con color: ni el fondo casi blanco ni el negro', () => {
    expect(acentoDePaleta(['#F5E6D3', '#111111', '#C0506A'])).toBe('#C0506A')
    expect(acentoDePaleta(['#FFFFFF', '#000000'])).toBeUndefined()
  })
})

describe('media.style', () => {
  it('mira las imágenes propias pendientes, una vez, y deja el estilo de la marca', async () => {
    await imagenPropia('a.jpg')
    await imagenPropia('b.png', 'drive')
    const vision = new VisionFalsa([
      { paleta: ['#F5E6D3', '#C0506A'], elementos: ['madera'], fotografia: 'luz natural' },
      { paleta: ['#F4E5D2'], elementos: ['madera', 'lino'], fotografia: 'luz de tarde' },
    ])

    const r = (await createMediaEstilo(media(vision))(ctx())) as {
      analizadas: number
      muestras: number
      paleta: string[]
    }
    expect(r.analizadas).toBe(2)
    expect(r.muestras).toBe(2)
    expect(r.paleta[0]).toBe('#F5E6D3')
    expect(vision.peticiones.map((p) => p.images?.[0]?.mimeType).sort()).toEqual([
      'image/jpeg',
      'image/png',
    ])
    expect(eventos).toEqual(['brand.style_learned'])

    const [fila] = await h.db.withProject(P, (sql) =>
      sql.query<{ muestras: number }>(`select muestras from brand_style`),
    )
    expect(fila?.muestras).toBe(2)

    // La siguiente vuelta no vuelve a pagar por las mismas imágenes.
    const otra = (await createMediaEstilo(media(vision))(ctx())) as { motivo: string }
    expect(otra.motivo).toMatch(/no hay imágenes propias sin mirar/)
    expect(vision.peticiones).toHaveLength(2)
  })

  it('las imágenes generadas no enseñan el estilo: serían el sistema copiándose a sí mismo', async () => {
    await imagenPropia('generada.jpg', 'generated')
    const r = (await createMediaEstilo(media(new VisionFalsa([{}])))(ctx())) as {
      motivo: string
    }
    expect(r.motivo).toMatch(/no hay imágenes propias sin mirar/)
  })

  it('sin modelo de visión lo dice y no toca nada', async () => {
    await imagenPropia('a.jpg')
    const r = (await createMediaEstilo(media(null))(ctx())) as { motivo: string }
    expect(r.motivo).toMatch(/GOOGLE_AI_API_KEY/)
    const sinMotor = (await createMediaEstilo()(ctx())) as { motivo: string }
    expect(sinMotor.motivo).toMatch(/sin motor de medios/)
  })
})
