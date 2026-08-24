import { describe, expect, it } from 'vitest'
import {
  chooseProvider,
  quotaKeyOf,
  type Availability,
  type ProviderMeta,
  type QuotaStore,
} from './ports'
import { GeminiMultimodal, GeminiOcr } from './providers/gemini'
import { CloudflareImageGen, CloudflareTranscription } from './providers/cloudflare'

interface Fake extends ProviderMeta {
  isAvailable(): Promise<Availability>
  maxBytes: number
}

const fake = (
  name: string,
  over: Partial<Fake> & { ok?: boolean; reason?: string } = {},
): Fake => ({
  name,
  free: over.free ?? true,
  locality: over.locality ?? 'cloud',
  dailyLimit: over.dailyLimit ?? null,
  ...(over.quotaKey ? { quotaKey: over.quotaKey } : {}),
  maxBytes: over.maxBytes ?? 25_000_000,
  isAvailable: async () =>
    over.ok === false ? { ok: false, reason: over.reason ?? 'sin credencial' } : { ok: true },
})

const cuotaCon = (usos: Record<string, number>): QuotaStore => ({
  usedToday: async (p) => ({ requests: usos[p] ?? 0 }),
  record: async () => undefined,
})

const acepta = (p: Fake, bytes: number) => bytes <= p.maxBytes

describe('el pestillo del dinero', () => {
  /** La propiedad de seguridad que protege el coste cero. */
  it('un proveedor de pago no se usa aunque sea el único disponible', async () => {
    const c = await chooseProvider([fake('caro', { free: false })], { allowPaid: false })
    expect(c).toBeNull()
  })

  it('con el pestillo abierto sí entra', async () => {
    const c = await chooseProvider([fake('caro', { free: false })], { allowPaid: true })
    expect(c?.provider.name).toBe('caro')
  })

  it('gratis va siempre antes que de pago, aunque el de pago esté permitido', async () => {
    const c = await chooseProvider([fake('caro', { free: false }), fake('gratis')], {
      allowPaid: true,
    })
    expect(c?.provider.name).toBe('gratis')
  })
})

describe('privacidad', () => {
  /**
   * Material propio sin publicar puede merecer no salir de la máquina aunque
   * sea más lento. Es una decisión por proyecto, no una preferencia global.
   */
  it('exigir proceso local descarta todo lo de nube', async () => {
    const c = await chooseProvider([fake('nube'), fake('local', { locality: 'local' })], {
      allowPaid: false,
      requireLocal: true,
    })
    expect(c?.provider.name).toBe('local')
  })

  it('si se exige local y no hay ninguno local, no se elige nada', async () => {
    const c = await chooseProvider([fake('nube')], { allowPaid: false, requireLocal: true })
    expect(c).toBeNull()
  })

  it('sin exigirlo, la nube es perfectamente válida', async () => {
    const c = await chooseProvider([fake('nube')], { allowPaid: false })
    expect(c?.provider.name).toBe('nube')
  })
})

describe('disponibilidad y cuota', () => {
  it('salta los que no tienen credencial', async () => {
    const c = await chooseProvider([fake('sinclave', { ok: false }), fake('conclave')], {
      allowPaid: false,
    })
    expect(c?.provider.name).toBe('conclave')
  })

  /** Ofrecer un proveedor con la cuota agotada garantiza un 429 por respuesta. */
  it('salta los que ya agotaron su día', async () => {
    const c = await chooseProvider(
      [fake('agotado', { dailyLimit: 100 }), fake('fresco')],
      { allowPaid: false },
      cuotaCon({ agotado: 100 }),
    )
    expect(c?.provider.name).toBe('fresco')
  })

  it('con cuota restante sí se ofrece', async () => {
    const c = await chooseProvider(
      [fake('casi', { dailyLimit: 100 })],
      { allowPaid: false },
      cuotaCon({ casi: 99 }),
    )
    expect(c?.provider.name).toBe('casi')
  })

  it('sin límite declarado no se consulta cuota', async () => {
    const c = await chooseProvider(
      [fake('ilimitado', { dailyLimit: null })],
      { allowPaid: false },
      cuotaCon({ ilimitado: 99999 }),
    )
    expect(c?.provider.name).toBe('ilimitado')
  })
})

describe('cuota compartida entre adaptadores', () => {
  /**
   * Dos adaptadores con la misma clave tienen UNA bolsa, no dos. Contándolas
   * por separado el sistema se cree con el doble de cuota y se lleva un 429 a
   * mitad de día — justo cuando ya no puede hacer nada al respecto.
   */
  it('el que comparte cuenta descuenta del contador común', async () => {
    const c = await chooseProvider(
      [fake('gemini-ocr', { dailyLimit: 1400, quotaKey: 'gemini' })],
      { allowPaid: false },
      // El gasto lo hizo el multimodal, pero la bolsa es la misma.
      cuotaCon({ gemini: 1400, 'gemini-ocr': 0 }),
    )
    expect(c).toBeNull()
  })

  it('sin contador compartido cada uno cuenta el suyo', async () => {
    const c = await chooseProvider(
      [fake('independiente', { dailyLimit: 1400 })],
      { allowPaid: false },
      cuotaCon({ gemini: 1400, independiente: 0 }),
    )
    expect(c?.provider.name).toBe('independiente')
  })

  /** Que los proveedores reales lo declaren, no solo que el mecanismo exista. */
  it('los proveedores reales que comparten clave lo declaran', () => {
    const gem = new GeminiMultimodal({ apiKey: 'x' })
    const ocr = new GeminiOcr(gem)
    expect(quotaKeyOf(ocr)).toBe(quotaKeyOf(gem))

    const cfg = { accountId: 'a', apiToken: 'b' }
    expect(quotaKeyOf(new CloudflareImageGen(cfg))).toBe(
      quotaKeyOf(new CloudflareTranscription(cfg)),
    )
  })

  it('por defecto el contador es el propio nombre', () => {
    expect(quotaKeyOf({ name: 'groq-whisper' })).toBe('groq-whisper')
  })
})

describe('tamaño del archivo', () => {
  it('descarta al que no acepta el archivo', async () => {
    const c = await chooseProvider(
      [fake('pequeño', { maxBytes: 1_000_000 }), fake('grande', { maxBytes: 100_000_000 })],
      { allowPaid: false, bytes: 30_000_000 },
      undefined,
      acepta,
    )
    expect(c?.provider.name).toBe('grande')
  })

  it('sin comprobador de tamaño no se filtra por él', async () => {
    const c = await chooseProvider([fake('pequeño', { maxBytes: 10 })], {
      allowPaid: false,
      bytes: 30_000_000,
    })
    expect(c?.provider.name).toBe('pequeño')
  })
})

describe('explicación de la elección', () => {
  /** Sin el motivo, un "no hay proveedor" es imposible de diagnosticar. */
  it('la razón enumera lo descartado y por qué', async () => {
    const c = await chooseProvider(
      [
        fake('sinclave', { ok: false, reason: 'falta GROQ_API_KEY' }),
        fake('caro', { free: false }),
        fake('bueno'),
      ],
      { allowPaid: false },
    )
    expect(c?.provider.name).toBe('bueno')
    expect(c?.reason).toContain('falta GROQ_API_KEY')
    expect(c?.reason).toContain('pestillo')
    expect(c?.reason).toContain('gratis')
  })

  it('sin ningún proveedor viable devuelve null, no una excepción', async () => {
    await expect(
      chooseProvider([fake('a', { ok: false })], { allowPaid: false }),
    ).resolves.toBeNull()
  })
})
