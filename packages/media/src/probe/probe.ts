import { mkdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { ContentOsError } from '@contentos/core'
import { resolveFfmpeg, runFfmpeg } from '../ffmpeg'
import { argsLienzo, type PlanLienzo } from '../lienzo'
import {
  cleanAudioArgs,
  extractAudioArgs,
  keyframeArgs,
  loudnormArgs,
  mediaInfoArgs,
  parseLoudnorm,
  parseMediaInfo,
  parseSceneChanges,
  parseSilences,
  pickKeyframeTimes,
  sceneArgs,
  silenceArgs,
  speechSegments,
  type Loudness,
  type MediaInfo,
  type Segment,
  type SilenceRange,
} from './parse'

/**
 * La primera capa del pipeline, y la que decide el coste de todas las demás.
 *
 * Todo lo que hay aquí cuesta **cero**: ni claves, ni cuotas, ni tokens. Su
 * trabajo es reducir un archivo de cientos de megas a un puñado de señales
 * —duración, escenas, silencios, sonoridad, ocho fotogramas— que después caben
 * de sobra en una sola llamada gratuita a un modelo.
 */

export interface ProbeResult {
  info: MediaInfo
  scenes: number[]
  silences: SilenceRange[]
  speech: Segment[]
  loudness: Loudness | null
  /** Fracción del total que es habla. Señal barata de "densidad" del material. */
  speechRatio: number
}

export interface Keyframe {
  atMs: number
  path: string
  base64: string
  bytes: number
}

export class MediaProbe {
  constructor(private readonly binaryPath?: string) {}

  async isAvailable(): Promise<{ ok: boolean; reason?: string; version?: string }> {
    const bin = await resolveFfmpeg(this.binaryPath)
    if (!bin) {
      return {
        ok: false,
        reason:
          'FFmpeg no encontrado. Se instala con `npm i ffmpeg-static -w @contentos/media` ' +
          'o se indica su ruta en FFMPEG_PATH.',
      }
    }
    const { ffmpegVersion } = await import('../ffmpeg')
    const version = await ffmpegVersion(bin)
    return version ? { ok: true, version } : { ok: true }
  }

  private async bin(): Promise<string> {
    const b = await resolveFfmpeg(this.binaryPath)
    if (!b) {
      throw new ContentOsError('FFmpeg no está disponible', {
        class: 'terminal',
        provider: 'ffmpeg',
      })
    }
    return b
  }

  /** Metadatos básicos. `-i` sin comando termina en error por diseño. */
  async info(filePath: string, signal?: AbortSignal): Promise<MediaInfo> {
    const r = await runFfmpeg(await this.bin(), mediaInfoArgs(filePath), {
      allowFailure: true,
      ...(signal ? { signal } : {}),
    })
    const info = parseMediaInfo(r.stderr)
    if (info.durationMs === 0) {
      throw new ContentOsError(`No se pudo leer la duración de ${filePath}`, {
        class: 'terminal',
        provider: 'ffmpeg',
        detail: { stderr: r.stderr.slice(-500) },
      })
    }
    return info
  }

  /**
   * Sonda completa. Las tres pasadas son independientes: si una falla, las
   * demás siguen valiendo, así que se degradan por separado en vez de tumbar
   * el análisis entero.
   */
  async probe(
    filePath: string,
    opts: { sceneThreshold?: number; signal?: AbortSignal } = {},
  ): Promise<ProbeResult> {
    const bin = await this.bin()
    const señal = opts.signal ? { signal: opts.signal } : {}
    const info = await this.info(filePath, opts.signal)

    let scenes: number[] = []
    if (info.hasVideo) {
      try {
        const r = await runFfmpeg(bin, sceneArgs(filePath, opts.sceneThreshold ?? 0.35), {
          allowFailure: true,
          ...señal,
        })
        scenes = parseSceneChanges(r.stderr)
      } catch {
        scenes = []
      }
    }

    let silences: SilenceRange[] = []
    let loudness: Loudness | null = null
    if (info.hasAudio) {
      try {
        const r = await runFfmpeg(bin, silenceArgs(filePath), { allowFailure: true, ...señal })
        silences = parseSilences(r.stderr, info.durationMs)
      } catch {
        silences = []
      }
      try {
        const r = await runFfmpeg(bin, loudnormArgs(filePath), { allowFailure: true, ...señal })
        loudness = parseLoudnorm(r.stderr)
      } catch {
        loudness = null
      }
    }

    const speech = speechSegments(silences, info.durationMs)
    const habla = speech.reduce((acc, s) => acc + (s.toMs - s.fromMs), 0)

    return {
      info,
      scenes,
      silences,
      speech,
      loudness,
      speechRatio: info.durationMs > 0 ? Number((habla / info.durationMs).toFixed(3)) : 0,
    }
  }

  /**
   * Saca fotogramas en los instantes que más información aportan.
   *
   * Se devuelven también en base64 porque su destino es el cuerpo de una
   * petición a un modelo multimodal, no el disco.
   */
  async keyframes(
    filePath: string,
    probe: ProbeResult,
    outDir: string,
    opts: { max?: number; width?: number; signal?: AbortSignal } = {},
  ): Promise<Keyframe[]> {
    if (!probe.info.hasVideo) return []
    const bin = await this.bin()
    await mkdir(outDir, { recursive: true })

    const tiempos = pickKeyframeTimes(probe.scenes, probe.info.durationMs, opts.max ?? 8)
    const frames: Keyframe[] = []

    for (const atMs of tiempos) {
      if (opts.signal?.aborted) break
      const path = join(outDir, `frame-${String(atMs).padStart(9, '0')}.jpg`)
      try {
        await runFfmpeg(bin, keyframeArgs(filePath, atMs, path, opts.width ?? 640), {
          ...(opts.signal ? { signal: opts.signal } : {}),
        })
        const bytes = await readFile(path)
        frames.push({ atMs, path, base64: bytes.toString('base64'), bytes: bytes.byteLength })
      } catch {
        // Un fotograma que no sale no invalida los demás: hacia el final del
        // archivo es normal que un instante concreto no tenga imagen.
      }
    }
    return frames
  }

  /** Audio listo para transcribir: 16 kHz mono, lo que consumen los Whisper. */
  async extractAudio(filePath: string, outPath: string, signal?: AbortSignal): Promise<number> {
    await mkdir(join(outPath, '..'), { recursive: true }).catch(() => undefined)
    await runFfmpeg(await this.bin(), extractAudioArgs(filePath, outPath), {
      ...(signal ? { signal } : {}),
    })
    return (await stat(outPath)).size
  }

  /**
   * Lleva una imagen al lienzo que dice el plan (ver `lienzo.ts`) y devuelve
   * lo que ocupa el resultado.
   *
   * Está en esta clase por lo mismo que `extractAudio` y `cleanAudio`: no es
   * una sonda, es FFmpeg, y tener un solo sitio donde se resuelve el binario
   * evita dos resolutores que se desincronizan.
   */
  async adaptarImagen(
    entrada: string,
    salida: string,
    plan: PlanLienzo,
    opts: { signal?: AbortSignal; calidad?: number } = {},
  ): Promise<number> {
    await mkdir(join(salida, '..'), { recursive: true }).catch(() => undefined)
    await runFfmpeg(await this.bin(), argsLienzo(entrada, salida, plan, opts.calidad ?? 2), {
      ...(opts.signal ? { signal: opts.signal } : {}),
    })
    return (await stat(salida)).size
  }

  /** Limpieza y nivelado de voz al objetivo de las plataformas. */
  async cleanAudio(
    filePath: string,
    outPath: string,
    offsetDb = 0,
    signal?: AbortSignal,
  ): Promise<number> {
    await runFfmpeg(await this.bin(), cleanAudioArgs(filePath, outPath, offsetDb), {
      ...(signal ? { signal } : {}),
    })
    return (await stat(outPath)).size
  }
}
