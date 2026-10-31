import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ContentOsError } from '@contentos/core'
import { chooseProvider } from '../ports'
import { buildMediaStack } from '../factory'
import {
  creditosDeElevenLabs,
  ElevenLabsSpeech,
  esVozElevenLabs,
  proveedoresDeLaVoz,
  vocesDeElevenLabs,
} from './elevenlabs'

afterEach(() => vi.unstubAllGlobals())

const VOCES = {
  voices: [
    { voice_id: 'ingles0001', name: 'Rachel', category: 'premade' },
    {
      voice_id: 'espanol0002',
      name: 'Lucía',
      category: 'premade',
      verified_languages: [{ language: 'es' }],
    },
  ],
}

function simular(audio = 16_000) {
  const peticiones: { url: string; init: RequestInit }[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      peticiones.push({ url, init })
      if (url.includes('/v2/voices')) return new Response(JSON.stringify(VOCES), { status: 200 })
      return new Response(new Uint8Array(audio), { status: 200 })
    }),
  )
  return peticiones
}

function falla(status: number, cuerpo: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(cuerpo), { status })),
  )
}

const clase = async (p: Promise<unknown>) =>
  (await p.then(
    () => {
      throw new Error('no falló')
    },
    (e) => e,
  )) as ContentOsError

describe('la voz de ElevenLabs', () => {
  it('narra con la voz pedida, en MP3 estándar, y la duración sale de los bytes', async () => {
    const peticiones = simular()
    const r = await new ElevenLabsSpeech({ apiKey: 'clave' }).synthesize({
      text: 'Hola, soy tu voz.',
      voice: 'eleven:espanol0002',
    })
    expect(peticiones[0]!.url).toBe(
      'https://api.elevenlabs.io/v1/text-to-speech/espanol0002?output_format=mp3_44100_128',
    )
    expect(new Headers(peticiones[0]!.init.headers).get('xi-api-key')).toBe('clave')
    expect(JSON.parse(String(peticiones[0]!.init.body))).toEqual({
      text: 'Hola, soy tu voz.',
      model_id: 'eleven_multilingual_v2',
    })
    expect(r.value.durationMs).toBe(1000)
    expect(r.usage.free).toBe(false)
    expect(r.usage.costCents).toBeCloseTo(0.34)
  })

  it('un nombre de Aura no es una voz suya: usa una de la cuenta, en español si hay', async () => {
    const peticiones = simular()
    const voz = new ElevenLabsSpeech({ apiKey: 'clave' })
    await voz.synthesize({ text: 'Uno.', voice: 'aquila' })
    await voz.synthesize({ text: 'Dos.' })
    expect(peticiones.filter((p) => p.url.includes('/v2/voices'))).toHaveLength(1)
    expect(peticiones.filter((p) => p.url.includes('espanol0002'))).toHaveLength(2)
  })

  it('los errores se clasifican: sin créditos, clave mala o caída', async () => {
    const voz = new ElevenLabsSpeech({ apiKey: 'clave', voice: 'eleven:espanol0002' })
    falla(401, { detail: { status: 'quota_exceeded', message: 'over quota' } })
    const sinCredito = await clase(voz.synthesize({ text: 'Hola.' }))
    expect(sinCredito.class).toBe('rate_limited')
    expect(sinCredito.message).toMatch(/sin créditos/)

    falla(401, { detail: { status: 'invalid_api_key' } })
    expect((await clase(voz.synthesize({ text: 'Hola.' }))).class).toBe('needs_auth')

    falla(503, { detail: 'caído' })
    expect((await clase(voz.synthesize({ text: 'Hola.' }))).class).toBe('retryable')

    falla(422, { detail: 'texto inválido' })
    expect((await clase(voz.synthesize({ text: 'Hola.' }))).class).toBe('terminal')
  })

  it('un error jamás lleva la clave dentro', async () => {
    falla(401, { detail: { status: 'invalid_api_key' } })
    const e = await clase(
      new ElevenLabsSpeech({ apiKey: 'CLAVE-SECRETA' }).synthesize({ text: 'a' }),
    )
    expect(JSON.stringify(e)).not.toContain('CLAVE-SECRETA')
    expect(e.message).not.toContain('CLAVE-SECRETA')
  })

  it('sin clave no está disponible', async () => {
    expect((await new ElevenLabsSpeech({}).isAvailable()).ok).toBe(false)
  })
})

describe('las consultas de la cuenta', () => {
  it('lista las voces con prefijo y las de español primero', async () => {
    simular()
    expect((await vocesDeElevenLabs('clave')).map((v) => v.id)).toEqual([
      'eleven:espanol0002',
      'eleven:ingles0001',
    ])
  })

  it('traduce los créditos del mes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              character_count: 900,
              character_limit: 30_000,
              next_character_count_reset_unix: 1_800_000_000,
              tier: 'starter',
            }),
            { status: 200 },
          ),
      ),
    )
    expect(await creditosDeElevenLabs('clave')).toEqual({
      usados: 900,
      limite: 30_000,
      renuevaEl: '2027-01-15T08:00:00.000Z',
      plan: 'starter',
    })
  })
})

describe('quién habla', () => {
  const CON_ELEVEN = {
    ELEVENLABS_API_KEY: 'clave',
    CLOUDFLARE_ACCOUNT_ID: 'c',
    CLOUDFLARE_API_TOKEN: 't',
  }

  it('sin ALLOW_PAID_VOICE, tener la clave no gasta: sigue hablando Aura', async () => {
    const stack = buildMediaStack(CON_ELEVEN)
    expect(stack.allowPaidVoice).toBe(false)
    const e = await chooseProvider(stack.speech, { allowPaid: stack.allowPaidVoice ?? false })
    expect(e?.provider.name).toBe('cloudflare-aura')
  })

  it('activada, ElevenLabs va primero aunque Aura sea gratis, y Aura queda de respaldo', async () => {
    const stack = buildMediaStack({ ...CON_ELEVEN, ALLOW_PAID_VOICE: 'true' })
    const politica = { allowPaid: true, respetarOrden: true }
    const e = await chooseProvider(stack.speech, politica)
    expect(e?.provider.name).toBe('elevenlabs')
    const resto = stack.speech.filter((p) => p.name !== 'elevenlabs')
    expect((await chooseProvider(resto, politica))?.provider.name).toBe('cloudflare-aura')
  })

  it('sin respetar el orden, lo gratis sigue por delante de lo de pago', async () => {
    const stack = buildMediaStack({ ...CON_ELEVEN, ALLOW_PAID_VOICE: 'true' })
    const e = await chooseProvider(stack.speech, { allowPaid: true })
    expect(e?.provider.name).toBe('cloudflare-aura')
  })

  it('una voz concreta solo la dice su proveedor', () => {
    const ps = [{ name: 'elevenlabs' }, { name: 'cloudflare-aura' }, { name: 'cloudflare-melotts' }]
    expect(proveedoresDeLaVoz(ps, 'eleven:espanol0002')).toEqual([{ name: 'elevenlabs' }])
    expect(proveedoresDeLaVoz(ps, 'aquila')).toEqual([{ name: 'cloudflare-aura' }])
    expect(esVozElevenLabs('eleven:../../x')).toBe(false)
  })
})
