import { describe, expect, it } from 'vitest'
import {
  ContentOsError,
  type CompletionRequest,
  type CompletionResult,
  type ModelProvider,
  type ModelTier,
} from '@contentos/core'
import {
  ESPERA_SI_CAE_LA_CADENA_MS,
  ModelRouter,
  extraerJson,
  sanearMensajeDeError,
} from './router'
import { MemoryUsageStore } from './usage'
import { buildProviders, createRouter } from './factory'

class FakeProvider implements ModelProvider {
  llamadas = 0
  constructor(
    readonly name: string,
    readonly free: boolean,
    readonly tiers: readonly ModelTier[] = ['fast', 'balanced', 'deep'],
    private readonly comportamiento: 'ok' | 'rate_limited' | 'network' | 'terminal' = 'ok',
    private readonly limite: number | null = null,
    private readonly configurado = true,
  ) {}

  isConfigured(): boolean {
    return this.configurado
  }

  remainingToday(): number | null {
    return this.limite
  }

  async complete(_req: CompletionRequest): Promise<CompletionResult> {
    this.llamadas++
    if (this.comportamiento === 'rate_limited') {
      throw new ContentOsError(`${this.name}: cuota`, {
        class: 'rate_limited',
        provider: this.name,
      })
    }
    if (this.comportamiento === 'network') {
      throw new ContentOsError(`${this.name}: red`, { class: 'retryable', provider: this.name })
    }
    if (this.comportamiento === 'terminal') {
      throw new ContentOsError(`${this.name}: petición inválida`, {
        class: 'terminal',
        provider: this.name,
      })
    }
    return {
      text: '{"ok":true}',
      usage: { inputTokens: 10, outputTokens: 5 },
      provider: this.name,
      model: 'fake',
      costCents: this.free ? 0 : 42,
      free: this.free,
    }
  }
}

const req = (): CompletionRequest => ({
  task: 'classify',
  messages: [{ role: 'user', content: 'hola' }],
})

describe('el pestillo del dinero', () => {
  it('una petición cancelada no arranca proveedores', async () => {
    const gratis = new FakeProvider('gratis', true)
    const router = new ModelRouter({ providers: [gratis] })
    await expect(router.complete({ ...req(), signal: AbortSignal.abort() })).rejects.toThrow(
      'cancelada',
    )
    expect(gratis.llamadas).toBe(0)
  })
  /** La propiedad de seguridad más importante para la prioridad de coste. */
  it('NO usa un proveedor de pago aunque esté configurado y sea el único', async () => {
    const pago = new FakeProvider('de-pago', false)
    const router = new ModelRouter({ providers: [pago] })

    await expect(router.complete(req())).rejects.toThrow(/No hay ningún proveedor/)
    expect(pago.llamadas).toBe(0)
  })

  it('con el pestillo abierto sí lo usa', async () => {
    const pago = new FakeProvider('de-pago', false)
    const router = new ModelRouter({ providers: [pago], allowPaid: true })

    const r = await router.complete(req())
    expect(r.provider).toBe('de-pago')
    expect(r.costCents).toBe(42)
  })

  it('gratis va siempre antes que de pago, aunque el de pago esté permitido', async () => {
    const gratis = new FakeProvider('gratis', true)
    const pago = new FakeProvider('de-pago', false)
    const router = new ModelRouter({ providers: [pago, gratis], allowPaid: true })

    const r = await router.complete(req())
    expect(r.provider).toBe('gratis')
    expect(pago.llamadas).toBe(0)
  })

  it('solo la cadena exacta "true" abre el pestillo', async () => {
    for (const valor of ['1', 'yes', 'TRUE', 'True', 'si', '']) {
      const router = createRouter({ env: { OPENAI_API_KEY: 'k', ALLOW_PAID_MODELS: valor } })
      await expect(router.complete(req())).rejects.toThrow(/No hay ningún proveedor/)
    }
    const abierto = createRouter({ env: { OPENAI_API_KEY: 'k', ALLOW_PAID_MODELS: 'true' } })
    expect((await abierto.candidatos('fast')).map((p) => p.name)).toEqual(['openai'])
  })
})

describe('cadena de respaldo', () => {
  it('salta al siguiente cuando uno agota su cuota', async () => {
    const primero = new FakeProvider('a', true, ['fast'], 'rate_limited')
    const segundo = new FakeProvider('b', true, ['fast'])
    const router = new ModelRouter({ providers: [primero, segundo] })

    const r = await router.complete(req())
    expect(r.provider).toBe('b')
    expect(primero.llamadas).toBe(1)
  })

  it('salta también ante un fallo de red', async () => {
    const router = new ModelRouter({
      providers: [new FakeProvider('a', true, ['fast'], 'network'), new FakeProvider('b', true)],
    })
    expect((await router.complete(req())).provider).toBe('b')
  })

  it('un error terminal NO cambia de proveedor: el fallo es de la petición', async () => {
    const segundo = new FakeProvider('b', true)
    const router = new ModelRouter({
      providers: [new FakeProvider('a', true, ['fast'], 'terminal'), segundo],
    })
    await expect(router.complete(req())).rejects.toThrow(/petición inválida/)
    expect(segundo.llamadas).toBe(0)
  })

  it('si todos fallan, propaga el último error', async () => {
    const router = new ModelRouter({
      providers: [
        new FakeProvider('a', true, ['fast'], 'rate_limited'),
        new FakeProvider('b', true, ['fast'], 'network'),
      ],
    })
    await expect(router.complete(req())).rejects.toThrow(/red/)
  })

  it('si cae la cadena entera, pide a la cola que espere en vez de reintentar a los 2 s', async () => {
    const router = new ModelRouter({
      providers: [
        new FakeProvider('a', true, ['fast'], 'rate_limited'),
        new FakeProvider('b', true, ['fast'], 'network'),
      ],
    })
    const err = await router.complete(req()).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ContentOsError)
    expect((err as ContentOsError).class).toBe('retryable')
    expect((err as ContentOsError).provider).toBe('b')
    expect((err as ContentOsError).retryAfterMs).toBe(ESPERA_SI_CAE_LA_CADENA_MS)
  })
})

describe('cuotas diarias', () => {
  it('deja de ofrecer un proveedor cuando agota su límite del día', async () => {
    const usage = new MemoryUsageStore()
    const limitado = new FakeProvider('limitado', true, ['fast'], 'ok', 2)
    const router = new ModelRouter({ providers: [limitado], usage })

    await router.complete(req())
    await router.complete(req())
    // Ya van 2 de 2: el router no debe volver a ofrecerlo.
    await expect(router.complete(req())).rejects.toThrow(/No hay ningún proveedor/)
    expect(limitado.llamadas).toBe(2)
  })

  it('los errores también cuentan como petición consumida', async () => {
    const usage = new MemoryUsageStore()
    const router = new ModelRouter({
      providers: [new FakeProvider('a', true, ['fast'], 'rate_limited', 5)],
      usage,
    })
    await expect(router.complete(req())).rejects.toThrow()
    const u = await usage.usedToday('a')
    expect(u.requests).toBe(1)
    expect(u.errors).toBe(1)
  })
})

describe('motivo del fallo', () => {
  /** Sin esto, provider_usage.last_error se queda en NULL para siempre. */
  it('un fallo deja registrado el motivo, y un éxito posterior no lo borra', async () => {
    const usage = new MemoryUsageStore()
    const falla = new FakeProvider('a', true, ['fast'], 'rate_limited', 5)
    const router = new ModelRouter({ providers: [falla], usage })

    await expect(router.complete(req())).rejects.toThrow()
    const trasFallo = await usage.usedToday('a')
    expect(trasFallo.lastError).toMatch(/a \(?.*cuota/i)

    // Segunda vez con un proveedor sano: el registro de éxito no debe tocar
    // lastError, porque no informa de ningún motivo nuevo.
    const sano = new ModelRouter({ providers: [new FakeProvider('a', true)], usage })
    await sano.complete(req())
    const trasExito = await usage.usedToday('a')
    expect(trasExito.lastError).toBe(trasFallo.lastError)
  })

  it('sanearMensajeDeError quita secretos y acota a 300 caracteres', () => {
    const conClave = new ContentOsError('fallo con api_key=sk-abcdef1234567890secreto', {
      class: 'retryable',
      status: 500,
    })
    const saneado = sanearMensajeDeError('openai', conClave)
    expect(saneado).not.toContain('sk-abcdef1234567890secreto')
    expect(saneado.length).toBeLessThanOrEqual(300)

    const largo = new ContentOsError('palabra corriente repetida. '.repeat(20), {
      class: 'retryable',
    })
    expect(sanearMensajeDeError('p', largo).length).toBe(300)
  })
})

describe('proveedores que fallan mucho quedan de último recurso', () => {
  it('con errors >= 5 y ratio >= 70%, pasa al final aunque sea gratis y llegue antes', async () => {
    const usage = new MemoryUsageStore()
    // 7 peticiones, 6 errores: 6/7 ≈ 0,857 >= 0,7 y errors >= 5.
    for (let i = 0; i < 6; i++) await usage.record('falla-mucho', { requests: 1, errors: 1 })
    await usage.record('falla-mucho', { requests: 1 })

    const router = new ModelRouter({
      providers: [
        new FakeProvider('falla-mucho', true, ['fast']),
        new FakeProvider('sano', true, ['fast']),
      ],
      usage,
    })
    expect((await router.candidatos('fast')).map((p) => p.name)).toEqual(['sano', 'falla-mucho'])
  })

  it('no relega si el ratio de errores es bajo, aunque haya errores', async () => {
    const usage = new MemoryUsageStore()
    // 10 peticiones, 5 errores: ratio 0,5 < 0,7, no se relega.
    for (let i = 0; i < 5; i++) await usage.record('con-fallos', { requests: 1, errors: 1 })
    for (let i = 0; i < 5; i++) await usage.record('con-fallos', { requests: 1 })

    const router = new ModelRouter({
      providers: [
        new FakeProvider('con-fallos', true, ['fast']),
        new FakeProvider('sano', true, ['fast']),
      ],
      usage,
    })
    expect((await router.candidatos('fast')).map((p) => p.name)).toEqual(['con-fallos', 'sano'])
  })
})

describe('sin nada configurado', () => {
  it('el mensaje de error dice exactamente qué hacer', async () => {
    const router = new ModelRouter({
      providers: [new FakeProvider('x', true, ['fast'], 'ok', null, false)],
    })
    await expect(router.complete(req())).rejects.toThrow(/GOOGLE_AI_API_KEY|GROQ_API_KEY|Ollama/)
  })

  it('el entorno vacío no produce ningún proveedor', () => {
    expect(buildProviders({})).toEqual([])
  })
})

describe('construcción desde el entorno', () => {
  it('un modelo de OpenRouter sin :free deja de ser gratuito', () => {
    const libres = buildProviders({
      OPENROUTER_API_KEY: 'k',
      OPENROUTER_MODEL: 'anthropic/claude-sonnet-4',
    })
    expect(libres[0]?.free).toBe(false)

    const gratis = buildProviders({
      OPENROUTER_API_KEY: 'k',
      OPENROUTER_MODEL: 'meta-llama/llama-3.3-70b-instruct:free',
    })
    expect(gratis[0]?.free).toBe(true)
  })

  it('Mistral entra en la cadena de texto detrás de Groq y delante de OpenRouter', () => {
    const nombres = buildProviders({
      GROQ_API_KEY: 'k',
      MISTRAL_API_KEY: 'k',
      OPENROUTER_API_KEY: 'k',
    }).map((p) => p.name)
    expect(nombres).toEqual(['groq', 'mistral', 'openrouter-free'])
    expect(buildProviders({ MISTRAL_API_KEY: 'k' })[0]?.free).toBe(true)
  })

  it('Ollama no necesita clave', () => {
    const [ollama] = buildProviders({ OLLAMA_BASE_URL: 'http://127.0.0.1:11434' })
    expect(ollama?.isConfigured()).toBe(true)
    expect(ollama?.free).toBe(true)
  })

  it('la descripción distingue lo bloqueado de lo activo', () => {
    const router = createRouter({ env: { GROQ_API_KEY: 'k', OPENAI_API_KEY: 'k' } })
    expect(router.descripcion()).toMatch(/gratis: groq/)
    expect(router.descripcion()).toMatch(/BLOQUEADOS: openai/)
  })
})

describe('extracción de JSON', () => {
  it.each(['', 'no es JSON', '{"ok":"incorrecto"}'])(
    'prueba el siguiente proveedor ante salida inválida: %s',
    async (text) => {
      const first = new FakeProvider('primero', true)
      const original = first.complete.bind(first)
      first.complete = async (request) => ({ ...(await original(request)), text })
      const next = new FakeProvider('respaldo', true)
      const usage = new MemoryUsageStore()
      const router = new ModelRouter({ providers: [first, next], usage })
      const response = await router.completeJson(req(), (value) => {
        if ((value as { ok?: unknown })?.ok !== true) throw new Error('esquema inválido')
        return value
      })
      expect(response.result.provider).toBe('respaldo')
      expect(next.llamadas).toBe(1)
      expect((await usage.usedToday('primero')).errors).toBe(1)
    },
  )
  it('JSON limpio', () => {
    expect(extraerJson('{"a":1}')).toEqual({ a: 1 })
  })

  it('envuelto en vallas de markdown', () => {
    expect(extraerJson('```json\n{"a":1}\n```')).toEqual({ a: 1 })
  })

  // Los modelos pequeños hacen esto constantemente.
  it('precedido de cháchara', () => {
    expect(extraerJson('Claro, aquí tienes:\n{"a":1}\nEspero que sirva.')).toEqual({ a: 1 })
  })

  it('objetos anidados con llaves dentro de cadenas', () => {
    expect(extraerJson('texto {"a":{"b":"}"},"c":2} más texto')).toEqual({ a: { b: '}' }, c: 2 })
  })

  it('arrays', () => {
    expect(extraerJson('resultado: [1,2,3]')).toEqual([1, 2, 3])
  })

  it('devuelve null si no hay JSON', () => {
    expect(extraerJson('no hay nada aquí')).toBeNull()
  })
})
