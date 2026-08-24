/**
 * Worker local: llama al latido en bucle.
 *
 * En producción esto lo hace pg_cron desde dentro de la base de datos. En local
 * basta con `npm run worker` en otra terminal para que ContentOS trabaje solo
 * mientras desarrollas — que es justo el comportamiento que hay que poder ver.
 */
const URL_BASE = process.env.CONTENTOS_URL ?? 'http://127.0.0.1:3100'
const INTERVALO = Number(process.env.TICK_INTERVAL_MS ?? 15_000)
const SECRET = process.env.WORKER_SECRET
// El carril 'local' es el del trabajo pesado (render de vídeo): solo lo drena
// una máquina de verdad, nunca una función serverless.
const LANES = process.env.WORKER_LANES ?? 'inline,heavy,local'

console.log(
  `Worker en marcha → ${URL_BASE} · carriles [${LANES}] · cada ${INTERVALO / 1000}s. Ctrl+C para parar.`,
)

let parando = false
process.on('SIGINT', () => {
  parando = true
  console.log('\nParando...')
})

while (!parando) {
  try {
    const res = await fetch(`${URL_BASE}/api/worker/tick?lanes=${LANES}&batch=3`, {
      method: 'POST',
      headers: SECRET ? { authorization: `Bearer ${SECRET}` } : {},
    })
    const body = await res.json()
    if (!res.ok) {
      console.error(`  ${res.status} ${body.error ?? ''}`)
    } else if (body.processed > 0 || body.runsCreated > 0) {
      console.log(
        `  ${new Date().toLocaleTimeString('es-ES')} · ` +
          `${body.runsCreated} runs · ${body.processed} pasos ` +
          `(${body.succeeded} ok, ${body.failed} fallos, ${body.retried} reintentos) · ${body.durationMs}ms`,
      )
    }
  } catch (err) {
    console.error(`  sin respuesta: ${err.message}`)
  }
  await new Promise((r) => setTimeout(r, INTERVALO))
}
