import 'server-only'
import { HUECOS, diaDeCuota, type Hueco } from '@contentos/core'
import { agrupar, type Proveedor, type Registro } from './agrupar'
import { db, mediaStack, modelRouter } from './engine'
import { PROVEEDORES as PROVEEDORES_VISION, activos as activosVision } from './vision'

/**
 * Qué tiene el sistema conectado y qué le falta.
 *
 * Todo sale de preguntarle a los propios adaptadores, no de una lista escrita
 * a mano: si un proveedor dice que no está disponible, aquí sale que no lo
 * está y con su motivo. Una pantalla de estado que se mantiene aparte de la
 * realidad acaba mintiendo el día que más falta hace que no lo haga.
 */

export type { Proveedor } from './agrupar'

export interface EstadoSistema {
  proveedores: Proveedor[]
  /** Lo que falta por construir, del catálogo de @contentos/core. */
  huecos: Hueco[]
  pestilloDePago: boolean
  /**
   * Si algo puede salir de verdad a internet (`PUBLISH_LIVE`).
   *
   * Es el otro pestillo, y el que no se puede deshacer: el de gasto cuesta
   * dinero, este cuesta un vídeo publicado. Se mira aquí porque esta pantalla es
   * donde se viene a saber qué puede hacer el sistema ahora mismo, y «puede
   * publicar» es lo más grande que cabe en esa respuesta.
   */
  pestilloDePublicacion: boolean
  baseLocal: boolean
  carrilPesado: { configurado: boolean; motivo: string }
}

/**
 * Qué hacer cuando falta uno, por identificador del catálogo.
 *
 * Una entrada por proveedor de verdad. Antes había cinco pares repetidos —uno
 * por cada nombre con el que se registraba— y mantener sincronizadas dos copias
 * del mismo texto era cuestión de tiempo.
 */
const COMO_ACTIVAR: Record<string, string> = {
  groq: 'Clave gratuita y sin tarjeta en console.groq.com/keys → GROQ_API_KEY',
  gemini: 'Clave gratuita en aistudio.google.com/apikey → GOOGLE_AI_API_KEY',
  mistral:
    'Clave gratuita en console.mistral.ai/api-keys → MISTRAL_API_KEY (en el plan gratuito Mistral puede entrenar con lo que se le manda)',
  cloudflare: 'Cuenta gratuita en Cloudflare → CLOUDFLARE_ACCOUNT_ID y CLOUDFLARE_API_TOKEN',
  'openrouter-free': 'Clave gratuita en openrouter.ai/keys → OPENROUTER_API_KEY',
  ollama: 'Solo si quieres correr un modelo en tu propio ordenador. No hace falta.',
  deepseek:
    'De pago, sin plan gratuito: DEEPSEEK_API_KEY y abrir el pestillo. Solo si alguna vez hace falta leer mucho de golpe.',
}

export async function estadoSistema(): Promise<EstadoSistema> {
  const database = await db()

  // El día se pregunta a `diaDeCuota`, NO a `current_date`: el router apunta el
  // gasto en UTC y la sesión de Postgres puede estar en otra zona. Aquí eso se
  // notaba de 19:00 a 23:59 hora de Lima, con la pantalla enseñando cero.
  const usoHoy = await database.withSystem((sql) =>
    sql.query<{ provider: string; requests: number }>(
      `select provider, requests from provider_usage where day = $1`,
      [diaDeCuota()],
    ),
  )
  const porProveedor = new Map(usoHoy.map((u) => [u.provider, u.requests]))

  const registros: Registro[] = []

  // --- FFmpeg: la única pieza que no necesita nada ---
  const media = await mediaStack()
  const sonda = await media.probe.isAvailable()
  registros.push({
    nombre: 'FFmpeg',
    que: 'sondar, cortar y montar vídeo',
    disponible: sonda.ok,
    ...(sonda.reason ? { motivo: sonda.reason } : {}),
    gratis: true,
    bolsa: 'ffmpeg',
    usadoHoy: 0,
    limiteDiario: null,
  })

  // --- Modelos de texto ---
  const router = await modelRouter()
  const vistos = new Set<string>()
  for (const tier of ['fast', 'deep'] as const) {
    const candidatos = await router.candidatos(tier)
    for (const p of candidatos) {
      if (vistos.has(p.name)) continue
      vistos.add(p.name)
      registros.push({
        nombre: p.name,
        que: 'escribir y clasificar',
        disponible: true,
        gratis: p.free,
        bolsa: p.name,
        usadoHoy: porProveedor.get(p.name) ?? 0,
        limiteDiario: null,
      })
    }
  }

  // --- Multimedia ---
  const grupos: [
    string,
    {
      name: string
      free: boolean
      dailyLimit: number | null
      quotaKey?: string
      isAvailable(): Promise<{ ok: boolean; reason?: string }>
    }[],
  ][] = [
    ['transcribir vídeo', media.transcription],
    ['entender vídeo e imágenes', media.multimodal],
    ['generar imágenes', media.imageGen],
    ['leer texto de imágenes', media.ocr],
  ]
  for (const [que, lista] of grupos) {
    for (const p of lista) {
      const d = await p.isAvailable()
      // La bolsa, no el nombre: gemini-ocr apunta su gasto bajo «gemini» y los
      // dos de Cloudflare bajo «cloudflare». Preguntando por el nombre, esta
      // pantalla decía 0 de 300 después de doscientas transcripciones.
      const bolsa = p.quotaKey ?? p.name
      const usadoHoy = porProveedor.get(bolsa) ?? 0
      // Y el que agotó su cuota no está disponible, aunque su clave esté
      // puesta: el selector de proveedores ya lo salta. Decir «conectado» de
      // algo que no va a elegirse es la misma mentira con otra cara.
      const agotado = p.dailyLimit !== null && usadoHoy >= p.dailyLimit
      registros.push({
        nombre: p.name,
        que,
        disponible: d.ok && !agotado,
        ...(agotado
          ? { motivo: `cuota diaria agotada (${usadoHoy}/${p.dailyLimit})` }
          : d.reason
            ? { motivo: d.reason }
            : {}),
        gratis: p.free,
        bolsa,
        usadoHoy,
        limiteDiario: p.dailyLimit,
      })
    }
  }

  // --- Leer capturas de pantalla ---
  // No salen del router de modelos: el lector mantiene su propia cadena porque
  // necesita cosas que el router no tiene (elegir modelo por modalidad, cupos
  // por modelo y por día, releer cuando un modelo se inventa la cuenta). Si no
  // se listaran aquí, esta pantalla diría que hay menos proveedores de los que
  // trabajan, que es lo que pasaba hasta hoy.
  const leen = new Set(activosVision().map((p) => p.nombre))
  for (const p of PROVEEDORES_VISION()) {
    const disponible = leen.has(p.nombre)
    registros.push({
      nombre: p.nombre,
      que: 'leer capturas de pantalla',
      disponible,
      ...(disponible
        ? {}
        : { motivo: p.clave ? 'de pago: el pestillo está cerrado' : 'falta la clave' }),
      gratis: !p.dePago,
      bolsa: p.nombre,
      usadoHoy: 0,
      limiteDiario: null,
    })
  }

  const repo = process.env['GITHUB_REPOSITORY']
  const token = process.env['GITHUB_DISPATCH_TOKEN']

  return {
    proveedores: agrupar(registros, COMO_ACTIVAR),
    huecos: HUECOS,
    pestilloDePago: process.env['ALLOW_PAID_MODELS'] === 'true',
    // La cadena exacta, igual que en `buildPublishStack`: un «1» no enciende
    // nada, y esta pantalla tiene que decir lo mismo que hará el motor.
    pestilloDePublicacion: process.env['PUBLISH_LIVE'] === 'true',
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
