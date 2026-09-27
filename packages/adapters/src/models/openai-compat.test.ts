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

  it('una petición mal formada sigue cortando la cadena', async () => {
    responder(400, { error: { message: 'messages: field required', code: 'invalid_request' } })
    expect(await claseDelFallo()).toBe('terminal')
  })

  it('un 5xx del proveedor deja pasar al siguiente', async () => {
    responder(503, { error: { message: 'over capacity' } })
    expect(await claseDelFallo()).toBe('retryable')
  })
})
