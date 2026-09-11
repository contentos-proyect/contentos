import 'server-only'

/**
 * Mirar capturas de pantalla con un modelo de visión gratuito.
 *
 * Existe porque Instagram, visto desde un centro de datos, enseña un muro de
 * inicio de sesión. Una captura hecha por el usuario en su móvil no tiene ese
 * problema: es lo que él ve, con cifras, portadas y textos.
 *
 * Va aparte del enrutador de modelos porque sus mensajes son solo texto. Aquí
 * el contenido del usuario es una lista de partes (texto + imágenes), en el
 * formato compatible con OpenAI que hablan Groq y OpenRouter.
 *
 * Los modelos se descubren en cada proveedor en vez de fijarse: Groq retira
 * modelos con frecuencia y un nombre fijo acaba en un 404 un día cualquiera.
 */

export interface Imagen {
  mime: string
  base64: string
}

interface Proveedor {
  nombre: string
  base: string
  clave: string | undefined
  /** Groq no acepta más de 5 imágenes por petición. */
  maxImagenes: number
  elegir: (modelos: unknown[]) => string[]
}

const id = (m: unknown): string =>
  m && typeof m === 'object' && typeof (m as { id?: unknown }).id === 'string'
    ? (m as { id: string }).id
    : ''

/** Orden de preferencia: primero lo que mejor lee texto dentro de imágenes. */
function ordenar(ids: string[], preferidos: RegExp[]): string[] {
  const vistos = new Set<string>()
  const salida: string[] = []
  for (const re of preferidos) {
    for (const i of ids) {
      if (re.test(i) && !vistos.has(i)) {
        vistos.add(i)
        salida.push(i)
      }
    }
  }
  return salida
}

const PROVEEDORES = (): Proveedor[] => [
  {
    nombre: 'Groq',
    base: 'https://api.groq.com/openai/v1',
    clave: process.env['GROQ_API_KEY'],
    maxImagenes: 5,
    elegir: (modelos) =>
      ordenar(modelos.map(id), [/llama-4-maverick/i, /llama-4-scout/i, /vision|-vl\b|vl-/i]).slice(
        0,
        2,
      ),
  },
  {
    nombre: 'OpenRouter',
    base: 'https://openrouter.ai/api/v1',
    clave: process.env['OPENROUTER_API_KEY'],
    maxImagenes: 5,
    elegir: (modelos) => {
      // Solo modelos gratuitos que declaran aceptar imágenes: nada de pago sin permiso.
      const gratis = modelos.filter((m) => {
        const o = m as {
          id?: string
          pricing?: { prompt?: string; completion?: string }
          architecture?: { input_modalities?: string[] }
        }
        return (
          typeof o.id === 'string' &&
          o.id.endsWith(':free') &&
          Number(o.pricing?.prompt ?? 1) === 0 &&
          Number(o.pricing?.completion ?? 1) === 0 &&
          (o.architecture?.input_modalities ?? []).includes('image')
        )
      })
      return ordenar(gratis.map(id), [
        /llama-4-maverick/i,
        /gemini/i,
        /qwen.*vl/i,
        /llama-4-scout/i,
        /gemma-3/i,
        /mistral-small/i,
        /./,
      ]).slice(0, 3)
    },
  },
]

const cacheModelos = new Map<string, { hasta: number; ids: string[] }>()

async function modelosDe(p: Proveedor): Promise<string[]> {
  const guardado = cacheModelos.get(p.nombre)
  if (guardado && guardado.hasta > Date.now()) return guardado.ids
  const r = await fetch(`${p.base}/models`, {
    headers: { authorization: `Bearer ${p.clave}` },
    signal: AbortSignal.timeout(10_000),
    cache: 'no-store',
  })
  if (!r.ok) throw new Error(`${p.nombre}: no se pudo listar modelos (${r.status})`)
  const cuerpo = (await r.json()) as { data?: unknown[] }
  const ids = p.elegir(cuerpo.data ?? [])
  cacheModelos.set(p.nombre, { hasta: Date.now() + 3600_000, ids })
  return ids
}

/** El JSON puede venir envuelto en ```json … ``` o con una frase delante. */
function sacarJson(texto: string): unknown {
  const inicio = texto.indexOf('{')
  const fin = texto.lastIndexOf('}')
  if (inicio < 0 || fin <= inicio) throw new Error('el modelo no devolvió JSON')
  return JSON.parse(texto.slice(inicio, fin + 1))
}

export function hayVision(): boolean {
  return PROVEEDORES().some((p) => Boolean(p.clave))
}

export async function completarConImagenes<T>(
  sistema: string,
  texto: string,
  imagenes: Imagen[],
  parse: (v: unknown) => T,
  maxTokens = 1400,
): Promise<{ value: T; modelo: string }> {
  const fallos: string[] = []
  // Presupuesto total: los reintentos no pueden comerse la duración de la
  // función, o se corta sin guardar el fallo y el usuario no ve nada.
  const limite = Date.now() + 170_000
  for (const p of PROVEEDORES()) {
    if (!p.clave) continue
    if (Date.now() > limite - 25_000) break
    let modelos: string[]
    try {
      modelos = await modelosDe(p)
    } catch (err) {
      fallos.push(err instanceof Error ? err.message : String(err))
      continue
    }
    if (modelos.length === 0) fallos.push(`${p.nombre}: ningún modelo de visión disponible`)

    for (const modelo of modelos) {
      const queda = limite - Date.now()
      if (queda < 25_000) {
        fallos.push('se acabó el tiempo antes de probar más modelos')
        break
      }
      try {
        const r = await fetch(`${p.base}/chat/completions`, {
          method: 'POST',
          headers: { authorization: `Bearer ${p.clave}`, 'content-type': 'application/json' },
          signal: AbortSignal.timeout(Math.min(75_000, queda)),
          body: JSON.stringify({
            model: modelo,
            temperature: 0.3,
            max_tokens: maxTokens,
            messages: [
              { role: 'system', content: sistema },
              {
                role: 'user',
                content: [
                  { type: 'text', text: texto },
                  ...imagenes.slice(0, p.maxImagenes).map((i) => ({
                    type: 'image_url',
                    image_url: { url: `data:${i.mime};base64,${i.base64}` },
                  })),
                ],
              },
            ],
          }),
        })
        const cuerpo = (await r.json().catch(() => ({}))) as {
          choices?: { message?: { content?: string } }[]
          error?: { message?: string }
        }
        if (!r.ok) {
          fallos.push(`${p.nombre}/${modelo}: ${cuerpo.error?.message ?? r.status}`.slice(0, 200))
          continue
        }
        const contenido = cuerpo.choices?.[0]?.message?.content ?? ''
        return { value: parse(sacarJson(contenido)), modelo: `${p.nombre}/${modelo}` }
      } catch (err) {
        fallos.push(`${p.nombre}/${modelo}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
  }
  throw new Error(
    fallos.length
      ? `Ningún modelo de visión pudo leer las capturas. ${fallos.join(' · ')}`
      : 'No hay modelo de visión: falta GROQ_API_KEY u OPENROUTER_API_KEY.',
  )
}
