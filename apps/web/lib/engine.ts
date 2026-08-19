import 'server-only'
import { getDb } from '@contentos/db'
import { consoleLogger, registerWorkflow, type EngineDeps } from '@contentos/engine'
import { FetchAdapter, createRouter, type ModelRouter } from '@contentos/adapters'
import { BUILTIN_WORKFLOWS, DbUsageStore, createRegistry } from '@contentos/agents'

/**
 * Cableado del proceso: se construye una vez y se reutiliza.
 *
 * El router de modelos se arma desde el entorno con prioridad de coste cero
 * (ADR-0014): si no hay ninguna clave gratuita configurada, el sistema arranca
 * igual y simplemente no enriquece. Investigar, deduplicar y guardar no
 * necesitan modelo.
 */
let cableado: Promise<{ deps: EngineDeps; router: ModelRouter; usage: DbUsageStore }> | null = null

async function construir() {
  const db = await getDb()
  const usage = new DbUsageStore(db)
  const logger = consoleLogger({ app: 'web' })
  const router = createRouter({ usage, logger })

  const fetcher = new FetchAdapter({
    // Sin lista blanca por defecto: la investigación necesita alcanzar
    // dominios que el usuario añade sobre la marcha. La protección que sí
    // aplica siempre es el bloqueo de destinos privados (anti-SSRF).
    timeoutMs: 20_000,
  })

  const registry = createRegistry({ fetcher, router })

  try {
    for (const wf of BUILTIN_WORKFLOWS) await registerWorkflow(db, wf)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (/relation .* does not exist|no existe la relación/i.test(msg)) {
      throw new Error(
        'La base de datos no está migrada. Ejecuta `npm run db:migrate` y vuelve a arrancar.',
      )
    }
    throw err
  }

  const deps: EngineDeps = {
    db,
    registry,
    logger,
    worker: process.env['WORKER_NAME'] ?? 'web',
  }
  return { deps, router, usage }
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

export async function db() {
  await cablear()
  return getDb()
}
