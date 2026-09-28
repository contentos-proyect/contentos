/**
 * Corredor del carril pesado.
 *
 * Drena el trabajo que no cabe en una función serverless: sondar un vídeo,
 * extraer su audio, codificar un render. Está pensado para correr en GitHub
 * Actions, despertado bajo demanda por el latido cuando hay cola.
 *
 * Habla con la base DIRECTAMENTE, no por HTTP. Pasar por la web devolvería el
 * problema al punto de partida: el límite de tiempo de la función es justo lo
 * que este proceso existe para esquivar.
 *
 *   npm run worker:heavy        (o `npx tsx scripts/heavy-worker.mjs`)
 *
 * Con tsx y no con `node` a secas: los paquetes exportan su TypeScript con
 * imports sin extensión, y el cargador nativo de Node no los resuelve.
 *
 * Termina solo cuando la cola se vacía o se acaba el presupuesto de tiempo.
 * Terminar importa: cada minuto de más se descuenta de la cuota gratuita.
 */
import { createDb } from '@contentos/db'
import { consoleLogger, pendingInLane, tick } from '@contentos/engine'
import { buildStack, registerBuiltins } from '@contentos/agents'

const LANES = (process.env.WORKER_LANES ?? 'heavy').split(',').filter(Boolean)
// Por debajo del límite de seis horas de un job de Actions, y muy por debajo
// de lo que costaría dejarlo suelto: si algo se atasca, se para y se reintenta
// en el siguiente disparo en vez de quemar la cuota del mes.
const BUDGET_MS = Number(process.env.HEAVY_BUDGET_MS ?? 25 * 60_000)
// Rondas de cola vacía antes de darse por terminado. Más de una porque un paso
// que acaba puede desbloquear el siguiente del grafo, y sería absurdo apagar
// la máquina justo cuando aparece más trabajo.
const RONDAS_VACIAS = Number(process.env.HEAVY_IDLE_ROUNDS ?? 3)

const arranque = Date.now()
const db = await createDb()
const logger = consoleLogger({ app: 'heavy' })

const { deps, media } = await buildStack({
  db,
  logger,
  worker: process.env.WORKER_NAME ?? `heavy-${process.env.GITHUB_RUN_ID ?? 'local'}`,
})
await registerBuiltins(db)

const sonda = await media.probe.isAvailable()
console.log(
  `Corredor pesado · carriles [${LANES.join(', ')}] · ` +
    `sonda ${sonda.ok ? `FFmpeg ${sonda.version ?? ''}`.trim() : `NO disponible (${sonda.reason})`}`,
)

const total = { procesados: 0, ok: 0, fallos: 0, reintentos: 0 }
let vacias = 0

while (Date.now() - arranque < BUDGET_MS && vacias < RONDAS_VACIAS) {
  const report = await tick(deps, {
    lanes: LANES,
    batch: 3,
    // Los pasos de este carril duran minutos: un lease corto haría que el
    // segador se los quitara a mitad de trabajo y los reintentara en paralelo.
    leaseSeconds: 1800,
    concurrencyPerProject: 2,
    budgetMs: 10 * 60_000,
  })

  total.procesados += report.processed
  total.ok += report.succeeded
  total.fallos += report.failed
  total.reintentos += report.retried

  if (report.processed === 0 && report.runsCreated === 0) {
    vacias++
    if (vacias < RONDAS_VACIAS) await new Promise((r) => setTimeout(r, 10_000))
  } else {
    vacias = 0
    console.log(
      `  ${report.processed} pasos · ${report.succeeded} ok · ` +
        `${report.failed} fallos · ${report.retried} reintentos · ${report.durationMs}ms`,
    )
  }
}

const pendientes = await pendingInLane(db, LANES[0] ?? 'heavy')
const minutos = ((Date.now() - arranque) / 60_000).toFixed(1)
console.log(
  `\nHecho en ${minutos} min · ${total.procesados} pasos ` +
    `(${total.ok} ok, ${total.fallos} fallos, ${total.reintentos} reintentos) · ` +
    `${pendientes} en espera`,
)

// Quedarse trabajo pendiente no es un fallo: el siguiente latido volverá a
// despertar al corredor. Salir en verde evita que Actions marque en rojo un
// trabajo que salió bien y solo era más largo que el presupuesto.
await db.close?.()
process.exit(0)
