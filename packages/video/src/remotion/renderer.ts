import { planDePeso } from '../ports'
import { cpus } from 'node:os'
import { mkdir, readdir, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, parse, resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import { ContentOsError } from '@contentos/core'
import { ASPECT_SIZES, type Edl, sliceEdl } from '../edl'
import type {
  Availability,
  RenderRequest,
  RenderResult,
  VideoRenderer,
  RenderCapabilities,
} from '../ports'
import { compositionId } from './ids'

/**
 * Motor de composición basado en Remotion.
 *
 * ⚠️ LICENCIA: Remotion NO es open source. Es gratuita para individuos,
 * organizaciones de hasta 3 personas y entidades sin ánimo de lucro — incluido
 * el renderizado automatizado. A partir de 4 personas exige licencia de pago.
 * Ver LICENSING.md. Ese es el motivo de que exista el puerto `VideoRenderer` y
 * de que FFmpeg siga siendo un motor de primera, no un adorno.
 */

export interface RemotionOptions {
  /** Ruta absoluta a `entry.ts`. Se inyecta para no depender de rutas mágicas. */
  entryPoint: string
  /** Carpeta pública servida al bundle. Los assets locales viven aquí. */
  publicDir: string
  /** Dónde se cachea el bundle compilado. */
  cacheDir?: string
  /**
   * Hilos de render. Por defecto la mitad de los núcleos: un render no debe
   * dejar el portátil inutilizable mientras se trabaja.
   */
  concurrency?: number
  /** Calidad de compresión H.264. Menor = mejor calidad y más peso. */
  crf?: number
}

const CAPACIDADES: RenderCapabilities = {
  animatedText: true,
  highlightedCaptions: true,
  compositing: true,
  kenBurns: true,
  audioDucking: false, // se hace en la pasada de FFmpeg, no en el navegador
  resumable: false, // renderMedia no expone reanudación por segmentos
}

/** Bundle cacheado por proceso: compilar cuesta decenas de segundos. */
let bundleCache: { key: string; serveUrl: Promise<string> } | null = null

export class RemotionRenderer implements VideoRenderer {
  readonly name = 'remotion'
  readonly capabilities = CAPACIDADES

  constructor(private readonly opts: RemotionOptions) {}

  async isAvailable(): Promise<Availability> {
    try {
      await stat(this.opts.entryPoint)
    } catch {
      return {
        ok: false,
        reason: `No se encuentra el punto de entrada de Remotion en ${this.opts.entryPoint}`,
      }
    }
    try {
      const pkg = JSON.parse(
        await readFile(
          resolve(
            dirname(this.opts.entryPoint),
            '../../../..',
            'node_modules/remotion/package.json',
          ),
          'utf8',
        ),
      ) as { version: string }
      return { ok: true, version: pkg.version }
    } catch {
      // El paquete está instalado si el import funciona; la versión es opcional.
      try {
        await import('@remotion/renderer')
        return { ok: true }
      } catch {
        return { ok: false, reason: 'Remotion no está instalado (falta @remotion/renderer)' }
      }
    }
  }

  private async serveUrl(onProgress?: (p: number) => void): Promise<string> {
    // La firma del contenido de la carpeta pública va en la clave: Remotion
    // COPIA esa carpeta al empaquetar, así que un archivo escrito después —la
    // voz o las fotos que el render baja de la base para cada vídeo— no se
    // serviría con el paquete viejo. Mismo contenido, mismo paquete; contenido
    // nuevo, se vuelve a empaquetar.
    const key = `${this.opts.entryPoint}::${this.opts.publicDir}::${await firmaDeCarpeta(this.opts.publicDir)}`
    if (bundleCache?.key === key) return bundleCache.serveUrl

    const { bundle } = await import('@remotion/bundler')
    const promesa = bundle({
      entryPoint: this.opts.entryPoint,
      publicDir: this.opts.publicDir,
      onProgress: (p: number) => onProgress?.(p / 100),
      // Sin caché de webpack en disco el primer bundle tarda lo mismo, pero
      // los siguientes arranques del proceso van mucho más rápidos.
      ...(this.opts.cacheDir ? { outDir: undefined } : {}),
    })
    bundleCache = { key, serveUrl: promesa }
    // Si falla, se limpia la caché para que el siguiente intento reintente.
    promesa.catch(() => {
      if (bundleCache?.key === key) bundleCache = null
    })
    return promesa
  }

  async render(req: RenderRequest): Promise<RenderResult> {
    const inicio = Date.now()
    const { ensureBrowser, renderMedia, selectComposition, makeCancelSignal } =
      await import('@remotion/renderer')

    await mkdir(dirname(req.outputPath), { recursive: true })
    await mkdir(this.opts.publicDir, { recursive: true })

    req.onProgress?.({ progress: 0, stage: 'bundling' })
    const serveUrl = await this.serveUrl((p) =>
      req.onProgress?.({ progress: p * 0.25, stage: 'bundling' }),
    )

    req.onProgress?.({ progress: 0.25, stage: 'preparing' })
    // Descarga Chrome Headless Shell la primera vez (~150 MB, una sola vez).
    await ensureBrowser()

    const edl: Edl = req.rangeMs ? sliceEdl(req.edl, req.rangeMs.fromMs, req.rangeMs.toMs) : req.edl
    const { width, height } = ASPECT_SIZES[req.aspect]
    const inputProps = { edl } as unknown as Record<string, unknown>

    const composition = await selectComposition({
      serveUrl,
      id: compositionId(req.aspect),
      inputProps,
    })

    const { cancelSignal, cancel } = makeCancelSignal()
    req.signal?.addEventListener('abort', () => cancel())

    const totalFrames = composition.durationInFrames
    const peso = req.maxBytes ? planDePeso(req.maxBytes, edl.durationMs) : null
    const escala = req.scale ?? peso?.escala ?? 1
    try {
      await renderMedia({
        composition,
        serveUrl,
        codec: 'h264',
        outputLocation: req.outputPath,
        inputProps,
        cancelSignal,
        scale: escala,
        crf: this.opts.crf ?? 23,
        ...(peso
          ? {
              encodingMaxRate: `${peso.videoKbps}k`,
              encodingBufferSize: `${peso.videoKbps * 2}k`,
              audioBitrate: `${peso.audioKbps}k`,
            }
          : {}),
        concurrency: this.opts.concurrency ?? Math.max(1, Math.floor(cpus().length / 2)),
        onProgress: ({ renderedFrames, encodedFrames }) => {
          req.onProgress?.({
            progress: 0.3 + 0.7 * (renderedFrames / Math.max(1, totalFrames)),
            stage: encodedFrames >= totalFrames ? 'encoding' : 'rendering',
            renderedFrames,
            totalFrames,
          })
        },
      })
    } catch (err) {
      throw new ContentOsError(
        `Remotion falló al renderizar "${edl.slug}" en ${req.aspect}: ${
          err instanceof Error ? err.message.split('\n')[0] : String(err)
        }`,
        { class: req.signal?.aborted ? 'terminal' : 'retryable', provider: 'remotion', cause: err },
      )
    }

    const info = await stat(req.outputPath)
    req.onProgress?.({ progress: 1, stage: 'done' })

    return {
      outputPath: req.outputPath,
      bytes: info.size,
      width: Math.round(width * escala),
      height: Math.round(height * escala),
      durationMs: edl.durationMs,
      elapsedMs: Date.now() - inicio,
      renderer: this.name,
      engineVersion: (await this.isAvailable()).version ?? 'desconocida',
      // Renderizado local: no cuesta dinero. Se registra igual para que el
      // libro de costes refleje el trabajo hecho y no solo el facturado.
      costCents: 0,
    }
  }
}

/**
 * Rutas por defecto, calculadas desde la raíz del monorepo.
 *
 * Se busca hacia arriba el `package.json` con `workspaces` en vez de usar
 * `import.meta.url`: una vez empaquetado, `import.meta.url` apunta al chunk y
 * no al fichero fuente. Es exactamente el mismo problema que ya apareció con
 * el directorio de datos de PGlite.
 */
export async function defaultRemotionPaths(): Promise<{
  entryPoint: string
  publicDir: string
  outDir: string
}> {
  let dir = process.cwd()
  const { root } = parse(dir)
  for (;;) {
    try {
      const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')) as {
        workspaces?: unknown
        name?: string
      }
      if (pkg.workspaces || pkg.name === 'contentos') break
    } catch {
      // seguimos subiendo
    }
    if (dir === root) {
      dir = process.cwd()
      break
    }
    dir = dirname(dir)
  }
  return {
    entryPoint: join(dir, 'packages', 'video', 'src', 'remotion', 'entry.ts'),
    publicDir: join(dir, '.data', 'video', 'public'),
    outDir: join(dir, '.data', 'video', 'out'),
  }
}

/** Ruta absoluta de un asset dentro de la carpeta pública compartida. */
export function assetPath(publicDir: string, relative: string): string {
  if (isAbsolute(relative)) return relative
  return join(publicDir, relative)
}

/** Nombres y tamaños de todo lo que hay en la carpeta: basta para notar un archivo nuevo. */
async function firmaDeCarpeta(dir: string): Promise<string> {
  try {
    const entradas = await readdir(dir, { recursive: true, withFileTypes: true })
    const partes: string[] = []
    for (const e of entradas) {
      if (!e.isFile()) continue
      const ruta = join(e.parentPath ?? dir, e.name)
      partes.push(`${ruta}:${(await stat(ruta)).size}`)
    }
    return partes.sort().join('|')
  } catch {
    return ''
  }
}
