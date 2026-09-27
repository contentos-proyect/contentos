import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { diaDeCuota } from '@contentos/core'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import { DbUsageStore } from './usage-store'

/**
 * El contador de cuota gratuita, visto desde una base de datos que no está en
 * UTC.
 *
 * Esto no es una hipótesis: `provider_usage` tenía dos definiciones de «hoy».
 * El router apuntaba el gasto con la fecha UTC de Node y el panel del sistema
 * lo leía con `current_date`, que es la fecha de la SESIÓN de Postgres. En el
 * equipo de Alberto la sesión abre en `Etc/GMT+5`, heredado de `America/Lima`,
 * así que de 19:00 a 23:59 de cada día el panel enseñaba cero peticiones con el
 * sistema trabajando.
 *
 * La prueba fuerza el desacuerdo en vez de esperar a que llegue la hora: dos
 * sesiones en zonas separadas por 26 horas no pueden coincidir las dos con UTC,
 * pase lo que pase. Si alguien vuelve a escribir `current_date` en una consulta
 * sobre esta tabla, aquí se cae.
 */
describe('el día del contador de cuota', () => {
  let h: TestHarness

  beforeAll(async () => {
    h = await createTestDb()
  })

  afterAll(async () => {
    await h.db.withSystem((sql) => sql.query(`set time zone 'UTC'`))
    await h.close()
  })

  /** Los dos extremos del huso horario habitado. Difieren en 26 horas. */
  const EXTREMOS = ['Etc/GMT+12', 'Etc/GMT-14'] as const

  const fechaDeLaSesion = async (): Promise<string> => {
    const fila = await h.db.withSystem((sql) =>
      sql.one<{ hoy: string }>(`select current_date::text as hoy`),
    )
    return fila.hoy
  }

  it('lo que se apunta se vuelve a encontrar, esté donde esté la sesión', async () => {
    const store = new DbUsageStore(h.db)
    const desacuerdos: string[] = []

    for (const zona of EXTREMOS) {
      await h.db.withSystem((sql) => sql.query(`set time zone '${zona}'`))

      const antes = await store.usedToday('groq')
      await store.record('groq', { requests: 1, inputTokens: 10, outputTokens: 20 })

      // Leído por el router…
      const despues = await store.usedToday('groq')
      expect(despues.requests, `en ${zona} el router no se relee`).toBe(antes.requests + 1)

      // …y leído como lo lee el panel del sistema.
      const panel = await h.db.withSystem((sql) =>
        sql.query<{ requests: number }>(
          `select requests from provider_usage where provider = 'groq' and day = $1`,
          [diaDeCuota()],
        ),
      )
      expect(panel[0]?.requests, `en ${zona} el panel no ve lo que el router apuntó`).toBe(
        despues.requests,
      )

      if ((await fechaDeLaSesion()) !== diaDeCuota()) desacuerdos.push(zona)
    }

    // Si esto fallara, la prueba habría pasado sin demostrar nada: querría decir
    // que las dos sesiones extremas coinciden con UTC, que es imposible.
    expect(desacuerdos.length, 'ninguna de las dos zonas discrepaba de UTC').toBeGreaterThan(0)
  })

  it('`current_date` NO sirve para esta tabla, y esta es la demostración', async () => {
    const store = new DbUsageStore(h.db)

    for (const zona of EXTREMOS) {
      await h.db.withSystem((sql) => sql.query(`set time zone '${zona}'`))
      await store.record('mistral', { requests: 1 })
    }

    // Todo el gasto vive en UN día, el de UTC, lo mire quien lo mire.
    const dias = await h.db.withSystem((sql) =>
      sql.query<{ day: string }>(
        `select distinct day::text as day from provider_usage where provider = 'mistral'`,
      ),
    )
    expect(dias.map((d) => d.day)).toEqual([diaDeCuota()])

    // Y desde la zona que discrepe, la consulta vieja se deja el gasto fuera.
    for (const zona of EXTREMOS) {
      await h.db.withSystem((sql) => sql.query(`set time zone '${zona}'`))
      if ((await fechaDeLaSesion()) === diaDeCuota()) continue
      const conCurrentDate = await h.db.withSystem((sql) =>
        sql.query(`select 1 from provider_usage where provider = 'mistral' and day = current_date`),
      )
      expect(conCurrentDate, `en ${zona} current_date todavía encontraba la fila`).toHaveLength(0)
    }
  })
})

/**
 * Antes de esto, provider_usage.last_error nunca se escribía: ProviderUsage no
 * llevaba el campo, así que aunque un proveedor fallara el 90% de sus
 * llamadas cada día, no había forma de saber por qué sin ir a los logs.
 */
describe('motivo del último fallo', () => {
  let h: TestHarness

  beforeAll(async () => {
    h = await createTestDb()
  })

  afterAll(async () => {
    await h.close()
  })

  it('se guarda al fallar, y un éxito posterior no lo borra', async () => {
    const store = new DbUsageStore(h.db)

    await store.record('google-ai-studio', { requests: 1, errors: 1, lastError: 'primer motivo' })
    expect((await store.usedToday('google-ai-studio')).lastError).toBe('primer motivo')

    await store.record('google-ai-studio', { requests: 1, errors: 1, lastError: 'segundo motivo' })
    expect((await store.usedToday('google-ai-studio')).lastError).toBe('segundo motivo')

    // Un registro de éxito no informa de ningún error nuevo: no debe borrar
    // el motivo del último fallo, que es justo lo que se quiere consultar.
    await store.record('google-ai-studio', { requests: 1 })
    expect((await store.usedToday('google-ai-studio')).lastError).toBe('segundo motivo')
  })

  it('el snapshot del panel también lo expone', async () => {
    const store = new DbUsageStore(h.db)
    await store.record('groq-con-fallo', { requests: 1, errors: 1, lastError: 'motivo del panel' })

    const fila = (await store.todaySnapshot()).find((r) => r.provider === 'groq-con-fallo')
    expect(fila?.lastError).toBe('motivo del panel')
  })
})
