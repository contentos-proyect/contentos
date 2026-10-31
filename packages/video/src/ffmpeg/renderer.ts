import { planDePeso } from '../ports'
import { spawn } from 'node:child_process'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { ContentOsError } from '@contentos/core'
import { sliceEdl } from '../edl'
import type {
  Availability,
  RenderCapabilities,
  RenderRequest,
  RenderResult,
  StillRequest,
  StillResult,
  VideoRenderer,
} from '../ports'
import { buildStillPlan } from '../still'
import { buildFfmpegPlan } from './plan'

/**
 * Motor auxiliar basado en FFmpeg.
 *
 * No es un adorno ni un plan B teórico: es el motor **sin ataduras de
 * licencia**. Remotion es gratuito para ti hoy, pero deja de serlo a partir de
 * 4 personas (ver LICENSING.md). Este camino funciona pase lo que pase.
 *
 * Con el texto generado como ASS y aplicado por libass cubre más de lo que
 * parecía: posicionado, fundidos, desplazamientos y resaltado palabra a palabra
 * por karaoke. Lo que no alcanza es el escalado y las transformaciones
 * compuestas que sí hace un navegador.
 */

const CAPACIDADES: RenderCapabilities = {
  // ASS aporta `\move` y `\fad`, así que hay desplazamiento y fundido reales.
  // Lo que no hay es escalado ni transformaciones compuestas.
  animatedText: true,
  // Karaoke ASS (`\k`): libass resalta palabra a palabra por su cuenta.
  highlightedCaptions: true,
  compositing: true,
  kenBurns: true,
  audioDucking: true,
  resumable: false,
}

export interface FfmpegOptions {
  /** Ruta al binario. Si no se indica, se busca automáticamente. */
  binaryPath?: string
  crf?: number
  preset?: string
  publicDir: string
  timeoutMs?: number
}

/**
 * Localiza FFmpeg. En orden:
 *   1. lo que diga la configuración
 *   2. `FFMPEG_PATH` del entorno
 *   3. el binario de `ffmpeg-static` (se instala con npm, sin pasos manuales)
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
    // no está instalado: se prueba el PATH
  }
  return new Promise((resolve) => {
    const p = spawn('ffmpeg', ['-version'], { shell: process.platform === 'win32' })
    p.on('error', () => resolve(null))
    p.on('close', (code) => resolve(code === 0 ? 'ffmpeg' : null))
  })
}

async function ffmpegVersion(bin: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const p = spawn(bin, ['-version'], { shell: false })
    let salida = ''
    p.stdout.on('data', (d) => (salida += String(d)))
    p.on('error', () => resolve(undefined))
    p.on('close', () => {
      const m = /ffmpeg version (\S+)/.exec(salida)
      resolve(m?.[1])
    })
  })
}

export class FfmpegRenderer implements VideoRenderer {
  readonly name = 'ffmpeg'
  readonly capabilities = CAPACIDADES

  constructor(private readonly opts: FfmpegOptions) {}

  async isAvailable(): Promise<Availability> {
    const bin = await resolveFfmpeg(this.opts.binaryPath)
    if (!bin) {
      return {
        ok: false,
        reason:
          'FFmpeg no encontrado. Instálalo con `npm i ffmpeg-static -w @contentos/video`, ' +
          'o indica su ruta en FFMPEG_PATH.',
      }
    }
    const version = await ffmpegVersion(bin)
    return version ? { ok: true, version } : { ok: true }
  }

  async render(req: RenderRequest): Promise<RenderResult> {
    const inicio = Date.now()
    const bin = await resolveFfmpeg(this.opts.binaryPath)
    if (!bin) {
      throw new ContentOsError('FFmpeg no está disponible', {
        class: 'terminal',
        provider: 'ffmpeg',
      })
    }

    const edl = req.rangeMs ? sliceEdl(req.edl, req.rangeMs.fromMs, req.rangeMs.toMs) : req.edl

    await mkdir(req.workDir, { recursive: true })
    await mkdir(dirname(req.outputPath), { recursive: true })

    req.onProgress?.({ progress: 0, stage: 'preparing' })

    const peso = req.maxBytes ? planDePeso(req.maxBytes, edl.durationMs) : null
    const escala = req.scale ?? peso?.escala
    const plan = buildFfmpegPlan(edl, req.aspect, {
      outputPath: req.outputPath,
      workDir: req.workDir,
      publicDir: this.opts.publicDir,
      ...(this.opts.crf !== undefined ? { crf: this.opts.crf } : {}),
      ...(this.opts.preset !== undefined ? { preset: this.opts.preset } : {}),
      ...(escala !== undefined ? { scale: escala } : {}),
      ...(peso ? { maxVideoKbps: peso.videoKbps, audioKbps: peso.audioKbps } : {}),
    })

    // Los ficheros auxiliares (textos y subtítulos) se escriben antes: el grafo
    // de filtros los referencia por ruta.
    for (const s of plan.sidecars) {
      await writeFile(join(req.workDir, s.name), s.content, 'utf8')
    }

    const totalFrames = Math.max(1, Math.round((edl.durationMs / 1000) * plan.fps))

    await this.ejecutar(bin, plan.args, req.workDir, req.signal, (frame) => {
      req.onProgress?.({
        progress: Math.min(0.99, frame / totalFrames),
        stage: 'rendering',
        renderedFrames: frame,
        totalFrames,
      })
    })

    const info = await stat(req.outputPath)
    req.onProgress?.({ progress: 1, stage: 'done' })

    return {
      outputPath: req.outputPath,
      bytes: info.size,
      width: plan.width,
      height: plan.height,
      durationMs: edl.durationMs,
      elapsedMs: Date.now() - inicio,
      renderer: this.name,
      engineVersion: (await ffmpegVersion(bin)) ?? 'desconocida',
      costCents: 0,
    }
  }

  /**
   * Un fotograma: una tarjeta, un collage o la portada de un vídeo.
   *
   * Es el mismo camino entero —el mismo EDL, el mismo grafo de filtros, el
   * mismo texto por ASS— con la salida en JPEG. Lo único que cambia de verdad
   * está en `stillEdl`, que apaga las animaciones antes de compilar: una capa
   * con entrada en fundido es transparente en el milisegundo cero, así que sin
   * apagarlas la tarjeta saldría en negro.
   */
  async renderStill(req: StillRequest): Promise<StillResult> {
    const inicio = Date.now()
    const bin = await resolveFfmpeg(this.opts.binaryPath)
    if (!bin) {
      throw new ContentOsError('FFmpeg no está disponible', {
        class: 'terminal',
        provider: 'ffmpeg',
      })
    }

    await mkdir(req.workDir, { recursive: true })
    await mkdir(dirname(req.outputPath), { recursive: true })

    const plan = buildStillPlan(req.edl, req.aspect, {
      outputPath: req.outputPath,
      workDir: req.workDir,
      publicDir: this.opts.publicDir,
      ...(req.atMs !== undefined ? { atMs: req.atMs } : {}),
      ...(req.quality !== undefined ? { quality: req.quality } : {}),
      ...(req.scale !== undefined ? { scale: req.scale } : {}),
    })

    for (const s of plan.sidecars) {
      await writeFile(join(req.workDir, s.name), s.content, 'utf8')
    }

    await this.ejecutar(bin, plan.args, req.workDir, req.signal)

    const info = await stat(req.outputPath)
    return {
      outputPath: req.outputPath,
      bytes: info.size,
      width: plan.width,
      height: plan.height,
      elapsedMs: Date.now() - inicio,
      renderer: this.name,
      engineVersion: (await ffmpegVersion(bin)) ?? 'desconocida',
      costCents: 0,
    }
  }

  /**
   * Lanza FFmpeg y espera.
   *
   * Único sitio del paquete donde se abre un proceso. Está compartido porque un
   * vídeo y una imagen se equivocan igual: el tiempo máximo, la cancelación y el
   * recorte del stderr tienen que comportarse igual en los dos o el día que
   * falle uno no se parecerá en nada al día que falle el otro.
   */
  private async ejecutar(
    bin: string,
    args: string[],
    workDir: string,
    signal?: AbortSignal,
    onFrame?: (frame: number) => void,
  ): Promise<void> {
    const limite = this.opts.timeoutMs ?? 600_000

    return new Promise<void>((resolve, reject) => {
      // `cwd` en el directorio de trabajo NO es cosmético: el grafo de filtros
      // referencia los auxiliares por nombre relativo justo para no tener que
      // escapar la letra de unidad de Windows dentro del filtro.
      const proc = spawn(bin, args, { shell: false, cwd: workDir })
      let stderr = ''

      const timeout = setTimeout(() => {
        proc.kill('SIGKILL')
        reject(
          new ContentOsError(`FFmpeg superó el tiempo máximo (${limite}ms)`, {
            class: 'retryable',
            provider: 'ffmpeg',
          }),
        )
      }, limite)

      signal?.addEventListener('abort', () => {
        clearTimeout(timeout)
        proc.kill('SIGKILL')
      })

      proc.stderr.on('data', (d) => {
        const texto = String(d)
        // Se conservan solo las últimas líneas: el stderr de FFmpeg es enorme
        // y guardarlo entero convierte un error en un volcado ilegible.
        stderr = (stderr + texto).slice(-4000)
        const m = /frame=\s*(\d+)/.exec(texto)
        if (m && onFrame) onFrame(Number(m[1]))
      })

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
        if (code === 0) return resolve()
        reject(
          new ContentOsError(
            `FFmpeg terminó con código ${code}: ${stderr.split('\n').filter(Boolean).slice(-3).join(' | ')}`,
            { class: 'retryable', provider: 'ffmpeg', detail: { code } },
          ),
        )
      })
    })
  }
}
