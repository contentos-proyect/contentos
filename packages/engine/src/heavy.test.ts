import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { parseWorkflowSpec, type ProjectId } from '@contentos/core'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import { enqueue } from './queue'
import { HandlerRegistry } from './registry'
import { createRun } from './runner'
import { tick } from './tick'
import {
  buildHeavyDispatcher,
  dispatchHeavy,
  GithubActionsDispatcher,
  pendingInLane,
  type HeavyDispatcher,
} from './heavy'

let h: TestHarness
let A: ProjectId
let B: ProjectId

beforeAll(async () => {
  h = await createTestDb()
  A = await h.createProject('pesado-a')
  B = await h.createProject('pesado-b')
}, 60_000)

afterAll(async () => await h?.close())

beforeEach(async () => {
  await h.db.withSystem((sql) => sql.query('delete from jobs'))
  await h.db.withSystem((sql) => sql.query(`delete from system_heartbeat`))
})

const push = (p: ProjectId, queue = 'heavy', extra: Record<string, unknown> = {}) =>
  h.db.withProject(p, (sql) => enqueue(sql, { projectId: p, queue, payload: { n: 1 }, ...extra }))

class Espia implements HeavyDispatcher {
  readonly name = 'espia'
  llamadas: number[] = []
  fallo: string | null = null

  async dispatch(pending: number): Promise<void> {
    if (this.fallo) throw new Error(this.fallo)
    this.llamadas.push(pending)
  }
}

describe('cuánto trabajo pesado espera', () => {
  it('cuenta por encima de todos los proyectos', async () => {
    await push(A)
    await push(B)
    // La cuota de la máquina que lo drena no es por marca: si hay trabajo en
    // cualquier proyecto, hay que encender el corredor.
    expect(await pendingInLane(h.db)).toBe(2)
  })

  it('no cuenta los de otros carriles', async () => {
    await push(A, 'inline')
    expect(await pendingInLane(h.db)).toBe(0)
  })

  it('no cuenta los aplazados al futuro', async () => {
    await push(A, 'heavy', { runAfter: new Date(Date.now() + 3_600_000) })
    expect(await pendingInLane(h.db)).toBe(0)
  })
})

describe('despertar al drenador', () => {
  it('con la cola vacía no enciende nada', async () => {
    const espia = new Espia()
    const r = await dispatchHeavy(h.db, espia)
    expect(r.dispatched).toBe(false)
    expect(espia.llamadas).toHaveLength(0)
  })

  it('con trabajo esperando, dispara una vez', async () => {
    const espia = new Espia()
    await push(A)
    await push(A)
    const r = await dispatchHeavy(h.db, espia)
    expect(r.dispatched).toBe(true)
    expect(espia.llamadas).toEqual([2])
  })

  /**
   * El corredor tarda cerca de un minuto en estar listo. Sin este silencio,
   * cada latido volvería a encontrar la cola llena y encendería otra máquina:
   * cinco trabajos, cinco máquinas, y la cuota gratuita entera en una tarde.
   */
  it('no vuelve a disparar dentro del silencio mínimo', async () => {
    const espia = new Espia()
    await push(A)
    await dispatchHeavy(h.db, espia, { minIntervalS: 300 })
    const segundo = await dispatchHeavy(h.db, espia, { minIntervalS: 300 })
    expect(segundo.dispatched).toBe(false)
    expect(segundo.reason).toMatch(/se espera/)
    expect(espia.llamadas).toHaveLength(1)
  })

  it('pasado el silencio, vuelve a disparar', async () => {
    const espia = new Espia()
    await push(A)
    await dispatchHeavy(h.db, espia, { minIntervalS: 300 })
    await dispatchHeavy(h.db, espia, { minIntervalS: 0 })
    expect(espia.llamadas).toHaveLength(2)
  })

  /**
   * Un corredor que no arranca retrasa el trabajo pesado. Un latido que
   * revienta detiene TODO, incluida la programación del resto.
   */
  it('si el disparo falla, no tumba el latido', async () => {
    const espia = new Espia()
    espia.fallo = 'GitHub respondió 403'
    await push(A)
    const r = await dispatchHeavy(h.db, espia)
    expect(r.dispatched).toBe(false)
    expect(r.reason).toMatch(/403/)
  })

  /**
   * La marca se pone ANTES de disparar. Si se pusiera después, un fallo del
   * disparo dejaría el hueco abierto y el siguiente latido lo reintentaría de
   * inmediato — que es justo cuando GitHub está devolviendo 403.
   */
  it('un disparo fallido también consume el silencio', async () => {
    const espia = new Espia()
    espia.fallo = 'límite de la API'
    await push(A)
    await dispatchHeavy(h.db, espia, { minIntervalS: 300 })

    espia.fallo = null
    const segundo = await dispatchHeavy(h.db, espia, { minIntervalS: 300 })
    expect(segundo.dispatched).toBe(false)
    expect(espia.llamadas).toHaveLength(0)
  })
})

describe('disparador de GitHub Actions', () => {
  it('llama al endpoint de dispatches con el evento y la cuenta', async () => {
    let url = ''
    let init: RequestInit | undefined
    const d = new GithubActionsDispatcher({
      repository: 'alberto/contentos',
      token: 'secreto',
      apiBase: 'https://api.example',
      fetchImpl: (async (u: string, i: RequestInit) => {
        url = u
        init = i
        return new Response(null, { status: 204 })
      }) as unknown as typeof fetch,
    })
    await d.dispatch(3)

    expect(url).toBe('https://api.example/repos/alberto/contentos/dispatches')
    const headers = init?.headers as Record<string, string>
    expect(headers['authorization']).toBe('Bearer secreto')
    expect(headers['x-github-api-version']).toBe('2022-11-28')
    const body = JSON.parse(String(init?.body))
    expect(body.event_type).toBe('contentos-heavy')
    expect(body.client_payload.pending).toBe(3)
  })

  it('un rechazo de GitHub se propaga con su código', async () => {
    const d = new GithubActionsDispatcher({
      repository: 'a/b',
      token: 'x',
      fetchImpl: (async () =>
        new Response('Bad credentials', { status: 401 })) as unknown as typeof fetch,
    })
    await expect(d.dispatch(1)).rejects.toThrow(/401/)
  })
})

describe('construcción desde el entorno', () => {
  /**
   * Sin configurar no es un error: el carril pesado simplemente espera a que
   * alguien lo drene, y el resto del sistema sigue exactamente igual.
   */
  it('sin repositorio o sin token, no hay disparador', () => {
    expect(buildHeavyDispatcher({})).toBeNull()
    expect(buildHeavyDispatcher({ GITHUB_REPOSITORY: 'a/b' })).toBeNull()
    expect(buildHeavyDispatcher({ GITHUB_DISPATCH_TOKEN: 'x' })).toBeNull()
  })

  it('con ambos, se arma', () => {
    const d = buildHeavyDispatcher({ GITHUB_REPOSITORY: 'a/b', GITHUB_DISPATCH_TOKEN: 'x' })
    expect(d?.name).toBe('github-actions')
  })
})

describe('el latido y el carril pesado', () => {
  /** Un paso normal y, detrás, uno pesado: la forma de «guion → timeline → render». */
  const DOS_CARRILES = parseWorkflowSpec({
    key: 'prueba.dos_carriles',
    version: 1,
    steps: [
      { key: 'plan', uses: 'prueba.plan' },
      { key: 'render', uses: 'prueba.render', needs: ['plan'], lane: 'heavy' },
    ],
  })

  const registro = () => {
    const r = new HandlerRegistry()
    r.register('prueba.plan', async () => ({ listo: true }))
    r.register('prueba.render', async () => ({ hecho: true }))
    return r
  }

  beforeEach(async () => {
    await h.db.withSystem(async (sql) => {
      await sql.query('delete from runs')
      await sql.query('delete from schedules')
    })
  })

  /**
   * Visto en producción el 29/09/2026: el aviso se decidía ANTES de drenar, así
   * que el render que dejaba en cola el propio latido esperaba al siguiente, y
   * el reloj solo llama por trabajo pesado una vez por hora.
   */
  it('el render que deja en cola el propio latido se avisa en ese mismo latido', async () => {
    const espia = new Espia()
    await createRun(h.db, {
      projectId: A,
      spec: DOS_CARRILES,
      trigger: { type: 'manual', detail: { origin: 'user' } },
    })

    const r = await tick(
      { db: h.db, registry: registro(), worker: 'w-latido' },
      { lanes: ['inline'], heavy: { dispatcher: espia } },
    )

    expect(r.processed).toBe(1)
    expect(espia.llamadas).toEqual([1])
    expect(r.heavyDispatch?.dispatched).toBe(true)
  })

  it('si ya avisó antes de drenar, no avisa dos veces en el mismo latido', async () => {
    const espia = new Espia()
    await push(A)
    await createRun(h.db, {
      projectId: A,
      spec: DOS_CARRILES,
      trigger: { type: 'manual', detail: { origin: 'user' } },
    })

    await tick(
      { db: h.db, registry: registro(), worker: 'w-latido' },
      { lanes: ['inline'], heavy: { dispatcher: espia } },
    )

    // El primer aviso ya enciende el corredor, que drenará también lo que
    // entre después: una sola máquina, no dos.
    expect(espia.llamadas).toHaveLength(1)
  })

  it('el propio corredor pesado no se despierta a sí mismo', async () => {
    const espia = new Espia()
    await createRun(h.db, {
      projectId: A,
      spec: DOS_CARRILES,
      trigger: { type: 'manual', detail: { origin: 'user' } },
    })

    await tick(
      { db: h.db, registry: registro(), worker: 'w-pesado' },
      { lanes: ['inline', 'heavy'], heavy: { dispatcher: espia } },
    )

    expect(espia.llamadas).toEqual([])
  })
})
