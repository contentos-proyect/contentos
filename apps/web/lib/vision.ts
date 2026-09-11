import 'server-only'

/**
 * Leer capturas de pantalla con modelos de visión gratuitos.
 *
 * Existe porque Instagram, visto desde un centro de datos, enseña un muro de
 * inicio de sesión. Una captura hecha en el móvil no tiene ese problema: es lo
 * que ve quien la hace, con cifras, portadas y textos.
 *
 * Solo transcribe. Cada captura pasa a texto plano (cifras, textos literales,
 * descripción visual) y el análisis lo hace después el enrutador de modelos de
 * texto. Pedirlo todo junto y en JSON a un modelo de visión gratuito fallaba en
 * producción: los que razonan se gastaban la respuesta pensando y devolvían
 * vacío, y los pequeños no cerraban el JSON. Transcribir lo hacen bien todos.
 *
 * Una petición por captura: un fallo no tumba las demás y ningún proveedor la
 * rechaza por número de imágenes (algunos modelos de Groq admiten 3).
 *
 * Todos los proveedores hablan el dialecto de OpenAI (/chat/completions con
 * image_url). Los modelos se descubren en cada uno en vez de fijarse: se
 * retiran con frecuencia y un nombre fijo acaba en un 404 un día cualquiera.
 */

export interface Imagen {
  mime: string
  base64: string
}

export interface Lectura {
  captura: number
  modelo: string
  texto: string
}

interface Proveedor {
  nombre: string
  base: string
  clave: string | undefined
  /** Modelos a probar si no hay listado o el listado no trae ninguno útil. */
  reserva: string[]
  /** Sin esto no se pide el listado: se usa la reserva tal cual. */
  elegir?: (modelos: unknown[]) => string[]
  /**
   * Parámetros para que el modelo no se gaste la respuesta razonando. Si los
   * rechaza (400), se repite la petición sin ellos.
   */
  extras: Record<string, unknown>
}

/** Lee o[k1][k2]… sin reventar si algo no está. */
function en(o: unknown, ...claves: (string | number)[]): unknown {
  let v = o
  for (const k of claves) {
    if (!v || typeof v !== 'object') return undefined
    v = (v as Record<string | number, unknown>)[k]
  }
  return v
}

// Gemini los lista como «models/gemini-…» pero los pide sin el prefijo.
const idDe = (m: unknown): string => {
  const v = en(m, 'id')
  return typeof v === 'string' ? v.replace(/^models\//, '') : ''
}

/** Primera cifra del nombre: qwen3.8 va antes que qwen3.6 y gemini-3 antes que 2.5. */
const version = (id: string): number => Number(id.match(/\d+(?:\.\d+)?/)?.[0] ?? 0)

/** Orden de preferencia; dentro de cada patrón, la versión más alta primero. */
export function ordenar(ids: string[], preferidos: RegExp[], excluir?: RegExp): string[] {
  const validos = ids.filter((i) => i && !excluir?.test(i)).sort((a, b) => version(b) - version(a))
  const salida: string[] = []
  for (const re of preferidos) {
    for (const i of validos) if (re.test(i) && !salida.includes(i)) salida.push(i)
  }
  return salida
}

const gratisConImagen = (m: unknown): boolean =>
  Number(en(m, 'pricing', 'prompt') ?? 1) === 0 &&
  Number(en(m, 'pricing', 'completion') ?? 1) === 0 &&
  ((en(m, 'architecture', 'input_modalities') as unknown[] | undefined) ?? []).includes('image')

/** En orden de preferencia. Solo se usan los que tienen su clave puesta. */
export const PROVEEDORES = (env: Record<string, string | undefined> = process.env): Proveedor[] => [
  {
    // El que mejor lee cifras pequeñas y con la cuota gratuita más amplia.
    nombre: 'Gemini',
    base: 'https://generativelanguage.googleapis.com/v1beta/openai',
    clave: env['GOOGLE_AI_API_KEY'],
    reserva: ['gemini-flash-latest', 'gemini-flash-lite-latest'],
    elegir: (ms) =>
      ordenar(
        ms.map(idDe),
        [
          /^gemini-flash-latest$/,
          /^gemini-[\d.]+-flash$/,
          /^gemini-[\d.]+-flash-preview/,
          /^gemini-flash-lite-latest$/,
          /^gemini-[\d.]+-flash-lite$/,
        ],
        /tts|audio|image|live|embed/,
      ).slice(0, 3),
    extras: { reasoning_effort: 'low' },
  },
  {
    nombre: 'Groq',
    base: 'https://api.groq.com/openai/v1',
    clave: env['GROQ_API_KEY'],
    reserva: ['qwen/qwen3.6-27b'],
    elegir: (ms) =>
      ordenar(ms.map(idDe), [
        /^qwen\/qwen3\.\d+-\d+b$/,
        /llama-4-maverick/,
        /llama-4-scout/,
        /vision|-vl\b|vl-/,
      ]).slice(0, 2),
    // Qwen razona por defecto: sin esto se come el cupo de salida pensando.
    extras: { reasoning_effort: 'none' },
  },
  {
    nombre: 'Mistral',
    base: 'https://api.mistral.ai/v1',
    clave: env['MISTRAL_API_KEY'],
    reserva: ['mistral-small-latest'],
    elegir: (ms) =>
      ordenar(
        ms
          .filter((m) => en(m, 'capabilities', 'vision') === true && !en(m, 'deprecation'))
          .map(idDe),
        [/^mistral-medium-latest$/, /^mistral-small-latest$/, /^pixtral-large-latest$/, /-latest$/],
        /ocr|magistral|devstral|codestral/,
      ).slice(0, 2),
    extras: {},
  },
  {
    nombre: 'OpenRouter',
    base: 'https://openrouter.ai/api/v1',
    clave: env['OPENROUTER_API_KEY'],
    reserva: ['google/gemma-4-31b-it:free'],
    // Solo gratuitos que declaran aceptar imágenes: nada de pago sin permiso.
    elegir: (ms) =>
      ordenar(
        ms.filter(gratisConImagen).map(idDe),
        [
          /gemma-4-31b/,
          /gemma-4-26b/,
          /gemini/,
          /qwen/,
          /llama-4/,
          /mistral/,
          /nemotron.*omni/,
          /./,
        ],
        /safety|guard|lyria/,
      ).slice(0, 3),
    extras: { reasoning: { effort: 'none' } },
  },
  {
    // Sin probar en producción: entra solo con sus dos variables puestas.
    nombre: 'Cloudflare',
    base: `https://api.cloudflare.com/client/v4/accounts/${env['CLOUDFLARE_ACCOUNT_ID']}/ai/v1`,
    clave: env['CLOUDFLARE_ACCOUNT_ID'] ? env['CLOUDFLARE_API_TOKEN'] : undefined,
    reserva: [
      '@cf/meta/llama-4-scout-17b-16e-instruct',
      '@cf/mistralai/mistral-small-3.1-24b-instruct',
      '@cf/google/gemma-3-12b-it',
    ],
    extras: {},
  },
]

const cacheModelos = new Map<string, { hasta: number; ids: string[] }>()

async function modelosDe(p: Proveedor): Promise<string[]> {
  if (!p.elegir) return p.reserva
  const guardado = cacheModelos.get(p.nombre)
  if (guardado && guardado.hasta > Date.now()) return guardado.ids
  let ids: string[] = []
  try {
    const r = await fetch(`${p.base}/models`, {
      headers: { authorization: `Bearer ${p.clave}` },
      signal: AbortSignal.timeout(8_000),
      cache: 'no-store',
    })
    if (r.ok) ids = p.elegir(((await r.json()) as { data?: unknown[] }).data ?? [])
  } catch {
    // Sin listado se prueba la reserva: mejor un 404 rápido que no intentarlo.
  }
  const deListado = ids.length > 0
  if (!deListado) ids = p.reserva
  // Un listado fallido se reintenta pronto; uno bueno vale una hora.
  cacheModelos.set(p.nombre, { hasta: Date.now() + (deListado ? 3_600_000 : 300_000), ids })
  return ids
}

/** Quita el razonamiento que algunos modelos cuelan en la respuesta. */
export function limpiar(texto: string): string {
  return texto
    .replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '')
    .replace(/^[\s\S]*<\/think(?:ing)?>/i, '')
    .replace(/<think(?:ing)?>[\s\S]*$/i, '')
    .trim()
}

function contenido(c: unknown): string {
  if (typeof c === 'string') return c
  // Hay quien devuelve partes: [{type:'text', text}, {type:'thinking', …}].
  if (Array.isArray(c))
    return c.map((p) => (typeof en(p, 'text') === 'string' ? String(en(p, 'text')) : '')).join('')
  return ''
}

function motivoDe(cuerpo: unknown, status: number): string {
  // Cada cual a su manera: OpenAI {error}, Gemini [{error}], Cloudflare {errors: []}.
  const c = Array.isArray(cuerpo) ? cuerpo[0] : cuerpo
  const m =
    en(c, 'error', 'message') ?? en(c, 'errors', 0, 'message') ?? en(c, 'message') ?? en(c, 'error')
  return `${status} ${typeof m === 'string' ? m : ''}`.replace(/\s+/g, ' ').trim().slice(0, 160)
}

const INSTRUCCION = [
  'Transcribe esta captura de pantalla de una red social para alguien que no puede verla.',
  'No opines ni evalúes: solo describe lo que se ve. No inventes nada que no aparezca.',
  'Responde en español, en texto plano, con estas secciones:',
  'PANTALLA: qué es (perfil, publicación, reel, historia, estadísticas, comentarios, cuadrícula…), de qué red y de qué cuenta (@usuario) si se ve.',
  'CIFRAS: todas las cifras visibles con su etiqueta, tal cual aparecen (p. ej. «1,2 mil seguidores», «345 Me gusta», «hace 3 días»). Si una no se lee bien, añade (?).',
  'TEXTOS: los textos visibles copiados literalmente: nombre, biografía, enlace, pie de foto, textos sobre las imágenes, hashtags, comentarios y botones.',
  'VISUAL: qué muestra cada imagen o miniatura, en orden (producto, personas, fondo, colores, estilo, calidad, texto en portada).',
].join('\n')

type Respuesta = { texto: string } | { status: number; motivo: string }

async function pedir(
  p: Proveedor,
  modelo: string,
  img: Imagen,
  conExtras: boolean,
  ms: number,
): Promise<Respuesta> {
  const r = await fetch(`${p.base}/chat/completions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${p.clave}`, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(Math.max(1_000, ms)),
    body: JSON.stringify({
      model: modelo,
      temperature: 0.1,
      // Holgado: si aun así razona, que le quede sitio para contestar.
      max_tokens: 4096,
      ...(conExtras ? p.extras : {}),
      // Todo en el mensaje del usuario: algunos modelos (Gemma) no tienen rol de sistema.
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: INSTRUCCION },
            { type: 'image_url', image_url: { url: `data:${img.mime};base64,${img.base64}` } },
          ],
        },
      ],
    }),
  })
  const cuerpo: unknown = await r.json().catch(() => null)
  if (!r.ok) return { status: r.status, motivo: motivoDe(cuerpo, r.status) }
  const eleccion = en(cuerpo, 'choices', 0)
  const texto = limpiar(contenido(en(eleccion, 'message', 'content')))
  if (texto.length < 40) {
    const fin = en(eleccion, 'finish_reason')
    const error = en(eleccion, 'error', 'message') ?? en(cuerpo, 'error', 'message')
    return {
      status: 0,
      motivo:
        'respuesta vacía' +
        (typeof fin === 'string' ? ` (${fin})` : '') +
        (typeof error === 'string' ? `: ${error.slice(0, 100)}` : ''),
    }
  }
  return { texto: texto.slice(0, 6000) }
}

/**
 * Transcribe cada captura con el primer modelo que funcione. Nunca lanza: lo
 * que no se pudo leer queda en `fallos`, con el motivo de cada intento.
 */
export async function transcribirCapturas(
  capturas: Imagen[],
  plazoMs = 150_000,
): Promise<{ lecturas: Lectura[]; fallos: string[] }> {
  const proveedores = PROVEEDORES().filter((p) => p.clave)
  if (capturas.length === 0) return { lecturas: [], fallos: [] }
  if (proveedores.length === 0) {
    return {
      lecturas: [],
      fallos: [
        'No hay ningún modelo de visión: falta GOOGLE_AI_API_KEY, GROQ_API_KEY u OPENROUTER_API_KEY.',
      ],
    }
  }
  // Presupuesto total: si los reintentos se comen la duración de la función,
  // se corta sin guardar nada y no se ve ni el fallo.
  const limite = Date.now() + plazoMs
  const listas = await Promise.all(proveedores.map(modelosDe))
  const candidatos = proveedores.flatMap((p, i) =>
    (listas[i] ?? []).map((modelo) => ({ p, modelo })),
  )
  const fallos: string[] = []
  const anotar = (m: string) => {
    if (fallos.length < 10 && !fallos.includes(m)) fallos.push(m)
  }
  // Clave rechazada o cupo agotado: fuera todo el proveedor. Un modelo que ya
  // falló no se repite con la captura siguiente; así la primera que funciona
  // marca el camino de las demás.
  const caidos = new Set<string>()
  const descartados = new Set<string>()
  const sinExtras = new Set<string>()

  async function leerUna(img: Imagen): Promise<{ modelo: string; texto: string } | null> {
    for (const { p, modelo } of candidatos) {
      const nombre = `${p.nombre}/${modelo}`
      if (caidos.has(p.nombre) || descartados.has(nombre)) continue
      if (limite - Date.now() < 10_000) {
        anotar('se acabó el tiempo antes de leer todas las capturas')
        return null
      }
      const plazo = () => Math.min(60_000, limite - Date.now())
      try {
        let r = await pedir(p, modelo, img, !sinExtras.has(nombre), plazo())
        if (
          'status' in r &&
          r.status === 400 &&
          !sinExtras.has(nombre) &&
          Object.keys(p.extras).length > 0
        ) {
          sinExtras.add(nombre)
          r = await pedir(p, modelo, img, false, plazo())
        }
        if ('texto' in r) return { modelo: nombre, texto: r.texto }
        if ([401, 403, 429].includes(r.status)) caidos.add(p.nombre)
        else descartados.add(nombre)
        anotar(`${nombre}: ${r.motivo}`)
      } catch (err) {
        descartados.add(nombre)
        const tiempo = err instanceof Error && err.name === 'TimeoutError'
        anotar(
          `${nombre}: ${tiempo ? 'no respondió a tiempo' : err instanceof Error ? err.message : String(err)}`,
        )
      }
    }
    return null
  }

  const lecturas: Lectura[] = []
  const apuntar = (n: number, r: { modelo: string; texto: string } | null) => {
    if (r) lecturas.push({ captura: n + 1, ...r })
  }
  // La primera sola, para dar con el modelo que funciona; el resto, de dos en dos.
  apuntar(0, await leerUna(capturas[0]!))
  let siguiente = 1
  const trabajador = async () => {
    while (siguiente < capturas.length) {
      const n = siguiente++
      apuntar(n, await leerUna(capturas[n]!))
    }
  }
  await Promise.all([trabajador(), trabajador()])
  return { lecturas: lecturas.sort((a, b) => a.captura - b.captura), fallos }
}
