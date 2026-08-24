import 'server-only'
import { getDb } from '@contentos/db'
import { consoleLogger, type EngineDeps } from '@contentos/engine'
import type { ModelRouter } from '@contentos/adapters'
import { buildStack, registerBuiltins, type DbUsageStore, type Stack } from '@contentos/agents'
import type { VideoRenderer } from '@contentos/video'
import type { MediaStack } from '@contentos/media'

/**
 * Cableado del proceso: se construye una vez y se reutiliza.
 *
 * La construcción vive en `@contentos/agents` y la comparten la web, los
 * scripts y el corredor del carril pesado. Aquí solo queda la memorización
 * por proceso, que es lo único propio de Next.
 */
let cableado: Promise<Stack> | null = null

async function construir(): Promise<Stack> {
  const db = await getDb()
  const logger = consoleLogger({ app: 'web' })
  const stack = await buildStack({ db, logger, worker: process.env['WORKER_NAME'] ?? 'web' })
  await registerBuiltins(db)
  return stack
}

function cablear() {
  const g = globalThis as { __contentosWiring?: typeof cableado }
  if (!g.__contentosWiring) {
    g.__contentosWiring = construir().catch((err) => {
      delete g.__contentosWiring
      throw err
    })
  }
  cableado = g.__contentosWiring
  return cableado
}

export async function engineDeps(): Promise<EngineDeps> {
  return (await cablear())!.deps
}

export async function modelRouter(): Promise<ModelRouter> {
  return (await cablear())!.router
}

export async function usageStore(): Promise<DbUsageStore> {
  return (await cablear())!.usage
}

export async function videoRenderers(): Promise<VideoRenderer[]> {
  return (await cablear())!.renderers
}

export async function mediaStack(): Promise<MediaStack> {
  return (await cablear())!.media
}

export async function db() {
  await cablear()
  return getDb()
}
