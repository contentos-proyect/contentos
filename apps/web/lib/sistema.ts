import 'server-only'
import { db, mediaStack, modelRouter } from './engine'

/**
 * Qué tiene el sistema conectado y qué le falta.
 *
 * Todo sale de preguntarle a los propios adaptadores, no de una lista escrita
 * a mano: si un proveedor dice que no está disponible, aquí sale que no lo
 * está y con su motivo. Una pantalla de estado que se mantiene aparte de la
 * realidad acaba mintiendo el día que más falta hace que no lo haga.
 */

export interface Proveedor {
  nombre: string
  para: string
  disponible: boolean
  motivo?: string
  gratis: boolean
  usadoHoy: number
  limiteDiario: number | null
  /** Qué hay que hacer si no está. */
  comoActivar?: string
}

export interface EstadoSistema {
  proveedores: Proveedor[]
  pestilloDePago: boolean
  baseLocal: boolean
  carrilPesado: { configurado: boolean; motivo: string }
}

const COMO_ACTIVAR: Record<string, string> = {
  groq: 'Clave gratuita y sin tarjeta en console.groq.com/keys → GROQ_API_KEY',
  'groq-whisper': 'Misma clave que el modelo de texto de Groq → GROQ_API_KEY',
  gemini: 'Clave gratuita en aistudio.google.com/apikey → GOOGLE_AI_API_KEY',
  'gemini-ocr': 'Misma clave que Gemini → GOOGLE_AI_API_KEY',
  cloudflare: 'Cuenta gratuita en Cloudflare → CLOUDFLARE_ACCOUNT_ID y CLOUDFLARE_API_TOKEN',
  'cloudflare-whisper':
    'Cuenta gratuita en Cloudflare → CLOUDFLARE_ACCOUNT_ID y CLOUDFLARE_API_TOKEN',
  'cloudflare-flux': 'Cuenta gratuita en Cloudflare → CLOUDFLARE_ACCOUNT_ID y CLOUDFLARE_API_TOKEN',
  'openrouter-free': 'Clave gratuita en openrouter.ai/keys → OPENROUTER_API_KEY',
  ollama: 'Solo si quieres correr un modelo en tu propio ordenador. No hace falta.',
}

export async function estadoSistema(): Promise<EstadoSistema> {
  const database = await db()

  const usoHoy = await database.withSystem((sql) =>
    sql.query<{ provider: string; requests: number }>(
      `select provider, requests from provider_usage where day = current_date`,
    ),
  )
  const porProveedor = new Map(usoHoy.map((u) => [u.provider, u.requests]))

  const proveedores: Proveedor[] = []

  // --- Modelos de texto ---
  const router = await modelRouter()
  for (const tier of ['fast', 'deep'] as const) {
    const candidatos = await router.candidatos(tier)
    for (const p of candidatos) {
      if (proveedores.some((x) => x.nombre === p.name)) continue
      proveedores.push({
        nombre: p.name,
        para: 'escribir y clasificar',
        disponible: true,
        gratis: p.free,
        usadoHoy: porProveedor.get(p.name) ?? 0,
        limiteDiario: null,
      })
    }
  }

  // --- Multimedia ---
  const media = await mediaStack()
  const grupos: [
    string,
    {
      name: string
      free: boolean
      dailyLimit: number | null
      isAvailable(): Promise<{ ok: boolean; reason?: string }>
    }[],
  ][] = [
    ['transcribir vídeo', media.transcription],
    ['entender vídeo e imágenes', media.multimodal],
    ['generar imágenes', media.imageGen],
    ['leer texto de imágenes', media.ocr],
  ]
  for (const [para, lista] of grupos) {
    for (const p of lista) {
      const d = await p.isAvailable()
      proveedores.push({
        nombre: p.name,
        para,
        disponible: d.ok,
        ...(d.reason ? { motivo: d.reason } : {}),
        gratis: p.free,
        usadoHoy: porProveedor.get(p.name) ?? 0,
        limiteDiario: p.dailyLimit,
        ...(COMO_ACTIVAR[p.name] ? { comoActivar: COMO_ACTIVAR[p.name]! } : {}),
      })
    }
  }

  // --- FFmpeg: la única pieza que no necesita nada ---
  const sonda = await media.probe.isAvailable()
  proveedores.unshift({
    nombre: 'FFmpeg',
    para: 'sondar, cortar y montar vídeo',
    disponible: sonda.ok,
    ...(sonda.reason ? { motivo: sonda.reason } : {}),
    gratis: true,
    usadoHoy: 0,
    limiteDiario: null,
  })

  const repo = process.env['GITHUB_REPOSITORY']
  const token = process.env['GITHUB_DISPATCH_TOKEN']

  return {
    proveedores,
    pestilloDePago: process.env['ALLOW_PAID_MODELS'] === 'true',
    baseLocal: !process.env['DATABASE_URL'],
    carrilPesado: {
      configurado: Boolean(repo && token),
      motivo: repo
        ? token
          ? `Se despierta solo en ${repo}`
          : 'Falta GITHUB_DISPATCH_TOKEN'
        : 'Falta GITHUB_REPOSITORY y GITHUB_DISPATCH_TOKEN',
    },
  }
}
