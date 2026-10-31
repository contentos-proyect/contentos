import { describe, expect, it } from 'vitest'
import { CATALOGO, fichaDe } from '@contentos/core'
import { buildProviders } from '@contentos/adapters'
import { buildMediaStack } from '@contentos/media'
import { PROVEEDORES } from './vision'

/**
 * El catálogo de `@contentos/core` se escribe a mano, y un inventario a mano sin
 * nadie que lo vigile envejece en silencio: así se llegó a tener cuatro
 * proveedores de visión trabajando sin aparecer en la pantalla de estado.
 *
 * Esta prueba es la única razón por la que el catálogo se puede creer. Vive en
 * apps/web porque es el único sitio que depende de las tres capas a la vez.
 */

/** Todas las variables puestas, para que cada constructor registre todo lo suyo. */
const TODO_PUESTO: Record<string, string> = {
  OLLAMA_BASE_URL: 'http://127.0.0.1:11434',
  GOOGLE_AI_API_KEY: 'x',
  GROQ_API_KEY: 'x',
  MISTRAL_API_KEY: 'x',
  OPENROUTER_API_KEY: 'x',
  CLOUDFLARE_ACCOUNT_ID: 'x',
  CLOUDFLARE_API_TOKEN: 'x',
  DEEPSEEK_API_KEY: 'x',
  OPENAI_API_KEY: 'x',
  ANTHROPIC_API_KEY: 'x',
  AI_GATEWAY_BASE_URL: 'https://ejemplo.invalido/v1',
  AI_GATEWAY_API_KEY: 'x',
  AI_GATEWAY_MODEL: 'un-modelo',
  AI_GATEWAY_VISION_MODELS: 'un-modelo',
  ELEVENLABS_API_KEY: 'x',
}

async function nombresRegistrados(): Promise<string[]> {
  const media = await buildMediaStack(TODO_PUESTO)
  return [
    ...buildProviders(TODO_PUESTO).map((p) => p.name),
    ...media.transcription.map((p) => p.name),
    ...media.multimodal.map((p) => p.name),
    ...media.imageGen.map((p) => p.name),
    ...media.ocr.map((p) => p.name),
    ...media.speech.map((p) => p.name),
    ...PROVEEDORES(TODO_PUESTO).map((p) => p.nombre),
  ]
}

describe('el catálogo contra la realidad', () => {
  it('todo proveedor que el código construye tiene ficha', async () => {
    const huerfanos = [...new Set(await nombresRegistrados())].filter((n) => !fichaDe(n))
    expect(huerfanos).toEqual([])
  })

  /**
   * Al revés: una ficha que dice «construido» y no la construye nadie es una
   * mentira más cara que una ausencia, porque el panel la daría por disponible.
   *
   * FFmpeg y Remotion quedan fuera de la comparación: no son proveedores con
   * nombre, son un binario y una biblioteca, y quien comprueba si están es
   * MediaProbe y el render.
   */
  it('toda ficha construida la construye alguien', async () => {
    // Resolviendo por el catálogo, no comparando cadenas: el lector de capturas
    // registra «Mistral» y la ficha se llama «mistral». Es el mismo proveedor, y
    // quien lo decide es `fichaDe`.
    const construidos = new Set((await nombresRegistrados()).map((n) => fichaDe(n)?.id))
    const mentiras = CATALOGO.filter((f) => f.implementado && !f.capacidades.includes('video'))
      .filter((f) => !construidos.has(f.id))
      .map((f) => f.id)
    expect(mentiras).toEqual([])
  })

  /** Con el entorno vacío no se construye nada: ni un proveedor por defecto. */
  it('sin variables no se registra ningún proveedor de pago', () => {
    expect(buildProviders({}).map((p) => p.name)).toEqual([])
    expect(PROVEEDORES({}).filter((p) => p.clave)).toEqual([])
  })
})
