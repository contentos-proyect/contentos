/**
 * ¿Qué hay configurado, y de eso qué funciona DE VERDAD?
 *
 *   npm run doctor            comprueba de verdad, contra cada proveedor
 *   npm run doctor -- --local no toca la red: solo formato y presencia
 *
 * Existe porque el sistema confunde dos cosas distintas. Todos los proveedores
 * implementan `isAvailable()` así:
 *
 *     return this.config.apiKey ? { ok: true } : { ok: false, reason: … }
 *
 * O sea: «hay una cadena en la variable». Una clave caducada, revocada, copiada
 * a medias o de otro proyecto pasa esa prueba y el sistema la da por buena hasta
 * que falla el primer trabajo de verdad —encolado, con su fila, su gasto
 * apuntado y su error a las tres de la mañana—. Esto pregunta al proveedor.
 *
 * Reglas que se respetan aquí y que conviene no perder:
 *
 * - **Ni un secreto en pantalla.** Se enseñan los cuatro últimos caracteres,
 *   que sirven para reconocer cuál es; los primeros no sirven para nada y
 *   ayudan a quien mire por encima del hombro.
 * - **Solo lecturas.** Ninguna comprobación genera, publica, sube ni gasta
 *   cuota: son listados y verificaciones de credencial. Pasar el doctor no
 *   consume neuronas de Cloudflare ni tokens de nadie.
 * - **Nada de pago se toca sin pestillo.** Con ALLOW_PAID_MODELS cerrado, las
 *   claves de pago se declaran pero no se llaman.
 * - **Las URLs no se inventan.** Cada una sale del código que ya existe
 *   (packages/adapters, packages/media, apps/web/lib/vision.ts) o de la
 *   documentación oficial verificada el 14/09/2026, y está anotada abajo.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..')
const SIN_RED = process.argv.includes('--local')
const PLAZO_MS = 12_000

/* ------------------------------------------------------------------ entorno */

/**
 * Lee `.env.local` sin dependencias.
 *
 * Next lo carga solo, pero un script de node no: sin esto el doctor diría «no
 * configurado» de todo lo que sí está puesto, que es el peor fallo posible en
 * una herramienta cuyo trabajo es decir la verdad sobre el estado.
 */
function leerEnv(fichero) {
  let texto
  try {
    texto = readFileSync(join(raiz, fichero), 'utf8')
  } catch {
    return {}
  }
  const salida = {}
  for (const linea of texto.split(/\r?\n/)) {
    const m = linea.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/)
    if (!m) continue
    let valor = m[2].trim()
    if (
      (valor.startsWith('"') && valor.endsWith('"')) ||
      (valor.startsWith("'") && valor.endsWith("'"))
    ) {
      valor = valor.slice(1, -1)
    }
    salida[m[1]] = valor
  }
  return salida
}

// El entorno real manda sobre el fichero: así `DATABASE_URL=… npm run doctor`
// comprueba lo que se le pase sin tocar nada.
const env = { ...leerEnv('.env.local'), ...process.env }

/* -------------------------------------------------------------------- pinta */

const ESTADOS = {
  verificado: { icono: '✅', texto: 'VERIFICADO' },
  configurado: { icono: '🟡', texto: 'CONFIGURADO' },
  ausente: { icono: '⬜', texto: 'NO CONFIGURADO' },
  rechazado: { icono: '❌', texto: 'RECHAZADO' },
  dudoso: { icono: '⚠️ ', texto: 'SIN COMPROBAR' },
}

const enmascarar = (s) => (!s ? '—' : s.length <= 8 ? '••••••••' : `••••${s.slice(-4)}`)

const filas = []
const apuntar = (bloque, nombre, estado, detalle) => filas.push({ bloque, nombre, estado, detalle })

/* ------------------------------------------------------------------ llamada */

/**
 * Una GET y su veredicto. No reintenta: el doctor informa, no insiste.
 *
 * 401 y 403 son lo único que significa «esta credencial no vale». Un 429 dice
 * que la clave es buena y que hoy ya se usó; un 5xx o un timeout dicen que el
 * proveedor está mal, no la clave. Confundirlos mandaría a Alberto a regenerar
 * una clave que funciona perfectamente.
 */
async function sondear(url, cabeceras) {
  try {
    const r = await fetch(url, {
      headers: cabeceras,
      signal: AbortSignal.timeout(PLAZO_MS),
      cache: 'no-store',
    })
    if (r.ok) return { clase: 'verificado', detalle: `HTTP ${r.status}`, respuesta: r }
    if (r.status === 401 || r.status === 403) {
      const cuerpo = await r.text().catch(() => '')
      const pista = cuerpo.replace(/\s+/g, ' ').slice(0, 120)
      return { clase: 'rechazado', detalle: `HTTP ${r.status} · la credencial no vale · ${pista}` }
    }
    if (r.status === 429) {
      return { clase: 'verificado', detalle: 'HTTP 429 · la clave vale; hoy ya se ha usado' }
    }
    return { clase: 'dudoso', detalle: `HTTP ${r.status} · el proveedor no contesta bien` }
  } catch (err) {
    const timeout = err instanceof Error && err.name === 'TimeoutError'
    return {
      clase: 'dudoso',
      detalle: timeout ? `no respondió en ${PLAZO_MS / 1000} s` : String(err?.message ?? err),
    }
  }
}

/* ------------------------------------------------------------- comprobantes */

/**
 * Un proveedor que habla el dialecto de OpenAI: su listado de modelos exige la
 * clave, así que un 200 demuestra que la clave vale. La excepción es
 * OpenRouter, cuyo `/models` es público —un 200 ahí no demuestra nada— y por
 * eso usa `/key`, que sí pide credencial
 * (https://openrouter.ai/docs/api_reference/limits, verificado el 14/09/2026).
 */
const PROVEEDORES_MODELO = [
  {
    bloque: 'Modelos de texto y visión',
    nombre: 'Google AI Studio (Gemini)',
    variables: ['GOOGLE_AI_API_KEY'],
    // Base OpenAI-compatible, la misma que usa apps/web/lib/vision.ts.
    url: 'https://generativelanguage.googleapis.com/v1beta/openai/models',
    auth: (k) => ({ authorization: `Bearer ${k}` }),
    capacidades: 'texto · multimodal · OCR · visión',
  },
  {
    bloque: 'Modelos de texto y visión',
    nombre: 'Groq',
    variables: ['GROQ_API_KEY'],
    // packages/adapters/src/models/factory.ts y packages/media/src/providers/groq.ts.
    url: 'https://api.groq.com/openai/v1/models',
    auth: (k) => ({ authorization: `Bearer ${k}` }),
    capacidades: 'texto · transcripción (Whisper)',
  },
  {
    bloque: 'Modelos de texto y visión',
    nombre: 'OpenRouter',
    variables: ['OPENROUTER_API_KEY'],
    url: 'https://openrouter.ai/api/v1/key',
    auth: (k) => ({ authorization: `Bearer ${k}` }),
    capacidades: 'texto · visión (modelos :free)',
  },
  {
    bloque: 'Modelos de texto y visión',
    nombre: 'Mistral',
    variables: ['MISTRAL_API_KEY'],
    // apps/web/lib/vision.ts.
    url: 'https://api.mistral.ai/v1/models',
    auth: (k) => ({ authorization: `Bearer ${k}` }),
    capacidades: 'visión (respaldo para leer capturas)',
  },
  {
    bloque: 'Modelos de pago (bajo pestillo)',
    nombre: 'DeepSeek',
    variables: ['DEEPSEEK_API_KEY'],
    url: 'https://api.deepseek.com/models',
    auth: (k) => ({ authorization: `Bearer ${k}` }),
    dePago: true,
    capacidades: 'texto · visión',
  },
  {
    bloque: 'Modelos de pago (bajo pestillo)',
    nombre: 'OpenAI',
    variables: ['OPENAI_API_KEY'],
    url: 'https://api.openai.com/v1/models',
    auth: (k) => ({ authorization: `Bearer ${k}` }),
    dePago: true,
    capacidades: 'texto',
  },
  {
    bloque: 'Modelos de pago (bajo pestillo)',
    nombre: 'Anthropic',
    variables: ['ANTHROPIC_API_KEY'],
    url: 'https://api.anthropic.com/v1/models',
    // Anthropic no usa Bearer: cabecera propia y versión obligatoria.
    auth: (k) => ({ 'x-api-key': k, 'anthropic-version': '2023-06-01' }),
    dePago: true,
    capacidades: 'texto',
  },
]

async function comprobarModelos() {
  const pestillo = env['ALLOW_PAID_MODELS'] === 'true'
  for (const p of PROVEEDORES_MODELO) {
    const clave = env[p.variables[0]]
    if (!clave) {
      apuntar(p.bloque, p.nombre, 'ausente', `falta ${p.variables[0]} · ${p.capacidades}`)
      continue
    }
    if (p.dePago && !pestillo) {
      apuntar(
        p.bloque,
        p.nombre,
        'configurado',
        `${enmascarar(clave)} · pestillo cerrado: no se llama ni para comprobar`,
      )
      continue
    }
    if (SIN_RED) {
      apuntar(p.bloque, p.nombre, 'configurado', `${enmascarar(clave)} · sin comprobar (--local)`)
      continue
    }
    const r = await sondear(p.url, p.auth(clave))
    apuntar(p.bloque, p.nombre, r.clase, `${enmascarar(clave)} · ${r.detalle} · ${p.capacidades}`)
  }
}

/**
 * Cloudflare Workers AI: generación de imagen y respaldo de transcripción.
 *
 * Se verifica el token contra el endpoint oficial de verificación
 * (GET /user/tokens/verify — developers.cloudflare.com, verificado el
 * 14/09/2026), que no consume neuronas. El identificador de cuenta se comprueba
 * aparte: un token válido con la cuenta equivocada falla igual, y el mensaje de
 * Workers AI en ese caso no lo dice.
 */
async function comprobarCloudflare() {
  const bloque = 'Imagen y transcripción'
  const cuenta = env['CLOUDFLARE_ACCOUNT_ID']
  const token = env['CLOUDFLARE_API_TOKEN']
  if (!cuenta || !token) {
    const faltan = [!cuenta && 'CLOUDFLARE_ACCOUNT_ID', !token && 'CLOUDFLARE_API_TOKEN']
      .filter(Boolean)
      .join(' y ')
    apuntar(bloque, 'Cloudflare Workers AI', 'ausente', `falta ${faltan} · imagen y audio`)
    return
  }
  if (SIN_RED) {
    apuntar(bloque, 'Cloudflare Workers AI', 'configurado', `${enmascarar(token)} · sin comprobar`)
    return
  }
  const r = await sondear('https://api.cloudflare.com/client/v4/user/tokens/verify', {
    authorization: `Bearer ${token}`,
  })
  if (r.clase !== 'verificado') {
    apuntar(bloque, 'Cloudflare Workers AI', r.clase, `${enmascarar(token)} · ${r.detalle}`)
    return
  }
  const cuerpo = await r.respuesta.json().catch(() => null)
  const estado = cuerpo?.result?.status
  if (estado && estado !== 'active') {
    apuntar(bloque, 'Cloudflare Workers AI', 'rechazado', `el token está «${estado}»`)
    return
  }
  // El formato del identificador de cuenta es 32 hexadecimales. Comprobarlo aquí
  // evita el error más común: pegar el identificador de zona, que se parece.
  const formato = /^[0-9a-f]{32}$/i.test(cuenta)
  apuntar(
    bloque,
    'Cloudflare Workers AI',
    formato ? 'verificado' : 'dudoso',
    formato
      ? `token activo · cuenta ${enmascarar(cuenta)}`
      : `token activo, pero CLOUDFLARE_ACCOUNT_ID no parece un identificador de cuenta (32 hex)`,
  )
}

/**
 * La clave maestra de las credenciales (ADR-0008).
 *
 * Se comprueba lo único que se puede comprobar sin base de datos: que el
 * material sirve para cifrar y descifrar, y que los datos asociados atan de
 * verdad —cambiar el proyecto tiene que hacer que NO descifre—. Ese segundo
 * caso es el que sostiene el aislamiento entre proyectos, así que se ejercita
 * en vez de darse por hecho.
 *
 * El algoritmo se reescribe aquí a propósito, en vez de importar
 * packages/core: así esto comprueba la CLAVE, no el código que ya se prueba
 * solo en crypto.test.ts.
 */
function comprobarKek() {
  const bloque = 'Cifrado y secretos'
  const bruto = env['CONTENTOS_KEK']?.trim()
  if (!bruto) {
    apuntar(
      bloque,
      'CONTENTOS_KEK',
      'ausente',
      'sin ella no se guarda ni se lee NINGUNA credencial de cuenta',
    )
    return
  }
  if (!/^[0-9a-f]{64}$/i.test(bruto)) {
    apuntar(
      bloque,
      'CONTENTOS_KEK',
      'rechazado',
      `tiene ${bruto.length} caracteres y hacen falta 64 hexadecimales (32 bytes)`,
    )
    return
  }
  const kek = Buffer.from(bruto, 'hex')
  const aad = (p) => Buffer.from(`${p} youtube principal`, 'utf8')
  try {
    const nonce = randomBytes(12)
    const c = createCipheriv('aes-256-gcm', kek, nonce)
    c.setAAD(aad('proyecto-a'))
    const cifrado = Buffer.concat([
      c.update('secreto de prueba', 'utf8'),
      c.final(),
      c.getAuthTag(),
    ])

    const abrir = (proyecto) => {
      const d = createDecipheriv('aes-256-gcm', kek, nonce)
      d.setAAD(aad(proyecto))
      d.setAuthTag(cifrado.subarray(cifrado.length - 16))
      return Buffer.concat([
        d.update(cifrado.subarray(0, cifrado.length - 16)),
        d.final(),
      ]).toString('utf8')
    }

    if (abrir('proyecto-a') !== 'secreto de prueba') throw new Error('ida y vuelta distinta')
    let aisla = false
    try {
      abrir('proyecto-b')
    } catch {
      aisla = true
    }
    if (!aisla) throw new Error('el mismo cifrado se abre desde otro proyecto')
    apuntar(bloque, 'CONTENTOS_KEK', 'verificado', 'cifra, descifra y aísla por proyecto')
  } catch (err) {
    apuntar(bloque, 'CONTENTOS_KEK', 'rechazado', String(err?.message ?? err))
  }
}

/**
 * GitHub: el carril pesado, y de paso si se pueden leer los registros de la CI.
 *
 * Lo segundo no lo usa el producto, lo uso yo: sin permiso de Actions, un fallo
 * de la CI solo se ve por correo y hay que reconstruirlo commit a commit desde
 * casa. Sale aquí porque es la misma credencial y la misma pantalla.
 */
async function comprobarGitHub() {
  const bloque = 'Carril pesado (GitHub Actions)'
  const repo = env['GITHUB_REPOSITORY']
  const token = env['GITHUB_DISPATCH_TOKEN']
  if (!repo || !token) {
    apuntar(
      bloque,
      'GITHUB_DISPATCH_TOKEN',
      'ausente',
      'sin esto el trabajo largo espera a que lo drene alguien (npm run worker:heavy)',
    )
    return
  }
  if (SIN_RED) {
    apuntar(bloque, 'GITHUB_DISPATCH_TOKEN', 'configurado', `${enmascarar(token)} · sin comprobar`)
    return
  }
  const cab = {
    authorization: `Bearer ${token}`,
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
    'user-agent': 'contentos-doctor',
  }
  const r = await sondear(`https://api.github.com/repos/${repo}`, cab)
  if (r.clase !== 'verificado') {
    apuntar(bloque, 'GITHUB_DISPATCH_TOKEN', r.clase, `${repo} · ${r.detalle}`)
    return
  }
  const cuerpo = await r.respuesta.json().catch(() => null)
  const escribe = cuerpo?.permissions?.push === true
  apuntar(
    bloque,
    'GITHUB_DISPATCH_TOKEN',
    escribe ? 'verificado' : 'rechazado',
    escribe
      ? `${repo} · con permiso de escritura en Contents`
      : `${repo} · el token LEE pero no escribe: repository_dispatch fallará`,
  )

  const actions = await sondear(`https://api.github.com/repos/${repo}/actions/workflows`, cab)
  apuntar(
    bloque,
    'Leer los registros de la CI',
    actions.clase === 'verificado' ? 'verificado' : 'ausente',
    actions.clase === 'verificado'
      ? 'el token tiene permiso de Actions: los fallos de CI se leen desde aquí'
      : `${actions.detalle} · falta el permiso Actions (Read) en el token`,
  )
}

/** La base de datos: si hay URL, se conecta de verdad. */
async function comprobarBase() {
  const bloque = 'Base de datos'
  const url = env['DATABASE_URL']
  if (!url) {
    apuntar(bloque, 'DATABASE_URL', 'ausente', 'modo local con PGlite sobre ./.data/contentos')
    return
  }
  const puerto = url.match(/:(\d{2,5})\//)?.[1]
  const modo =
    puerto === '6543'
      ? 'pooler en modo transacción'
      : `PUERTO ${puerto ?? '?'} · el modo sesión rompe el aislamiento por RLS (ver .env.example)`
  if (SIN_RED) {
    apuntar(bloque, 'DATABASE_URL', 'configurado', `${modo} · sin comprobar`)
    return
  }
  try {
    const { default: pg } = await import('pg')
    const cliente = new pg.Client({ connectionString: url, connectionTimeoutMillis: PLAZO_MS })
    await cliente.connect()
    const { rows } = await cliente.query(
      `select count(*)::int as n from information_schema.tables where table_schema = 'public'`,
    )
    await cliente.end()
    apuntar(bloque, 'DATABASE_URL', 'verificado', `conecta · ${rows[0].n} tablas · ${modo}`)
  } catch (err) {
    apuntar(bloque, 'DATABASE_URL', 'rechazado', `${String(err?.message ?? err)} · ${modo}`)
  }
}

/**
 * Lo que no se puede comprobar sin una persona delante.
 *
 * Un `client_id` de OAuth no se valida con una llamada: se valida conectando
 * una cuenta, que abre una ventana y pide permiso. Decir «verificado» de esto
 * sería exactamente lo que este script existe para no hacer.
 */
function comprobarOauthYPestillos() {
  const oauth = [
    ['Google (YouTube y Drive)', ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']],
    ['Meta (Instagram y Facebook)', ['META_APP_ID', 'META_APP_SECRET']],
    ['TikTok', ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET']],
  ]
  for (const [nombre, variables] of oauth) {
    const puestas = variables.filter((v) => env[v])
    if (puestas.length === 0) {
      apuntar('Cuentas (OAuth)', nombre, 'ausente', `faltan ${variables.join(' y ')}`)
    } else if (puestas.length < variables.length) {
      const falta = variables.find((v) => !env[v])
      apuntar('Cuentas (OAuth)', nombre, 'rechazado', `falta ${falta}: con una sola no se conecta`)
    } else {
      apuntar(
        'Cuentas (OAuth)',
        nombre,
        'configurado',
        'se verifica conectando la cuenta en Conexiones; una app no se valida por HTTP',
      )
    }
  }

  const url = env['CONTENTOS_URL'] ?? 'http://localhost:3100'
  apuntar(
    'Cuentas (OAuth)',
    'URI de redirección',
    env['CONTENTOS_URL'] ? 'configurado' : 'ausente',
    `${url}/api/oauth/<plataforma>/callback · tiene que coincidir EXACTAMENTE con la registrada`,
  )

  for (const [nombre, variable, abierto] of [
    ['Publicar de verdad', 'PUBLISH_LIVE', env['PUBLISH_LIVE'] === 'true'],
    ['Gastar dinero', 'ALLOW_PAID_MODELS', env['ALLOW_PAID_MODELS'] === 'true'],
  ]) {
    apuntar(
      'Pestillos',
      nombre,
      abierto ? 'configurado' : 'ausente',
      abierto
        ? `${variable}=true · ABIERTO`
        : `${variable} cerrado · ${variable === 'PUBLISH_LIVE' ? 'todo sale al canal de ensayo' : 'los proveedores de pago se ignoran'}`,
    )
  }

  apuntar(
    'Cifrado y secretos',
    'WORKER_SECRET',
    env['WORKER_SECRET'] ? 'configurado' : 'ausente',
    env['WORKER_SECRET']
      ? 'protege /api/worker/tick · el mismo valor va en el vault de Supabase'
      : 'sin él, el reloj de Supabase no puede despertar al motor',
  )
}

/* -------------------------------------------------------------------- salida */

function pintar() {
  const anchoNombre = Math.max(...filas.map((f) => f.nombre.length))
  let bloqueActual = null
  for (const f of filas) {
    if (f.bloque !== bloqueActual) {
      bloqueActual = f.bloque
      console.log(`\n  ${bloqueActual}`)
    }
    const e = ESTADOS[f.estado]
    console.log(
      `    ${e.icono} ${f.nombre.padEnd(anchoNombre)}  ${e.texto.padEnd(14)} ${f.detalle}`,
    )
  }

  const cuenta = (estado) => filas.filter((f) => f.estado === estado).length
  console.log(
    `\n  ${cuenta('verificado')} verificadas · ${cuenta('configurado')} configuradas sin verificar · ` +
      `${cuenta('rechazado')} rechazadas · ${cuenta('dudoso')} sin poder comprobar · ` +
      `${cuenta('ausente')} sin configurar`,
  )
  if (SIN_RED) console.log('  (modo --local: no se ha llamado a ningún proveedor)')
  console.log('\n  Qué falta y cómo se pone: docs/ACCIONES_DE_ALBERTO.md\n')
  // Una credencial rechazada es un error de verdad: está puesta y no vale. Que
  // falte no lo es —el sistema arranca sin ninguna— y por eso no tumba nada.
  return cuenta('rechazado') > 0 ? 1 : 0
}

console.log('\n  ContentOS · estado real de las credenciales')
console.log(
  `  ${SIN_RED ? 'Sin red' : 'Preguntando a cada proveedor'} · .env.local ${Object.keys(leerEnv('.env.local')).length > 0 ? 'leído' : 'NO existe'}`,
)

comprobarKek()
await comprobarBase()
await comprobarModelos()
await comprobarCloudflare()
await comprobarGitHub()
comprobarOauthYPestillos()

process.exit(pintar())
