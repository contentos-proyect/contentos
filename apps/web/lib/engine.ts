import 'server-only'
import { getDb } from '@contentos/db'
import { consoleLogger, registerWorkflow, type EngineDeps } from '@contentos/engine'
import { MAINTENANCE_WORKFLOW, createRegistry } from '@contentos/agents'

const registry = createRegistry()

/**
 * Arranque perezoso del proceso.
 *
 * Registra los workflows integrados, nada más. **No migra**: las migraciones
 * corren en su propio proceso (`npm run db:migrate`), igual en local que en
 * producción. Meterlas aquí arrastraría el migrador al bundle y, peor, dejaría
 * que una petición HTTP alterase el esquema.
 */
async function bootstrap(): Promise<void> {
  const db = await getDb()
  try {
    await registerWorkflow(db, MAINTENANCE_WORKFLOW)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (/relation .* does not exist|no existe la relación/i.test(msg)) {
      throw new Error(
        'La base de datos no está migrada. Ejecuta `npm run db:migrate` y vuelve a arrancar.',
      )
    }
    throw err
  }
}

export function ensureReady(): Promise<void> {
  const g = globalThis as { __contentosReady?: Promise<void> }
  if (!g.__contentosReady) {
    // Si falla, se limpia la caché para que el siguiente intento reintente en
    // vez de servir para siempre el mismo error.
    g.__contentosReady = bootstrap().catch((err) => {
      delete g.__contentosReady
      throw err
    })
  }
  return g.__contentosReady
}

export async function engineDeps(): Promise<EngineDeps> {
  await ensureReady()
  return {
    db: await getDb(),
    registry,
    logger: consoleLogger({ app: 'web' }),
    worker: process.env['WORKER_NAME'] ?? 'web',
  }
}

export async function db() {
  await ensureReady()
  return getDb()
}

export { registry }
