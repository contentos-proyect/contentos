import { describe, expect, it } from 'vitest'
import { CAPACIDAD_ES, CATALOGO, HUECOS, estadoDe, fichaDe } from './providers'
import type { Capacidad } from './providers'

describe('catálogo de proveedores', () => {
  /**
   * Sin mirar la caja: tener «gemini» y «Gemini» como dos entradas distintas es
   * exactamente lo que hacía que la pantalla de Configuración enseñase el mismo
   * proveedor cuatro veces.
   */
  it('ningún identificador ni alias se repite, ni cambiando la mayúscula', () => {
    const todos = CATALOGO.flatMap((f) => [f.id, ...(f.alias ?? [])]).map((n) => n.toLowerCase())
    expect([...new Set(todos)]).toHaveLength(todos.length)
  })

  it('cada ficha dice dónde se documentó', () => {
    expect(CATALOGO.filter((f) => !f.doc.trim()).map((f) => f.id)).toEqual([])
  })

  /**
   * Una ficha sin construir sin explicación es una tarea olvidada disfrazada de
   * decisión. Si alguien decide no integrar algo, el porqué se escribe aquí y no
   * se queda en la cabeza de quien lo decidió.
   */
  it('lo que no está construido explica por qué', () => {
    expect(CATALOGO.filter((f) => !f.implementado && !f.aviso?.trim()).map((f) => f.id)).toEqual([])
  })

  /**
   * La invariante que impide que el sistema mienta por omisión: si una capacidad
   * no tiene ni un proveedor construido, tiene que estar en HUECOS. Así no se
   * puede declarar una capacidad en el catálogo y dejarla sin nadie detrás sin
   * que la pantalla de estado lo cuente.
   */
  it('toda capacidad sin proveedor construido aparece en los huecos', () => {
    const capacidades = Object.keys(CAPACIDAD_ES) as Capacidad[]
    const vacias = capacidades.filter(
      (c) => !CATALOGO.some((f) => f.implementado && f.capacidades.includes(c)),
    )
    const contadas = new Set(HUECOS.map((h) => h.que))
    expect(vacias.filter((c) => !contadas.has(c))).toEqual([])
  })

  it('los huecos dicen qué falta y, si espera algo de fuera, qué', () => {
    expect(HUECOS.filter((h) => h.falta.length < 40)).toEqual([])
    // Sin título, la pantalla enseña la clave cruda: «generar-video», «metricas».
    expect(HUECOS.filter((h) => !h.titulo.trim())).toEqual([])
    expect(HUECOS.some((h) => h.bloqueadoPor)).toBe(true)
  })

  it('se encuentra una ficha por su alias, no solo por su identificador', () => {
    expect(fichaDe('cloudflare-flux')?.id).toBe('cloudflare')
    expect(fichaDe('google-ai-studio')?.id).toBe('gemini')
    expect(fichaDe('no-existe')).toBeUndefined()
  })

  /** Los nombres que cada capa escribe a su manera. */
  it('da igual la mayúscula: Gemini y gemini son el mismo proveedor', () => {
    expect(fichaDe('Gemini')?.id).toBe('gemini')
    expect(fichaDe('Mistral')?.id).toBe('mistral')
    expect(fichaDe('OpenRouter')?.id).toBe('openrouter-free')
    expect(fichaDe('Cloudflare')?.id).toBe('cloudflare')
    expect(fichaDe('DeepSeek')?.id).toBe('deepseek')
    expect(fichaDe('FFmpeg')?.id).toBe('ffmpeg')
  })
})

describe('estado de un proveedor', () => {
  const clave = { GOOGLE_AI_API_KEY: 'x' }

  it('con su clave puesta, está listo', () => {
    expect(estadoDe(fichaDe('gemini')!, clave)).toBe('listo')
  })

  it('sin clave, no está listo y se sabe por qué', () => {
    expect(estadoDe(fichaDe('gemini')!, {})).toBe('sin-credenciales')
  })

  /** Cloudflare pide dos: tener una sola no sirve de nada. */
  it('le faltan credenciales si le falta una de las dos', () => {
    expect(estadoDe(fichaDe('cloudflare')!, { CLOUDFLARE_ACCOUNT_ID: 'x' })).toBe(
      'sin-credenciales',
    )
  })

  /**
   * El pestillo de gasto, visto desde el catálogo: una clave de pago configurada
   * NO es permiso para gastar. Si esto se rompiera, el panel diría «listo» de un
   * proveedor que cobra y nadie habría autorizado nada.
   */
  it('lo de pago con el pestillo cerrado no está listo', () => {
    expect(estadoDe(fichaDe('deepseek')!, { DEEPSEEK_API_KEY: 'x' })).toBe('de-pago-cerrado')
    expect(
      estadoDe(fichaDe('deepseek')!, { DEEPSEEK_API_KEY: 'x', ALLOW_PAID_MODELS: 'true' }),
    ).toBe('listo')
  })

  /** 'true' exacto y nada más: '1', 'yes' o 'TRUE' dejan el pestillo cerrado. */
  it('solo la cadena exacta abre el pestillo', () => {
    for (const v of ['1', 'yes', 'TRUE', 'True', '']) {
      expect(estadoDe(fichaDe('openai')!, { OPENAI_API_KEY: 'x', ALLOW_PAID_MODELS: v })).toBe(
        'de-pago-cerrado',
      )
    }
  })

  it('lo que no está construido lo dice antes que nada', () => {
    expect(estadoDe(fichaDe('cloudinary')!, { CLOUDINARY_URL: 'x' })).toBe('sin-construir')
  })
})
