import { afterEach, describe, expect, it, vi } from 'vitest'
import { CloudflareSpeech, trocearParaVoz } from './cloudflare'

const CREDENCIALES = { accountId: 'cuenta', apiToken: 'token-de-prueba' }

afterEach(() => vi.unstubAllGlobals())

/** Un fetch que contesta audio binario y apunta qué se le pidió. */
function fetchDeAudio(bytesPorPeticion: number) {
  const peticiones: { url: string; cuerpo: Record<string, unknown> }[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      peticiones.push({ url, cuerpo: JSON.parse(String(init.body)) })
      return new Response(new Uint8Array(bytesPorPeticion), {
        status: 200,
        headers: { 'content-type': 'audio/mpeg' },
      })
    }),
  )
  return peticiones
}

describe('trocear el texto para la voz', () => {
  it('un texto corto va entero, sin espacios de más', () => {
    expect(trocearParaVoz('  Hola,   ¿qué tal?\n Sigue así.  ')).toEqual([
      'Hola, ¿qué tal? Sigue así.',
    ])
  })

  it('no pierde letras ni los signos de apertura', () => {
    // La «s» es la letra que se comería una expresión sin su barra (`/s+/`).
    const texto = 'Las vacas pastan. ¿Sabías esto? ¡Es así!'
    expect(trocearParaVoz(texto, 20).join(' ')).toBe(texto)
  })

  it('corta por frases sin pasarse del tope', () => {
    const frase = 'Una frase de prueba con varias palabras. '
    const trozos = trocearParaVoz(frase.repeat(10), 100)
    expect(trozos.length).toBeGreaterThan(1)
    for (const t of trozos) {
      expect(t.length).toBeLessThanOrEqual(100)
      expect(t.endsWith('.')).toBe(true)
    }
    expect(trozos.join(' ')).toBe(frase.repeat(10).trim())
  })

  it('una frase más larga que el tope se parte por palabras, nunca a media palabra', () => {
    const larga = Array.from({ length: 40 }, (_, i) => `palabra${i}`).join(' ')
    const trozos = trocearParaVoz(larga, 50)
    for (const t of trozos) expect(t.length).toBeLessThanOrEqual(50)
    expect(trozos.join(' ')).toBe(larga)
  })

  it('sin texto no hay trozos', () => {
    expect(trocearParaVoz('   ')).toEqual([])
  })
})

describe('voz de Cloudflare', () => {
  it('sin credenciales no se ofrece', async () => {
    const r = await new CloudflareSpeech({}).isAvailable()
    expect(r.ok).toBe(false)
    expect(r.reason).toMatch(/CLOUDFLARE_ACCOUNT_ID/)
  })

  it('Aura pide MP3 a tasa fija y la duración sale de los bytes', async () => {
    const peticiones = fetchDeAudio(6000)
    const voz = new CloudflareSpeech({ ...CREDENCIALES, voice: 'aquila' })

    const r = await voz.synthesize({ text: 'Hola, esto es una prueba.' })

    expect(peticiones).toHaveLength(1)
    expect(peticiones[0]!.url).toContain('@cf/deepgram/aura-2-es')
    expect(peticiones[0]!.cuerpo).toMatchObject({
      text: 'Hola, esto es una prueba.',
      encoding: 'mp3',
      bit_rate: 48_000,
      speaker: 'aquila',
    })
    expect(r.value.mimeType).toBe('audio/mpeg')
    // 6000 bytes × 8 bits / 48 000 bit/s = 1 s.
    expect(r.value.durationMs).toBe(1000)
    expect(r.usage.free).toBe(true)
  })

  it('la voz de la petición manda sobre la de la configuración', async () => {
    const peticiones = fetchDeAudio(100)
    await new CloudflareSpeech({ ...CREDENCIALES, voice: 'aquila' }).synthesize({
      text: 'Hola.',
      voice: 'celeste',
    })
    expect(peticiones[0]!.cuerpo['speaker']).toBe('celeste')
  })

  it('un guion largo va en varias peticiones y el audio se junta', async () => {
    const peticiones = fetchDeAudio(4800)
    const texto = 'Una frase bastante normal para narrar. '.repeat(80)

    const r = await new CloudflareSpeech(CREDENCIALES).synthesize({ text: texto })

    expect(peticiones.length).toBeGreaterThan(1)
    expect(r.value.bytes.byteLength).toBe(4800 * peticiones.length)
    expect(r.value.durationMs).toBe(800 * peticiones.length)
    expect(r.usage.units).toBe(peticiones.length)
  })

  it('MeloTTS contesta en JSON con base64, y su duración no se adivina', async () => {
    const audio = Buffer.from('audio-de-mentira')
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ success: true, result: { audio: audio.toString('base64') } }),
            {
              status: 200,
              headers: { 'content-type': 'application/json' },
            },
          ),
      ),
    )
    const r = await new CloudflareSpeech({
      ...CREDENCIALES,
      speechModel: '@cf/myshell-ai/melotts',
    }).synthesize({ text: 'Hola.' })

    expect(Buffer.from(r.value.bytes).toString()).toBe('audio-de-mentira')
    expect(r.value.durationMs).toBeNull()
  })

  it('la bolsa agotada se nota como límite, no como fallo cualquiera', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 429 })),
    )
    await expect(
      new CloudflareSpeech(CREDENCIALES).synthesize({ text: 'Hola.' }),
    ).rejects.toMatchObject({
      class: 'rate_limited',
    })
  })
})
