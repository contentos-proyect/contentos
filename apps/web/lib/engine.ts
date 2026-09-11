import 'server-only'
import { getDb } from '@contentos/db'
import {
  buildHeavyDispatcher,
  consoleLogger,
  type EngineDeps,
  type TickOptions,
} from '@contentos/engine'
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

/**
 * Opciones de un latido lanzado desde la web.
 *
 * En Vercel solo se drena el carril `inline`, se pida lo que se pida. El
 * `heavy` (sondar vídeo, extraer audio, renderizar) es CPU pura durante
 * minutos, y dentro de una función se factura entero como CPU activa: 4 horas
 * al mes en Hobby. Allí, en vez de hacerlo, se avisa a GitHub Actions, que es
 * donde ese trabajo cabe gratis (ADR-0020, ADR-0023). En local se drena todo,
 * que es lo que permite probarlo.
 */
export function latido(o: { batch: number; budgetMs: number; lanes?: string[] }): TickOptions {
  const pedidos = o.lanes ?? ['inline']
  const lanes = process.env['VERCEL'] ? pedidos.filter((l) => l === 'inline') : pedidos
  const dispatcher = buildHeavyDispatcher(process.env)
  return {
    batch: o.batch,
    budgetMs: o.budgetMs,
    lanes: lanes.length > 0 ? lanes : ['inline'],
    ...(dispatcher ? { heavy: { dispatcher } } : {}),
  }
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
