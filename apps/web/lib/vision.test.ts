import { beforeAll, describe, expect, it } from 'vitest'
import {
  PROVEEDORES,
  activos,
  clasificar,
  cuentaDe,
  cuentaMayoritaria,
  esPequeno,
  ordenar,
  transcribirCapturas,
} from './vision'

/**
 * Leer capturas con modelos gratuitos es, sobre todo, saber qué hacer cuando no
 * responden. Estas pruebas sustituyen `fetch` para provocar cada fallo que se ha
 * visto en producción: saturación pasajera, cupo del minuto, cupo del día,
 * petición demasiado grande y modelos que se inventan la cuenta.
 *
 * Lo que se comprueba no es que lea bien —eso no se puede simular—, sino que no
 * se quede esperando a quien no va a contestar. El sexto análisis real tardó
 * minutos por tomar el cupo del día por pasajero, y eso es justo el escenario 5.
 */

let geminiFallos = 0
let geminiDiario = false
let geminiLecturas = 0
let inventada = -1
let llamadas: string[] = []

const r = (status: number, b: unknown) =>
  new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } })

const texto = (quien: string) =>
  r(200, {
    choices: [
      {
        message: {
          content: `PANTALLA: perfil de @real, leído por ${quien}. CIFRAS: ninguna`,
        },
      },
    ],
  })

const CUPO_DEL_DIA = [
  {
    error: {
      message:
        'You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://ai.google.dev',
      details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }],
    },
  },
]

beforeAll(() => {
  Object.assign(process.env, {
    GOOGLE_AI_API_KEY: 'g',
    CLOUDFLARE_ACCOUNT_ID: 'c',
    CLOUDFLARE_API_TOKEN: 'c',
  })
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const u = String(url)
    if (u.endsWith('/models')) {
      if (u.includes('googleapis')) return r(200, { data: [{ id: 'models/gemini-flash-latest' }] })
      return r(404, {})
    }
    const body = JSON.parse(String(init?.body)) as { max_tokens?: number }
    llamadas.push(`${u.split('/')[2]} max=${body.max_tokens}`)
    if (u.includes('googleapis')) {
      if (geminiDiario) return r(429, CUPO_DEL_DIA)
      if (geminiFallos-- > 0)
        return r(503, [
          { error: { message: 'The model is overloaded', details: [{ retryDelay: '1s' }] } },
        ])
      geminiLecturas++
      if (geminiLecturas === inventada)
        return r(200, {
          choices: [
            {
              message: {
                content: 'PANTALLA: perfil de @otra.cuenta, inventado. CIFRAS: 1,2 mil seguidores',
              },
            },
          ],
        })
      return texto('gemini')
    }
    if (u.includes('cloudflare')) return texto('cloudflare')
    return r(500, {})
  }) as typeof fetch
})

const img = { mime: 'image/png', base64: 'AAAA' }

describe('clasificar un fallo', () => {
  it('distingue clave, espera, modelo y tamaño', () => {
    expect(clasificar(401, '')).toBe('clave')
    expect(clasificar(503, '')).toBe('enfriar')
    expect(clasificar(429, 'rate limit per minute')).toBe('enfriar')
    expect(clasificar(404, '')).toBe('modelo')
    expect(clasificar(413, 'Request too large')).toBe('tokens')
  })

  /**
   * La distinción que costó minutos: el 429 del minuto se espera, el del día
   * descarta el modelo. El texto de Gemini es idéntico en los dos casos.
   */
  it('el cupo del día descarta el modelo y el del minuto no', () => {
    expect(clasificar(429, 'Quota GenerateRequestsPerDayPerProjectPerModel')).toBe('modelo')
    expect(clasificar(429, 'cupo diario agotado · 429 You exceeded your current quota')).toBe(
      'modelo',
    )
    // Con los números completos se ve que la petición CABÍA (592 < 1000), así
    // que el 429 es del minuto y se espera. Sin ellos, se toma por demasiado
    // grande: el clasificador compara las cifras, no busca una frase.
    expect(
      clasificar(429, 'output tokens per minute (OTPM): Limit 1000, Used 530, Requested 592'),
    ).toBe('enfriar')
  })

  /** 413 y 429 pueden traer el mismo texto: manda el código, no la frase. */
  it('una petición demasiado grande se recorta, no se espera', () => {
    expect(clasificar(413, 'Request too large (OTPM): Limit 1000, Used 0, Requested 1500')).toBe(
      'tokens',
    )
  })
})

describe('elegir modelo', () => {
  it('los modelos pequeños cuentan como respaldo', () => {
    expect(esPequeno('nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free')).toBe(true)
    expect(esPequeno('google/gemma-4-26b-a4b-it:free')).toBe(true)
    expect(esPequeno('@cf/google/gemma-3-12b-it')).toBe(true)
    expect(esPequeno('google/gemma-4-31b-it:free')).toBe(false)
    expect(esPequeno('@cf/meta/llama-4-scout-17b-16e-instruct')).toBe(false)
    expect(esPequeno('gemini-flash-lite-latest')).toBe(false)
  })

  it('ordena por preferencia y descarta lo que no lee imágenes', () => {
    const [gemini] = PROVEEDORES({})
    expect(
      gemini!.elegir!([
        { id: 'models/gemini-flash-latest' },
        { id: 'models/gemma-3-27b-it' },
        { id: 'models/gemini-2.5-flash-preview-tts' },
      ]),
    ).toEqual(['gemini-flash-latest', 'gemma-3-27b-it'])
    expect(ordenar(['b-2', 'b-10'], [/^b-/])).toEqual(['b-10', 'b-2'])
  })
})

describe('la cuenta que se ve en la captura', () => {
  it('se saca del texto leído', () => {
    expect(cuentaDe('PANTALLA:\nCuadrícula de la cuenta @Eden.RopaInfantil.\n\nCIFRAS: @x')).toBe(
      'eden.ropainfantil',
    )
    expect(cuentaDe('PANTALLA: una historia\nCIFRAS: ninguna')).toBeNull()
  })

  /** Sin mayoría clara no hay cuenta: dos contra dos no decide nada. */
  it('hace falta mayoría', () => {
    expect(cuentaMayoritaria(['a', 'a', 'b', null])).toBe('a')
    expect(cuentaMayoritaria(['a', 'b'])).toBeNull()
    expect(cuentaMayoritaria(['a', 'a', 'b', 'b'])).toBeNull()
  })
})

describe('quién lee', () => {
  it('Groq ya no está en la cadena de visión', () => {
    expect(PROVEEDORES({}).map((p) => p.nombre)).toEqual([
      'Gemini',
      'Mistral',
      'OpenRouter',
      'DeepSeek',
      'Cloudflare',
    ])
  })

  /**
   * El pestillo de gasto, en el lector: DeepSeek cuesta dinero, así que tener su
   * clave puesta no basta. Si esto se rompiera, una captura podría acabar
   * facturada sin que nadie lo hubiera autorizado.
   */
  it('el de pago no entra sin abrir el pestillo', () => {
    const env = { DEEPSEEK_API_KEY: 'x' }
    expect(activos(env).map((p) => p.nombre)).toEqual([])
    expect(activos({ ...env, ALLOW_PAID_MODELS: 'true' }).map((p) => p.nombre)).toEqual([
      'DeepSeek',
    ])
  })

  /** La pasarela no existe hasta que están las tres variables. */
  it('la pasarela entra solo completa', () => {
    const a = { AI_GATEWAY_BASE_URL: 'https://x.invalido/v1', AI_GATEWAY_API_KEY: 'k' }
    expect(PROVEEDORES(a).some((p) => p.nombre === 'pasarela')).toBe(false)
    const b = { ...a, AI_GATEWAY_VISION_MODELS: 'uno, dos', AI_GATEWAY_NAME: 'La pasarela' }
    const p = PROVEEDORES(b).find((x) => x.nombre === 'La pasarela')
    expect(p?.reserva).toEqual(['uno', 'dos'])
  })
})

describe('leer capturas de verdad', () => {
  it('si el primero está saturado se espera y lo lee él, no el respaldo', async () => {
    geminiFallos = 2
    llamadas = []
    const a = await transcribirCapturas([img, img, img], 60_000)
    expect(a.lecturas).toHaveLength(3)
    expect(a.lecturas.every((l) => l.confianza === 'alta')).toBe(true)
    expect(llamadas.some((l) => l.includes('cloudflare'))).toBe(false)
  })

  /** El respaldo lee, pero su lectura se marca para que el análisis dude de ella. */
  it('si no hay nadie fiable, el respaldo lee marcado como poco fiable', async () => {
    geminiFallos = 99
    const b = await transcribirCapturas([img], 60_000)
    expect(b.lecturas[0]?.confianza).toBe('baja')
  })

  /** Un modelo que se inventa la cuenta cuesta una relectura, no una mentira. */
  it('la lectura que no cuadra con las demás se relee', async () => {
    geminiFallos = 0
    geminiLecturas = 0
    inventada = 2
    const c = await transcribirCapturas([img, img, img], 60_000)
    expect(c.lecturas).toHaveLength(3)
    expect(c.lecturas.every((l) => l.texto.includes('@real'))).toBe(true)
    expect(c.fallos.some((f) => f.includes('se relee'))).toBe(true)
  })

  it('con la cuenta del enlace, la que sigue sin cuadrar se descarta', async () => {
    geminiLecturas = 0
    inventada = -1
    const d = await transcribirCapturas([img], 20_000, 'eden.ropainfantil')
    expect(d.lecturas).toHaveLength(0)
    expect(d.fallos.some((f) => f.includes('descartada'))).toBe(true)
  })

  /**
   * El escenario que motivó todo: agotado el cupo del día no se espera nada, el
   * motivo se cuenta sin los dos párrafos de enlaces que Gemini añade, y el
   * análisis siguiente ni le pregunta. Antes esperaba tres veces por modelo.
   */
  it('el cupo del día no se espera y se recuerda', async () => {
    geminiDiario = true
    llamadas = []
    const t = Date.now()
    const e = await transcribirCapturas([img], 20_000)
    expect(Date.now() - t).toBeLessThan(3_000)
    expect(
      e.fallos.some((f) => f.startsWith('Gemini/gemini-flash-latest: cupo diario agotado')),
    ).toBe(true)
    expect(e.fallos.some((f) => /more information/i.test(f))).toBe(false)
    llamadas = []
    await transcribirCapturas([img], 20_000)
    expect(llamadas.some((l) => l.includes('googleapis'))).toBe(false)
  })
})
