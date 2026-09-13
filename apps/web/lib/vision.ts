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
 * Un fallo pasajero no descarta a nadie. Un 503 («mucha demanda») o un 429 por
 * minuto dicen «ahora no», no «nunca»: ese proveedor se aparta unos segundos y
 * se vuelve a probar ANTES de bajar al respaldo. Tratarlos como definitivos
 * mandó en producción cuatro de cinco capturas a llama-4-scout de Cloudflare,
 * que se inventó cuentas y presentó un teléfono como el alcance de la cuenta.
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
  /**
   * `baja`: la leyó un proveedor de respaldo o un modelo pequeño. En producción
   * uno inventó cuentas y otro deformó los textos del pie de Instagram.
   */
  confianza: 'alta' | 'baja'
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
  /**
   * Tope de salida. Groq cuenta el máximo PEDIDO contra su cupo de tokens por
   * minuto y rechaza con 429 lo que no cabe, aunque la respuesta fuera corta.
   */
  maxTokens: number
  /** Solo entra cuando los demás no pudieron, ni esperando. */
  respaldo?: boolean
  /** Segundos a esperar tras un 429 que no dice cuánto. */
  enfriarS?: number
  /** Cuesta dinero: no entra sin ALLOW_PAID_MODELS=true. */
  dePago?: boolean
}

interface Candidato {
  p: Proveedor
  modelo: string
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

/**
 * Modelos pequeños (nano, o pocos miles de millones de parámetros activos):
 * captan el conjunto pero deforman la letra menuda. En producción, nemotron
 * nano transcribió el pie de Instagram como «Impresos; Obcciones; Menosajes».
 * Sus lecturas cuentan como de respaldo.
 */
export const esPequeno = (modelo: string): boolean =>
  /nano|-a\d+b\b|(?:^|[-/:_])(?:[1-9]|1[0-5])b\b/i.test(modelo)

/**
 * Pasarela OpenAI-compatible, si quien usa el sistema ha configurado una.
 *
 * Hay intermediarios que ofrecen modelos con visión por rutas gratuitas. Ninguno
 * se escribe aquí, y es deliberado: lo que ofrecen cambia sin avisar y sin
 * documentación oficial estable no hay nada que verificar. Lo que sí se sostiene
 * es la forma, que es la de OpenAI. Quien quiera usar una pone las variables y
 * entra en la rueda como cualquier otro, con sus modelos declarados a mano
 * porque su catálogo no se puede dar por sabido.
 *
 * Lo que se manda por una pasarela de terceros sale del proyecto. El aviso de
 * privacidad está junto a la variable, en .env.example.
 */
const pasarela = (env: Record<string, string | undefined>): Proveedor[] => {
  const base = env['AI_GATEWAY_BASE_URL']
  const clave = env['AI_GATEWAY_API_KEY']
  const modelos = (env['AI_GATEWAY_VISION_MODELS'] ?? '')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean)
  if (!base || !clave || modelos.length === 0) return []
  return [
    {
      nombre: env['AI_GATEWAY_NAME'] ?? 'pasarela',
      base: base.replace(/\/$/, ''),
      clave,
      reserva: modelos,
      extras: {},
      maxTokens: 2048,
    },
  ]
}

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
          // Gemma tiene en la API de Gemini su propio cupo: si los Flash agotan
          // el suyo, lee Gemma antes de bajar a otro proveedor.
          /^gemma-\d+-[23]\db-it$/,
        ],
        /tts|audio|image|live|embed/,
      ).slice(0, 6),
    extras: { reasoning_effort: 'low' },
    // Su razonamiento, aunque sea poco, cuenta dentro de este tope.
    maxTokens: 4096,
  },
  {
    // Cupo gratuito amplio, pero de pocas peticiones por segundo: su 429 se
    // pasa en un par de segundos, no en los quince que se esperan a ciegas.
    nombre: 'Mistral',
    enfriarS: 3,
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
    maxTokens: 2048,
  },
  // Groq ya no lee capturas. Su qwen se inventó la cuenta en las tres lecturas
  // que hizo en el sexto análisis (@eden.roganfantil, @eden.rojopinfant,
  // @eden.usapanama) y cada una costaba una relectura. Su cupo gratuito, además,
  // da para una captura por minuto.
  {
    nombre: 'OpenRouter',
    base: 'https://openrouter.ai/api/v1',
    clave: env['OPENROUTER_API_KEY'],
    reserva: ['google/gemma-4-31b-it:free'],
    // Solo gratuitos que declaran aceptar imágenes: nada de pago sin permiso.
    // Y solo modelos conocidos: uno cualquiera (ling-3.0-flash-vl) se inventó
    // dos cuentas y un «KIDS - MEXICO» en capturas de una tienda de Barinas.
    elegir: (ms) =>
      ordenar(
        ms.filter(gratisConImagen).map(idDe),
        [/gemma-4-31b/, /gemma-4-26b/, /gemini/, /qwen/, /llama-4/, /mistral/, /nemotron.*omni/],
        /safety|guard|lyria/,
      ).slice(0, 4),
    extras: { reasoning: { effort: 'none' } },
    maxTokens: 2048,
  },
  ...pasarela(env),
  {
    // De pago y verificado el 12/09/2026: `deepseek-flash` acepta imágenes y
    // cuesta 0,15 $ por millón de tokens de entrada en horas valle; no hay plan
    // gratuito y el `deepseek-v4-pro` no lee imágenes. Entra solo con el
    // pestillo abierto, así que tener la clave puesta no gasta nada por sí sola.
    nombre: 'DeepSeek',
    dePago: true,
    base: 'https://api.deepseek.com',
    clave: env['DEEPSEEK_API_KEY'],
    reserva: ['deepseek-flash'],
    extras: {},
    maxTokens: 2048,
  },
  {
    // Respaldo. En producción, llama-4-scout leyó cuatro capturas inventando
    // cuentas y cifras. Entra solo si los demás no pueden y su lectura se
    // marca como poco fiable para que el análisis no la tome al pie de la letra.
    nombre: 'Cloudflare',
    base: `https://api.cloudflare.com/client/v4/accounts/${env['CLOUDFLARE_ACCOUNT_ID']}/ai/v1`,
    clave: env['CLOUDFLARE_ACCOUNT_ID'] ? env['CLOUDFLARE_API_TOKEN'] : undefined,
    reserva: [
      '@cf/mistralai/mistral-small-3.1-24b-instruct',
      '@cf/meta/llama-4-scout-17b-16e-instruct',
      '@cf/google/gemma-3-12b-it',
    ],
    extras: {},
    maxTokens: 2048,
    respaldo: true,
  },
]

/**
 * Los que pueden usarse ahora: con su clave puesta y, si cuestan dinero, con el
 * pestillo abierto. Una clave de pago configurada no es permiso para gastar.
 */
export const activos = (env: Record<string, string | undefined> = process.env): Proveedor[] =>
  PROVEEDORES(env).filter((p) => p.clave && (!p.dePago || env['ALLOW_PAID_MODELS'] === 'true'))

const cacheModelos = new Map<string, { hasta: number; ids: string[] }>()
// Modelos sin cupo del día, entre peticiones: la instancia se reutiliza y el
// análisis siguiente no vuelve a preguntar lo que ya se sabe.
const sinCupo = new Map<string, number>()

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
  return `${status} ${typeof m === 'string' ? m : ''}`
    .replace(
      /,? ?please check your plan and billing details\.?|(?:for more information on this error|to monitor your current usage), head to:? \S+/gi,
      '',
    )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 400)
}

/** Lee «Limit 1000, Used 530, Requested 592» de los 429 de Groq. */
function cupoDe(motivo: string): { limite: number; usado: number; pedido: number } | null {
  const m = motivo.match(/Limit\W+(\d+)\W+Used\W+(\d+)\W+Requested\W+(\d+)/i)
  return m ? { limite: Number(m[1]), usado: Number(m[2]), pedido: Number(m[3]) } : null
}

/** Segundos hasta que el cupo por minuto deja sitio a lo pedido; si no se sabe, a ojo. */
function esperaPorDefecto(r: { status: number; motivo: string }): number {
  const cupo = cupoDe(r.motivo)
  if (cupo) return Math.ceil(((cupo.usado + cupo.pedido - cupo.limite) / cupo.limite) * 60) + 2
  return r.status === 429 ? 15 : 6
}

/**
 * Qué hacer con un fallo.
 *
 * - `clave`: rechazada. Fuera el proveedor entero.
 * - `tokens`: el tope de salida no cabe en su cupo. Se repite con menos.
 * - `enfriar`: «ahora no» (503, o 429 por minuto). Se aparta y se vuelve.
 * - `modelo`: este modelo no sirve (404, 400, vacío, cupo del día). Fuera él.
 */
export function clasificar(
  status: number,
  motivo: string,
): 'clave' | 'tokens' | 'enfriar' | 'modelo' {
  if (status === 401 || status === 403) return 'clave'
  if (status === 413 || status === 429) {
    // «Limit 1000, Used 530, Requested 592»: lo pedido cabe en un minuto vacío.
    // No sobra tope: falta esperar a que el minuto se vacíe.
    const cupo = cupoDe(motivo)
    if (cupo && cupo.usado > 0 && cupo.pedido <= cupo.limite) return 'enfriar'
    if (/too large|max_tokens|OTPM/i.test(motivo)) return 'tokens'
    // El cupo del día no vuelve esperando unos segundos.
    if (/per ?day|daily|RPD|PerDay|cupo diario/i.test(motivo)) return 'modelo'
    return 'enfriar'
  }
  if ([408, 500, 502, 503, 504, 529].includes(status)) return 'enfriar'
  return 'modelo'
}

/** La cuenta (@usuario) de la sección PANTALLA de una lectura, sin arroba y en minúsculas. */
export function cuentaDe(texto: string): string | null {
  const pantalla = texto.split(/\bCIFRAS\b/)[0] ?? ''
  const m = pantalla.match(/@([\w.]{1,30})/)
  return m ? m[1]!.replace(/\.+$/, '').toLowerCase() || null : null
}

/** La cuenta que repiten al menos dos lecturas sin que otra la iguale; si no, null. */
export function cuentaMayoritaria(cuentas: (string | null)[]): string | null {
  const votos = new Map<string, number>()
  for (const c of cuentas) if (c) votos.set(c, (votos.get(c) ?? 0) + 1)
  const [primera, segunda] = [...votos].sort((a, b) => b[1] - a[1])
  if (!primera || primera[1] < 2 || primera[1] === segunda?.[1]) return null
  return primera[0]
}

// Sin valores de ejemplo: qwen copió «1,2 mil seguidores», «345 Me gusta»,
// «12 publicaciones» y «hace 3 días» en una captura que no tenía ninguna cifra.
const INSTRUCCION = [
  'Transcribe esta captura de pantalla de una red social para alguien que no puede verla.',
  'No opines ni evalúes: solo describe lo que se ve. No inventes nada: si algo no se lee con claridad, escribe «no se lee» en vez de adivinar. Lo que no aparece en esta captura no se describe: una cuadrícula sin cabecera no tiene seguidores, biografía ni pie de foto.',
  'Ignora la interfaz del dispositivo y del navegador: barra de tareas, hora y fecha del sistema, pestañas, menús y los enlaces del pie de la red (Información, Ayuda, Privacidad…). De la barra de direcciones, solo la cuenta.',
  'Responde en español, en texto plano, con estas secciones:',
  'PANTALLA: qué es (perfil, publicación, reel, historia, estadísticas, comentarios, cuadrícula…), de qué red y de qué cuenta (@usuario tal como se lee; si no se lee entero, «no se lee»).',
  'CIFRAS: solo las métricas de la red con su etiqueta, copiadas tal cual aparecen en esta captura (seguidores, seguidos, publicaciones, me gusta, vistas, comentarios, antigüedad). Teléfonos, precios, fechas, horas y códigos NO son métricas: van en TEXTOS. Si no hay ninguna, escribe «ninguna». Si una no se lee bien, añade (?).',
  'TEXTOS: los textos visibles copiados letra a letra, con sus acentos, eñes y emojis: nombre, biografía, teléfono o WhatsApp, enlace, pie de foto, textos sobre las imágenes, hashtags, comentarios y botones.',
  'VISUAL: qué muestra cada imagen o miniatura, en orden (producto, personas, fondo, colores, estilo, calidad, texto en portada). En una cuadrícula, di qué miniaturas llevan icono de reel (triángulo de reproducción) o de carrusel (cuadrados superpuestos). En una publicación abierta, cuántos puntos de carrusel hay. Nombra un personaje o una marca solo si su nombre se lee o es inconfundible; si dudas, describe el dibujo sin nombrarlo.',
].join('\n')

type Respuesta = { texto: string } | { status: number; motivo: string; esperaS: number | null }

async function pedir(
  p: Proveedor,
  modelo: string,
  img: Imagen,
  conExtras: boolean,
  ms: number,
  maxTokens: number,
): Promise<Respuesta> {
  const r = await fetch(`${p.base}/chat/completions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${p.clave}`, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(Math.max(1_000, ms)),
    body: JSON.stringify({
      model: modelo,
      temperature: 0.1,
      max_tokens: maxTokens,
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
  if (!r.ok) {
    // Cuánto esperar: la cabecera estándar, o el «retryDelay» que manda Gemini.
    const cabecera = Number(r.headers.get('retry-after'))
    const gemini = JSON.stringify(cuerpo ?? '').match(/retryDelay\W+(\d+(?:\.\d+)?)s/)
    const esperaS = cabecera > 0 ? cabecera : gemini ? Number(gemini[1]) : null
    // Gemini dice «You exceeded your current quota» igual por minuto que por
    // día, y solo el quotaId del cuerpo los distingue. Tomado por pasajero, el
    // del día se esperaba tres veces por modelo en el sexto análisis.
    const diario = /PerDay/.test(JSON.stringify(cuerpo ?? ''))
    return {
      status: r.status,
      motivo: (diario ? 'cupo diario agotado · ' : '') + motivoDe(cuerpo, r.status),
      esperaS,
    }
  }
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
      esperaS: null,
    }
  }
  return { texto: texto.slice(0, 6000) }
}

const dormir = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms))

/**
 * Transcribe cada captura con el primer modelo que funcione. Nunca lanza: lo
 * que no se pudo leer queda en `fallos`, con el motivo de cada intento.
 */
export async function transcribirCapturas(
  capturas: Imagen[],
  // La página tiene 300 s: quedan 120 para el análisis y el guardado.
  plazoMs = 180_000,
  /** La cuenta del enlace, si lo hay: la que deben mostrar las capturas. */
  cuentaEsperada?: string | null,
): Promise<{ lecturas: Lectura[]; fallos: string[] }> {
  const proveedores = activos()
  if (capturas.length === 0) return { lecturas: [], fallos: [] }
  if (proveedores.length === 0) {
    return {
      lecturas: [],
      fallos: [
        'No hay ningún modelo de visión: falta GOOGLE_AI_API_KEY, MISTRAL_API_KEY u OPENROUTER_API_KEY.',
      ],
    }
  }
  // Presupuesto total: si los reintentos se comen la duración de la función,
  // se corta sin guardar nada y no se ve ni el fallo.
  const limite = Date.now() + plazoMs
  const listas = await Promise.all(proveedores.map(modelosDe))
  const candidatos: Candidato[] = proveedores.flatMap((p, i) =>
    (listas[i] ?? []).map((modelo) => ({ p, modelo })),
  )
  const deRespaldo = (c: Candidato) => c.p.respaldo === true || esPequeno(c.modelo)
  const fiables = candidatos.filter((c) => !deRespaldo(c))
  // Entre los respaldos, primero los grandes.
  const respaldos = candidatos
    .filter(deRespaldo)
    .sort((a, b) => Number(esPequeno(a.modelo)) - Number(esPequeno(b.modelo)))
  const fallos: string[] = []
  const anotar = (m: string) => {
    const t = m.slice(0, 180)
    if (fallos.length < 24 && !fallos.includes(t)) fallos.push(t)
  }

  // Lo definitivo: un modelo que no sirve no se repite con la captura
  // siguiente, así la primera que funciona marca el camino de las demás.
  const caidos = new Set<string>()
  const descartados = new Set<string>()
  const sinExtras = new Set<string>()
  const tokens = new Map<string, number>()
  // Lo pasajero: hasta cuándo se aparta un proveedor (429) o un modelo (5xx),
  // y cuántas veces le ha pasado, para no insistir sin fin.
  const enfriando = new Map<string, number>()
  const pasajeros = new Map<string, number>()

  const id = (c: Candidato) => `${c.p.nombre}/${c.modelo}`
  const vivo = (c: Candidato) =>
    !caidos.has(c.p.nombre) && !descartados.has(id(c)) && (sinCupo.get(id(c)) ?? 0) < Date.now()
  const libreDesde = (c: Candidato) =>
    Math.max(enfriando.get(c.p.nombre) ?? 0, enfriando.get(id(c)) ?? 0)

  async function probar(img: Imagen, lista: Candidato[]) {
    for (const c of lista) {
      const { p, modelo } = c
      const nombre = id(c)
      if (!vivo(c) || libreDesde(c) > Date.now()) continue
      if (limite - Date.now() < 10_000) {
        anotar('se acabó el tiempo antes de leer todas las capturas')
        return null
      }
      // Una transcripción tarda 5-20 s. Quien pasa de 35 está saturado: esperarle
      // 60 s dos veces dejó dos capturas sin leer en producción.
      const plazo = () => Math.min(35_000, limite - Date.now())
      const tope = () => tokens.get(nombre) ?? p.maxTokens
      try {
        let r = await pedir(p, modelo, img, !sinExtras.has(nombre), plazo(), tope())
        if (
          'status' in r &&
          r.status === 400 &&
          !sinExtras.has(nombre) &&
          Object.keys(p.extras).length > 0
        ) {
          sinExtras.add(nombre)
          r = await pedir(p, modelo, img, false, plazo(), tope())
        }
        if ('status' in r && clasificar(r.status, r.motivo) === 'tokens') {
          // Si el mensaje dice el límite, se pide por debajo; si no, la mitad.
          const limiteDicho = Number(r.motivo.match(/limit\D{0,3}(\d{3,6})/i)?.[1])
          const menos = Math.floor(
            limiteDicho > 0 ? Math.min(tope() / 2, limiteDicho * 0.8) : tope() / 2,
          )
          if (menos >= 500) {
            tokens.set(nombre, menos)
            r = await pedir(p, modelo, img, !sinExtras.has(nombre), plazo(), menos)
          }
        }
        if ('texto' in r) return { modelo: nombre, texto: r.texto }

        anotar(`${nombre}: ${r.motivo}`)
        const clase = clasificar(r.status, r.motivo)
        if (clase === 'clave') {
          caidos.add(p.nombre)
        } else if (clase !== 'enfriar' || (r.esperaS ?? 0) > 60) {
          // Lo que no vuelve en un minuto («reintenta en 3 h», cupo del día)
          // no merece la espera: fuera este modelo, los demás siguen.
          descartados.add(nombre)
          if (/cupo diario/.test(r.motivo)) sinCupo.set(nombre, Date.now() + 3_600_000)
        } else {
          const veces = (pasajeros.get(nombre) ?? 0) + 1
          pasajeros.set(nombre, veces)
          if (veces >= (p.enfriarS ? 8 : 3)) descartados.add(nombre)
          // Se aparta el modelo, no el proveedor: en Gemini y Groq cada modelo
          // tiene su propio cupo, y otro del mismo proveedor puede estar libre.
          else
            enfriando.set(
              nombre,
              Date.now() + (r.esperaS ?? p.enfriarS ?? esperaPorDefecto(r)) * 1000,
            )
        }
      } catch (err) {
        const tiempo = err instanceof Error && err.name === 'TimeoutError'
        if (tiempo) {
          // Un modelo colgado suele tener a sus hermanos igual: se aparta el
          // proveedor medio minuto y prueban los demás. A la segunda, fuera.
          const veces = (pasajeros.get(nombre) ?? 0) + 1
          pasajeros.set(nombre, veces)
          if (veces >= 2) descartados.add(nombre)
          enfriando.set(p.nombre, Date.now() + 30_000)
        } else descartados.add(nombre)
        anotar(
          `${nombre}: ${tiempo ? 'no respondió a tiempo' : err instanceof Error ? err.message : String(err)}`,
        )
      }
    }
    return null
  }

  // `sin`: proveedor que no debe leerla (el que se inventó la lectura anterior).
  async function leerUna(img: Imagen, sin?: string): Promise<Omit<Lectura, 'captura'> | null> {
    const otro = (c: Candidato) => c.p.nombre !== sin
    const buenos = fiables.filter(otro)
    // Varias vueltas por los fiables, esperando a que se enfríen, antes de
    // aceptar una lectura de respaldo.
    const VUELTAS = 4
    for (let vuelta = 0; vuelta < VUELTAS; vuelta++) {
      const r = await probar(img, buenos)
      if (r) return { ...r, confianza: 'alta' }
      const pendientes = buenos
        .filter(vivo)
        .map(libreDesde)
        .filter((t) => t > Date.now())
      // Tras la última vuelta no se espera: no quedaría intento que aprovecharlo.
      if (pendientes.length === 0 || vuelta === VUELTAS - 1) break
      const espera = Math.min(...pendientes) - Date.now()
      // Esperar solo si después queda tiempo de sobra para leer.
      if (limite - Date.now() < espera + 30_000) break
      await dormir(espera)
    }
    const r = await probar(img, respaldos.filter(otro))
    return r ? { ...r, confianza: 'baja' } : null
  }

  const lecturas: Lectura[] = []
  const apuntar = (n: number, r: Omit<Lectura, 'captura'> | null) => {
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

  // Las capturas de un análisis son de una misma cuenta: la del enlace o, sin
  // enlace, la que repiten las demás. La lectura que dice otra se la inventó.
  // Se relee con otro proveedor y, si tampoco cuadra, se descarta: marcarla
  // como poco fiable no bastaba. En producción, la de @eden.kids.mx traía
  // además la Virgen de Guadalupe, y el análisis la usó igual.
  const esperada =
    cuentaEsperada?.toLowerCase() || cuentaMayoritaria(lecturas.map((l) => cuentaDe(l.texto)))
  if (esperada) {
    for (const l of [...lecturas]) {
      const cuenta = cuentaDe(l.texto)
      if (!cuenta || cuenta === esperada) continue
      anotar(`captura ${l.captura}: ${l.modelo} leyó @${cuenta} en vez de @${esperada}; se relee`)
      const otra = await leerUna(capturas[l.captura - 1]!, l.modelo.split('/')[0])
      const i = lecturas.indexOf(l)
      if (otra && (cuentaDe(otra.texto) ?? esperada) === esperada) {
        lecturas[i] = { captura: l.captura, ...otra }
      } else {
        lecturas.splice(i, 1)
        anotar(`captura ${l.captura}: descartada, ninguna lectura muestra @${esperada}`)
      }
    }
  }
  return { lecturas: lecturas.sort((a, b) => a.captura - b.captura), fallos }
}
