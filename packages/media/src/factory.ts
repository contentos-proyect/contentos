import type {
  ImageGenProvider,
  MultimodalProvider,
  OcrProvider,
  SpeechProvider,
  TranscriptionProvider,
} from './ports'
import { MediaProbe } from './probe/probe'
import {
  CloudflareImageGen,
  CloudflareSpeech,
  CloudflareTranscription,
} from './providers/cloudflare'
import { GeminiMultimodal, GeminiOcr } from './providers/gemini'
import { ElevenLabsSpeech } from './providers/elevenlabs'
import { GroqTranscription } from './providers/groq'
import { bancosDesdeEntorno, type BancoDeMedios } from './bancos'

/**
 * Arma la capa multimedia desde el entorno.
 *
 * El ORDEN de cada lista es la preferencia por calidad; el filtro de coste y
 * disponibilidad lo aplica `chooseProvider` después. Aquí solo se declara qué
 * existe.
 *
 * Todo lo listado es de capa gratuita y **ninguno pide tarjeta**. Sin ninguna
 * clave configurada el sistema arranca igual: la sonda de FFmpeg funciona sola
 * y lo que necesita modelo lo dice claramente.
 */
export interface EnvLike {
  [key: string]: string | undefined
}

export interface MediaStack {
  probe: MediaProbe
  transcription: TranscriptionProvider[]
  multimodal: MultimodalProvider[]
  imageGen: ImageGenProvider[]
  /** Voz en off, en orden de preferencia. */
  speech: SpeechProvider[]
  ocr: OcrProvider[]
  /** Bancos de vídeos y fotos gratuitos, con clave puesta o no (`configurado()`). */
  bancos: BancoDeMedios[]
  allowPaid: boolean
  /**
   * Pestillo solo para la voz: pagar la voz no abre los modelos de texto de
   * pago, que es lo que haría `ALLOW_PAID_MODELS`.
   */
  allowPaidVoice?: boolean
}

export function buildMediaStack(env: EnvLike = process.env): MediaStack {
  const gemini = new GeminiMultimodal({
    apiKey: env['GOOGLE_AI_API_KEY'],
    ...(env['GOOGLE_AI_MODEL'] ? { model: env['GOOGLE_AI_MODEL'] } : {}),
  })

  const cloudflare = {
    accountId: env['CLOUDFLARE_ACCOUNT_ID'],
    apiToken: env['CLOUDFLARE_API_TOKEN'],
  }

  return {
    probe: new MediaProbe(env['FFMPEG_PATH']),

    // Groq primero: gana en calidad Y en velocidad, y su cuota diaria es la
    // más holgada de las tres.
    transcription: [
      new GroqTranscription({ apiKey: env['GROQ_API_KEY'] }),
      new CloudflareTranscription(cloudflare),
    ],

    multimodal: [gemini],

    imageGen: [new CloudflareImageGen(cloudflare)],

    // ElevenLabs primero, solo si tiene clave: de pago, así que además necesita
    // ALLOW_PAID_VOICE. Aura-2 después: voces nativas en español y duración
    // exacta por bytes; es también lo que habla si se acaban los créditos.
    // MeloTTS detrás, por si Aura falla o cambia; peor voz, pero voz.
    speech: [
      ...(env['ELEVENLABS_API_KEY']
        ? [
            new ElevenLabsSpeech({
              apiKey: env['ELEVENLABS_API_KEY'],
              voice: env['ELEVENLABS_VOICE_ID'],
              model: env['ELEVENLABS_MODEL'],
              ...(env['ELEVENLABS_DAILY_LIMIT']
                ? { dailyLimit: Number(env['ELEVENLABS_DAILY_LIMIT']) }
                : {}),
            }),
          ]
        : []),
      new CloudflareSpeech({
        ...cloudflare,
        ...(env['CONTENTOS_VOZ'] ? { voice: env['CONTENTOS_VOZ'] } : {}),
      }),
      new CloudflareSpeech({ ...cloudflare, speechModel: '@cf/myshell-ai/melotts' }),
    ],

    // Gemini lee mejor el texto sobre imagen compleja, que es el caso real:
    // rótulos y fotogramas, no documentos escaneados.
    ocr: [new GeminiOcr(gemini)],

    // Material libre para los fondos: Pexels primero (mejor vertical), Pixabay
    // de respaldo. Sin clave, la lista sigue ahí y cada uno dice que no.
    bancos: bancosDesdeEntorno(env as Record<string, string | undefined>),

    // Comparación estricta: '1', 'yes' o 'TRUE' dejan el pestillo cerrado.
    // Ante la duda, no se gasta.
    allowPaid: env['ALLOW_PAID_MODELS'] === 'true',
    allowPaidVoice: env['ALLOW_PAID_VOICE'] === 'true',
  }
}

/** Resumen legible de qué hay disponible, para el panel y los logs. */
export async function describeStack(stack: MediaStack): Promise<string> {
  const partes: string[] = []
  const sonda = await stack.probe.isAvailable()
  partes.push(`sonda: ${sonda.ok ? `FFmpeg ${sonda.version ?? ''}`.trim() : 'NO disponible'}`)

  const listar = async (
    etiqueta: string,
    ps: readonly { name: string; isAvailable(): Promise<{ ok: boolean }> }[],
  ) => {
    const activos: string[] = []
    for (const p of ps) if ((await p.isAvailable()).ok) activos.push(p.name)
    partes.push(`${etiqueta}: ${activos.length > 0 ? activos.join(', ') : 'sin configurar'}`)
  }

  await listar('transcripción', stack.transcription)
  await listar('multimodal', stack.multimodal)
  await listar('imagen', stack.imageGen)
  await listar('voz', stack.speech)
  return partes.join(' · ')
}
