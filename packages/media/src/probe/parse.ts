/**
 * Sondas de FFmpeg: constructores de argumentos y parsers, todo PURO.
 *
 * Separado de la ejecución a propósito, igual que el compilador de vídeo: los
 * errores de esta capa están en los formatos de salida y en las unidades, no en
 * el proceso. Probarlos sin binario es lo que da cobertura real.
 *
 * Estas sondas son la primera capa del pipeline y la más importante para el
 * coste: **escenas, silencios y sonoridad cuestan cero y reducen a un puñado
 * de fotogramas lo que después se manda a un modelo**.
 */

export interface MediaInfo {
  durationMs: number
  hasVideo: boolean
  hasAudio: boolean
  width: number | null
  height: number | null
  fps: number | null
  videoCodec: string | null
  audioCodec: string | null
  audioSampleRate: number | null
  bitrateKbps: number | null
}

const hmsToMs = (h: string, m: string, s: string): number =>
  (Number(h) * 3600 + Number(m) * 60 + Number(s)) * 1000

/**
 * Lee la información del medio del stderr de `ffmpeg -i`.
 *
 * Se parsea la salida de `ffmpeg` en vez de usar `ffprobe` porque el paquete
 * `ffmpeg-static` **solo distribuye ffmpeg**. Añadir `ffprobe-static` sería
 * otra dependencia y otro binario que versionar para obtener lo mismo.
 */
export function parseMediaInfo(stderr: string): MediaInfo {
  const info: MediaInfo = {
    durationMs: 0,
    hasVideo: false,
    hasAudio: false,
    width: null,
    height: null,
    fps: null,
    videoCodec: null,
    audioCodec: null,
    audioSampleRate: null,
    bitrateKbps: null,
  }

  const dur = /Duration:\s*(\d+):(\d+):(\d+\.?\d*)/.exec(stderr)
  if (dur) info.durationMs = Math.round(hmsToMs(dur[1]!, dur[2]!, dur[3]!))

  const br = /bitrate:\s*(\d+)\s*kb\/s/.exec(stderr)
  if (br) info.bitrateKbps = Number(br[1])

  const video = /Stream #\d+:\d+.*?:\s*Video:\s*([a-z0-9_]+)/i.exec(stderr)
  if (video) {
    info.hasVideo = true
    info.videoCodec = video[1] ?? null
    // La resolución puede venir seguida de [SAR ...]; se toma la primera
    // coincidencia WxH de la línea de vídeo.
    const lineaVideo = stderr.slice(video.index, video.index + 400)
    const dims = /\b(\d{2,5})x(\d{2,5})\b/.exec(lineaVideo)
    if (dims) {
      info.width = Number(dims[1])
      info.height = Number(dims[2])
    }
    const fps = /([\d.]+)\s*fps/.exec(lineaVideo)
    if (fps) info.fps = Number(fps[1])
  }

  const audio = /Stream #\d+:\d+.*?:\s*Audio:\s*([a-z0-9_]+)/i.exec(stderr)
  if (audio) {
    info.hasAudio = true
    info.audioCodec = audio[1] ?? null
    const lineaAudio = stderr.slice(audio.index, audio.index + 300)
    const hz = /(\d{4,6})\s*Hz/.exec(lineaAudio)
    if (hz) info.audioSampleRate = Number(hz[1])
  }

  return info
}

/** Instantes (ms) donde cambia el plano, según `showinfo`. */
export function parseSceneChanges(stderr: string): number[] {
  const tiempos: number[] = []
  const re = /pts_time:([\d.]+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(stderr)) !== null) {
    const s = Number(m[1])
    if (Number.isFinite(s)) tiempos.push(Math.round(s * 1000))
  }
  return [...new Set(tiempos)].sort((a, b) => a - b)
}

export interface SilenceRange {
  fromMs: number
  toMs: number
  durationMs: number
}

/**
 * Tramos de silencio, según `silencedetect`.
 *
 * Un `silence_start` sin su `silence_end` significa que el silencio llega
 * hasta el final del archivo; se cierra con la duración total si se conoce.
 */
export function parseSilences(stderr: string, totalDurationMs?: number): SilenceRange[] {
  const rangos: SilenceRange[] = []
  let abierto: number | null = null

  for (const linea of stderr.split('\n')) {
    const inicio = /silence_start:\s*(-?[\d.]+)/.exec(linea)
    if (inicio) {
      abierto = Math.max(0, Math.round(Number(inicio[1]) * 1000))
      continue
    }
    const fin = /silence_end:\s*([\d.]+)/.exec(linea)
    if (fin && abierto !== null) {
      const toMs = Math.round(Number(fin[1]) * 1000)
      rangos.push({ fromMs: abierto, toMs, durationMs: toMs - abierto })
      abierto = null
    }
  }

  if (abierto !== null && totalDurationMs && totalDurationMs > abierto) {
    rangos.push({ fromMs: abierto, toMs: totalDurationMs, durationMs: totalDurationMs - abierto })
  }
  return rangos
}

export interface Loudness {
  /** Sonoridad integrada en LUFS. */
  inputI: number
  /** Rango de sonoridad. */
  inputLra: number
  /** Pico real en dBTP. */
  inputTp: number
  /** Cuánto hay que corregir para llegar al objetivo de plataforma. */
  offsetDb: number
}

/** Objetivo de las plataformas sociales. Referencia habitual del sector. */
export const TARGET_LUFS = -14

/** Lee el bloque JSON que imprime `loudnorm=print_format=json`. */
export function parseLoudnorm(stderr: string): Loudness | null {
  // El bloque es el ÚLTIMO objeto JSON del stderr; se busca desde el final
  // porque antes puede haber otras llaves en mensajes del propio ffmpeg.
  const inicio = stderr.lastIndexOf('{')
  if (inicio === -1) return null
  const bloque = stderr.slice(inicio)
  const cierre = bloque.indexOf('}')
  if (cierre === -1) return null

  try {
    const json = JSON.parse(bloque.slice(0, cierre + 1)) as Record<string, string>
    const num = (k: string): number => Number(json[k])
    const inputI = num('input_i')
    if (!Number.isFinite(inputI)) return null
    return {
      inputI,
      inputLra: Number.isFinite(num('input_lra')) ? num('input_lra') : 0,
      inputTp: Number.isFinite(num('input_tp')) ? num('input_tp') : 0,
      offsetDb: Number((TARGET_LUFS - inputI).toFixed(2)),
    }
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Constructores de argumentos
// ---------------------------------------------------------------------------

export const mediaInfoArgs = (input: string): string[] => ['-hide_banner', '-i', input]

/**
 * Detección de cambio de plano.
 *
 * El umbral por defecto (0,35) está calibrado para vídeo hablado: más bajo
 * detecta cada parpadeo de la cámara, más alto se pierde los cortes suaves.
 */
export const sceneArgs = (input: string, threshold = 0.35): string[] => [
  '-hide_banner',
  '-i',
  input,
  '-vf',
  `select='gt(scene,${threshold})',showinfo`,
  '-f',
  'null',
  '-',
]

export const silenceArgs = (input: string, noiseDb = -35, minDurS = 0.6): string[] => [
  '-hide_banner',
  '-i',
  input,
  '-af',
  `silencedetect=noise=${noiseDb}dB:d=${minDurS}`,
  '-f',
  'null',
  '-',
]

export const loudnormArgs = (input: string): string[] => [
  '-hide_banner',
  '-i',
  input,
  '-af',
  `loudnorm=I=${TARGET_LUFS}:TP=-1.5:LRA=11:print_format=json`,
  '-f',
  'null',
  '-',
]

/** Un fotograma en el instante pedido, escalado para no pesar de más. */
export const keyframeArgs = (
  input: string,
  atMs: number,
  output: string,
  width = 640,
): string[] => [
  '-y',
  '-hide_banner',
  '-loglevel',
  'error',
  // `-ss` ANTES de `-i` hace búsqueda rápida por keyframe: en un vídeo de una
  // hora la diferencia es de segundos a milisegundos.
  '-ss',
  (atMs / 1000).toFixed(3),
  '-i',
  input,
  '-frames:v',
  '1',
  '-vf',
  `scale=${width}:-2`,
  '-q:v',
  '4',
  output,
]

/**
 * Extrae el audio listo para transcribir.
 *
 * 16 kHz mono es exactamente lo que consumen los modelos de la familia Whisper;
 * mandar más es tirar ancho de banda y acercarse al límite de tamaño del
 * proveedor sin ganar una palabra de precisión.
 */
export const extractAudioArgs = (input: string, output: string): string[] => [
  '-y',
  '-hide_banner',
  '-loglevel',
  'error',
  '-i',
  input,
  '-vn',
  '-ac',
  '1',
  '-ar',
  '16000',
  '-c:a',
  'libmp3lame',
  '-b:a',
  '64k',
  output,
]

/** Limpieza y nivelado de voz, todo con filtros nativos. */
export const cleanAudioArgs = (input: string, output: string, offsetDb = 0): string[] => [
  '-y',
  '-hide_banner',
  '-loglevel',
  'error',
  '-i',
  input,
  '-af',
  [
    // Corta el retumbe de sala y el ruido de manipulación por debajo de la voz.
    'highpass=f=80',
    // Reductor de ruido por FFT: conservador, para no producir el típico
    // sonido metálico de una limpieza agresiva.
    'afftdn=nf=-25',
    ...(offsetDb !== 0 ? [`volume=${offsetDb.toFixed(2)}dB`] : []),
    // Red de seguridad: nada debe pasar de -1 dBTP tras el ajuste.
    'alimiter=limit=0.891',
  ].join(','),
  output,
]

// ---------------------------------------------------------------------------
// Derivación de momentos
// ---------------------------------------------------------------------------

export interface Segment {
  fromMs: number
  toMs: number
  /** Por qué se marcó: sirve para explicar la elección después. */
  reason: 'speech' | 'scene' | 'dense'
  score: number
}

/**
 * Deduce los tramos con voz a partir de los silencios.
 *
 * Es el complemento exacto: lo que no es silencio, es habla. Sirve para no
 * transcribir tramos vacíos y para recortar clips que no empiecen a media
 * palabra.
 */
export function speechSegments(
  silences: readonly SilenceRange[],
  totalDurationMs: number,
  minSegmentMs = 800,
): Segment[] {
  const segmentos: Segment[] = []
  let cursor = 0
  for (const s of [...silences].sort((a, b) => a.fromMs - b.fromMs)) {
    if (s.fromMs - cursor >= minSegmentMs) {
      segmentos.push({ fromMs: cursor, toMs: s.fromMs, reason: 'speech', score: 1 })
    }
    cursor = Math.max(cursor, s.toMs)
  }
  if (totalDurationMs - cursor >= minSegmentMs) {
    segmentos.push({ fromMs: cursor, toMs: totalDurationMs, reason: 'speech', score: 1 })
  }
  return segmentos
}

/**
 * Elige en qué instantes sacar fotograma.
 *
 * Prioriza los cambios de plano —que es donde cambia lo que se ve— y rellena
 * con un reparto uniforme si hay pocos. El tope es deliberado: lo que abarata
 * la llamada al modelo multimodal es mandarle POCAS imágenes buenas, no todas.
 */
export function pickKeyframeTimes(
  scenes: readonly number[],
  durationMs: number,
  max = 8,
): number[] {
  const elegidos = new Set<number>()

  // Nunca el fotograma 0 exacto: suele ser negro o una claqueta.
  const primero = Math.min(1000, Math.round(durationMs * 0.02))
  elegidos.add(primero)

  for (const s of scenes) {
    if (elegidos.size >= max) break
    if (s > primero + 500) elegidos.add(s)
  }

  if (elegidos.size < max) {
    const faltan = max - elegidos.size
    const paso = durationMs / (faltan + 1)
    for (let i = 1; i <= faltan; i++) {
      const t = Math.round(paso * i)
      // No se añade uno pegado a otro ya elegido: dos fotogramas casi iguales
      // ocupan cuota y no aportan información nueva.
      if (![...elegidos].some((e) => Math.abs(e - t) < 1500)) elegidos.add(t)
    }
  }

  return [...elegidos].sort((a, b) => a - b).slice(0, max)
}
