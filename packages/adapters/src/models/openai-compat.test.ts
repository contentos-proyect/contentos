import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ContentOsError } from '@contentos/core'
import { OpenAiCompatProvider } from './openai-compat'

/**
 * Qué clase de error sale de cada respuesta, porque de eso depende si el router
 * prueba el siguiente proveedor (cualquier clase) o corta la cadena ('terminal').
 */

const groq = () =>
  new OpenAiCompatProvider({
    name: 'groq',
    baseUrl: 'https://api.groq.test/openai/v1',
    apiKey: 'clave-de-prueba',
    model: 'llama-3.3-70b-versatile',
    free: true,
    tiers: ['fast'],
  })

function responder(status: number, cuerpo: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(cuerpo), { status })),
  )
}

async function claseDelFallo(): Promise<string> {
  try {
    await groq().complete({ task: 'classify', messages: [{ role: 'user', content: 'hola' }] })
  } catch (err) {
    return (err as ContentOsError).class
  }
  throw new Error('no falló')
}

afterEach(() => vi.unstubAllGlobals())

describe('openai-compat · clase del fallo', () => {
  it('Ollama recibe el esquema completo para restringir su salida local', async () => {
    responder(200, { choices: [{ message: { content: '{"ok":true}' } }], usage: {} })
    const local = new OpenAiCompatProvider({
      name: 'ollama',
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'local-fixture',
      free: true,
      tiers: ['fast'],
      requiresKey: false,
    })
    const schema = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] }
    await local.complete({
      task: 'classify',
      messages: [{ role: 'user', content: 'hola' }],
      jsonSchema: schema,
    })
    const [, init] = vi.mocked(fetch).mock.calls[0]!
    expect(JSON.parse(String(init?.body)).response_format).toEqual({
      type: 'json_schema',
      json_schema: { name: 'contentos', schema },
    })
  })
  // El caso de producción del 27/09/2026: el modelo no supo devolver el JSON y
  // el paso de textos murió sin que el router probara a nadie más.
  it('un JSON que el modelo no supo generar deja pasar al siguiente proveedor', async () => {
    responder(400, {
      error: {
        message: "Failed to validate JSON. Please adjust your prompt. See 'failed_generation'",
        type: 'invalid_request_error',
        code: 'json_validate_failed',
        failed_generation: '',
      },
    })
    expect(await claseDelFallo()).toBe('retryable')
  })

  it('con JSON pedido, lo reintenta UNA vez sin el modo JSON y se queda con el texto', async () => {
    const cuerpos: Record<string, unknown>[] = []
    const respuestas = [
      new Response(
        JSON.stringify({
          error: { message: 'Failed to validate JSON', code: 'json_validate_failed' },
        }),
        { status: 400 },
      ),
      new Response(
        JSON.stringify({ choices: [{ message: { content: 'Aquí va: {"titulo":"Hola"}' } }] }),
        { status: 200 },
      ),
    ]
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        cuerpos.push(JSON.parse(String(init.body)))
        return respuestas.shift()!
      }),
    )
    const r = await groq().complete({
      task: 'write',
      messages: [{ role: 'user', content: 'hola' }],
      jsonSchema: { type: 'object' },
    })
    expect(r.text).toContain('{"titulo":"Hola"}')
    expect(cuerpos.map((c) => 'response_format' in c)).toEqual([true, false])
  })

  it('si tampoco sale sin el modo JSON, pasa al siguiente proveedor: sin bucles', async () => {
    const pedido = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error: { message: 'Failed to validate JSON', code: 'json_validate_failed' },
          }),
          { status: 400 },
        ),
    )
    vi.stubGlobal('fetch', pedido)
    await expect(
      groq().complete({
        task: 'write',
        messages: [{ role: 'user', content: 'hola' }],
        jsonSchema: { type: 'object' },
      }),
    ).rejects.toMatchObject({ class: 'retryable' })
    expect(pedido).toHaveBeenCalledTimes(2)
  })

  it('una petición mal formada sigue cortando la cadena', async () => {
    responder(400, { error: { message: 'messages: field required', code: 'invalid_request' } })
    expect(await claseDelFallo()).toBe('terminal')
  })

  it('un 5xx del proveedor deja pasar al siguiente', async () => {
    responder(503, { error: { message: 'over capacity' } })
    expect(await claseDelFallo()).toBe('retryable')
  })
})
