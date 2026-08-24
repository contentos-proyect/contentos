import { spawn } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { ContentOsError } from '@contentos/core'

/**
 * Resolución y ejecución de FFmpeg.
 *
 * Vive en `@contentos/media` y no en `@contentos/video` porque FFmpeg es un
 * primitivo de medios, no una herramienta de composición: lo usan la sonda, la
 * extracción de audio, la limpieza y el render. Tenerlo en un solo sitio evita
 * dos resolutores que se desincronizan.
 */

export interface RunResult {
  code: number
  stdout: string
  stderr: string
}

/**
 * Localiza el binario. En orden:
 *   1. lo que diga la configuración
 *   2. `FFMPEG_PATH` del entorno
 *   3. el binario de `ffmpeg-static` (npm, sin pasos manuales)
 *   4. `ffmpeg` del PATH del sistema
 */
export async function resolveFfmpeg(explicit?: string): Promise<string | null> {
  if (explicit) return explicit
  if (process.env['FFMPEG_PATH']) return process.env['FFMPEG_PATH']
  try {
    const mod = (await import('ffmpeg-static')) as unknown as { default?: string }
    const ruta = mod.default ?? (mod as unknown as string)
    if (typeof ruta === 'string' && ruta.length > 0) {
      await stat(ruta)
      return ruta
    }
  } catch {
    // no instalado: se prueba el PATH
  }
  return new Promise((resolve) => {
    const p = spawn('ffmpeg', ['-version'], { shell: process.platform === 'win32' })
    p.on('error', () => resolve(null))
    p.on('close', (code) => resolve(code === 0 ? 'ffmpeg' : null))
  })
}

export async function ffmpegVersion(bin: string): Promise<string | undefined> {
  const r = await runFfmpeg(bin, ['-version'], { allowFailure: true })
  return /ffmpeg version (\S+)/.exec(r.stdout + r.stderr)?.[1]
}

export interface RunOptions {
  cwd?: string
  timeoutMs?: number
  signal?: AbortSignal
  /**
   * Varias sondas terminan con código != 0 por diseño (`-f null -` sin salida
   * real, o `-i` sin comando). Lo que interesa es lo que escribieron en stderr.
   */
  allowFailure?: boolean
}

export async function runFfmpeg(
  bin: string,
  args: readonly string[],
  opts: RunOptions = {},
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, [...args], {
      shell: false,
      ...(opts.cwd ? { cwd: opts.cwd } : {}),
    })
    let stdout = ''
    let stderr = ''

    const timeout = setTimeout(() => {
      proc.kill('SIGKILL')
      reject(
        new ContentOsError(`FFmpeg superó el tiempo máximo (${opts.timeoutMs ?? 300_000}ms)`, {
          class: 'retryable',
          provider: 'ffmpeg',
        }),
      )
    }, opts.timeoutMs ?? 300_000)

    opts.signal?.addEventListener('abort', () => {
      clearTimeout(timeout)
      proc.kill('SIGKILL')
    })

    // Se acota lo que se guarda: el stderr de ffmpeg en un vídeo largo son
    // megas de progreso, y un error acaba siendo un volcado ilegible.
    proc.stdout.on('data', (d) => (stdout = (stdout + String(d)).slice(-200_000)))
    proc.stderr.on('data', (d) => (stderr = (stderr + String(d)).slice(-200_000)))

    proc.on('error', (err) => {
      clearTimeout(timeout)
      reject(
        new ContentOsError(`No se pudo ejecutar FFmpeg: ${err.message}`, {
          class: 'terminal',
          provider: 'ffmpeg',
          cause: err,
        }),
      )
    })

    proc.on('close', (code) => {
      clearTimeout(timeout)
      if (code === 0 || opts.allowFailure) {
        resolve({ code: code ?? -1, stdout, stderr })
        return
      }
      reject(
        new ContentOsError(
          `FFmpeg terminó con código ${code}: ${stderr.split('\n').filter(Boolean).slice(-3).join(' | ')}`,
          { class: 'retryable', provider: 'ffmpeg', detail: { code } },
        ),
      )
    })
  })
}
