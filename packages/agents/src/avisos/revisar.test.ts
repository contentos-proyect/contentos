import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ProjectId } from '@contentos/core'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import type { StepContext } from '@contentos/engine'
import { createRevisarAvisos, enviarPorNtfy, type Aviso } from './revisar'

let h: TestHarness
let P: ProjectId
let eventos: string[]
let mandados: Aviso[]

/** Las cuatro de la tarde en UTC: pasada la hora de los recordatorios. */
const AHORA = new Date('2026-09-23T16:00:00Z')
const hace = (horas: number) => new Date(AHORA.getTime() - horas * 3600_000)

const sql = <T>(q: string, v: unknown[] = []) => h.db.withProject(P, (s) => s.query<T>(q, v))

function ctx(): StepContext {
  return {
    scope: { projectId: P, runId: null, actor: 'test' },
    db: { run: ((fn) => h.db.withProject(P, fn)) as StepContext['db']['run'] },
    input: {},
    outputs: {},
    params: {},
    emit: async (e: { kind: string }) => {
      eventos.push(e.kind)
    },
    spend: async () => {},
    logger: { log: () => {} },
    signal: new AbortController().signal,
  } as unknown as StepContext
}

const revisar = (
  enviar: ((a: Aviso) => Promise<void>) | null = async (a) => void mandados.push(a),
) =>
  createRevisarAvisos({
    env: { CONTENTOS_URL: 'https://contentos.test' },
    enviar,
    ahora: () => AHORA,
  })(ctx()) as Promise<{ nuevos: string[]; enviados: string[]; fallidos: string[] }>

beforeAll(async () => {
  h = await createTestDb()
  P = await h.createProject('avisos', 'Avisos')
}, 60_000)

afterAll(async () => await h?.close())

beforeEach(async () => {
  eventos = []
  mandados = []
  await h.db.withSystem(async (s) => {
    for (const t of [
      'alert_log',
      'runs',
      'credentials',
      'events',
      'jobs',
      'approvals',
      'schedules',
      'content_ideas',
      'scripts',
      'publications',
      'channels',
      'project_config_revisions',
    ]) {
      await s.query(`delete from ${t}`)
    }
    // Cada prueba parte de un proyecto recién creado: el piloto-apagado solo
    // avisa pasado un día, así que sin este reset una prueba anterior podría
    // dejarlo "viejo" para las siguientes.
    await s.query(`update projects set created_at = now() where id = $1`, [P])
  })
})

describe('los avisos', () => {
  it('cuenta lo que se ha roto o va a caducar, cada cosa una sola vez', async () => {
    for (const horas of [5, 2]) {
      await sql(
        `insert into runs (project_id, workflow_key, workflow_version, spec, status, finished_at, error)
         values ($1, 'plan.cycle', 4, '{}', 'failed', $2, $3)`,
        [P, hace(horas), JSON.stringify({ message: `se cayó hace ${horas} h` })],
      )
    }
    await sql(
      `insert into credentials (project_id, provider, ciphertext, nonce, consented_at, expires_at)
       values ($1, 'google', '\\x00', '\\x00', $2, $3), ($1, 'meta', '\\x00', '\\x00', $4, $5)`,
      [P, hace(6.5 * 24), hace(-1), hace(55 * 24), hace(-3 * 24)],
    )
    await sql(
      `insert into jobs (project_id, queue, payload, state, created_at) values ($1, 'heavy', '{}', 'ready', $2)`,
      [P, hace(3)],
    )
    await sql(
      `insert into approvals (project_id, action, capability) values ($1, 'publish', 'PUBLISH')`,
      [P],
    )
    await sql(
      `insert into events (project_id, at, kind, actor, summary, data)
       values ($1, $2, 'channel.discovery_failed', 'test', 'x', $3)`,
      [
        P,
        hace(1),
        JSON.stringify({
          fallos: [
            'youtube: No se pudo renovar el acceso a Google (400). Token has been expired or revoked.',
          ],
        }),
      ],
    )

    const r = await revisar()
    expect(r.nuevos.sort()).toEqual(
      [
        'aprobaciones:2026-09-23',
        'canales:2026-09-23',
        'carril-pesado:2026-09-23',
        'ejecucion-fallida:plan.cycle:2026-09-23',
        `google-7-dias:${hace(6.5 * 24)
          .toISOString()
          .slice(0, 10)}`,
        `meta-caduca:${hace(-3 * 24)
          .toISOString()
          .slice(0, 10)}`,
      ].sort(),
    )
    const porClave = Object.fromEntries(mandados.map((a) => [a.clave.split(':')[0], a]))
    expect(porClave['ejecucion-fallida']!.titulo).toBe('Ha fallado «plan.cycle» (2 veces)')
    expect(porClave['ejecucion-fallida']!.cuerpo).toBe('se cayó hace 2 h')
    expect(porClave['google-7-dias']!.titulo).toBe('El permiso de Google caduca en 12 h')
    expect(porClave['meta-caduca']!.titulo).toBe('El permiso de Meta caduca en 3 días')
    expect(porClave['canales']!.titulo).toMatch(/Google ha retirado el permiso/)
    expect(porClave['canales']!.gravedad).toBe('error')
    expect(porClave['aprobaciones']!.enlace).toBe(
      'https://contentos.test/projects/avisos/publicaciones',
    )
    expect(eventos.filter((k) => k === 'alert.raised')).toHaveLength(6)

    // La siguiente hora no repite nada.
    mandados = []
    eventos = []
    const otra = await revisar()
    expect(otra.nuevos).toEqual([])
    expect(mandados).toEqual([])
    expect(eventos).toEqual([])
  })

  it('un Google que ya renovó pasado el día siete está publicado: no avisa', async () => {
    await sql(
      `insert into credentials (project_id, provider, ciphertext, nonce, consented_at, rotated_at)
       values ($1, 'google', '\\x00', '\\x00', $2, $3)`,
      [P, hace(6.5 * 24 + 7 * 24), hace(1)],
    )
    expect((await revisar()).nuevos).toEqual([])
  })

  it('si ntfy falla, el aviso se reintenta en la siguiente vuelta y no se duplica', async () => {
    await sql(
      `insert into credentials (project_id, provider, ciphertext, nonce, expires_at)
       values ($1, 'meta', '\\x00', '\\x00', $2)`,
      [P, hace(1)],
    )
    const caido = await revisar(async () => {
      throw new Error('ntfy respondió 503')
    })
    expect(caido.fallidos).toEqual([expect.stringMatching(/^meta-caducado:.*503/)])

    const vuelta = await revisar()
    expect(vuelta.nuevos).toEqual([])
    expect(vuelta.enviados).toEqual([expect.stringMatching(/^meta-caducado:/)])
    const filas = await sql<{ enviado: boolean; error: string | null }>(
      `select enviado, error from alert_log`,
    )
    expect(filas).toEqual([{ enviado: true, error: null }])
    expect(eventos.filter((k) => k === 'alert.raised')).toHaveLength(1)
  })

  it('sin tema de ntfy los avisos quedan en la actividad y lo dice', async () => {
    await sql(
      `insert into credentials (project_id, provider, ciphertext, nonce, expires_at)
       values ($1, 'meta', '\\x00', '\\x00', $2)`,
      [P, hace(1)],
    )
    const r = (await createRevisarAvisos({ env: {}, ahora: () => AHORA })(ctx())) as {
      nuevos: string[]
      canal: string
      motivo: string
    }
    expect(r.canal).toBe('registro')
    expect(r.nuevos).toHaveLength(1)
    expect(r.motivo).toMatch(/AVISOS_NTFY_TOPIC/)
    expect(eventos).toEqual(['alert.raised'])
  })

  it('si la ejecución no guarda el motivo, el aviso lo toma del paso que falló', async () => {
    const [run] = await sql<{ id: string }>(
      `insert into runs (project_id, workflow_key, workflow_version, spec, status, finished_at)
       values ($1, 'plan.video', 1, '{}', 'failed', $2) returning id`,
      [P, hace(2)],
    )
    await sql(
      `insert into run_steps (run_id, project_id, step_key, uses, status, error, finished_at)
       values ($1, $2, 'render', 'video.render', 'failed', $3, $4)`,
      [run!.id, P, JSON.stringify({ message: 'El render se quedó sin tiempo' }), hace(2)],
    )

    await revisar()

    const aviso = mandados.find((a) => a.clave.startsWith('ejecucion-fallida:plan.video'))!
    expect(aviso.cuerpo).toContain('sin tiempo')
  })

  it('un vídeo con la voz de respaldo avisa una vez al día y lleva a Conexiones', async () => {
    await sql(
      `insert into events (project_id, at, kind, actor, summary, data)
       values ($1, $2, 'video.voz_respaldo', 'test', 'Con la de respaldo', $3::jsonb)`,
      [P, hace(3), JSON.stringify({ fallos: ['elevenlabs: sin créditos este mes'] })],
    )

    const r = await revisar()
    expect(r.nuevos).toContain('voz-respaldo:2026-09-23')
    const aviso = mandados.find((a) => a.clave.startsWith('voz-respaldo'))!
    expect(aviso.cuerpo).toContain('sin créditos')
    expect(aviso.enlace).toContain('/conexiones')

    expect((await revisar()).nuevos).not.toContain('voz-respaldo:2026-09-23')
  })

  it('el piloto apagado en un proyecto de más de un día avisa una vez al día', async () => {
    await h.db.withSystem((s) =>
      s.query(`update projects set created_at = $1 where id = $2`, [hace(48), P]),
    )

    const r = await revisar()
    expect(r.nuevos).toEqual([`piloto-apagado:2026-09-23`])

    // La misma vuelta no repite el aviso.
    mandados = []
    const otra = await revisar()
    expect(otra.nuevos).toEqual([])
  })

  it('el piloto encendido sin nada nuevo en tres días avisa con los días exactos', async () => {
    await h.db.withSystem((s) =>
      s.query(`update projects set created_at = $1 where id = $2`, [hace(48), P]),
    )
    await sql(
      `insert into schedules (project_id, key, workflow_key, interval_s, enabled, created_at)
       values ($1, 'plan', 'plan.cycle', 3600, true, $2)`,
      [P, hace(10 * 24)],
    )
    await sql(
      `insert into content_ideas (project_id, title, created_at) values ($1, 'vieja', $2)`,
      [P, hace(5 * 24)],
    )

    const r = await revisar()
    expect(r.nuevos).toEqual(['sin-producir:2026-09-23'])
    expect(mandados[0]!.titulo).toBe('5 días sin contenido nuevo')
    // Con el piloto encendido no avisa de que está apagado.
    expect(r.nuevos).not.toContain('piloto-apagado:2026-09-23')
  })

  // Caso real (28/09/2026): un proyecto recién creado, sin nada producido
  // todavía, medía desde 1970 y avisaba de «20724 días sin contenido nuevo».
  it('un piloto recién encendido sin nada aún no avisa: cuenta desde el encendido', async () => {
    await h.db.withSystem((s) =>
      s.query(`update projects set created_at = $1 where id = $2`, [hace(48), P]),
    )
    await sql(
      `insert into schedules (project_id, key, workflow_key, interval_s, enabled, created_at)
       values ($1, 'plan', 'plan.cycle', 3600, true, $2)`,
      [P, hace(24)],
    )

    const r = await revisar()
    expect(r.nuevos.some((n) => n.startsWith('sin-producir'))).toBe(false)
  })

  it('los recordatorios esperan a la mañana; los fallos no', async () => {
    await sql(
      `insert into approvals (project_id, action, capability) values ($1, 'publish', 'PUBLISH')`,
      [P],
    )
    const madrugada = (await createRevisarAvisos({
      env: {},
      enviar: async () => {},
      ahora: () => new Date('2026-09-23T06:00:00Z'),
    })(ctx())) as { nuevos: string[] }
    expect(madrugada.nuevos).toEqual([])
  })
})

describe('fin de campaña', () => {
  it('con la fecha de fin ya pasada, apaga el piloto, emite el evento y avisa una vez', async () => {
    await sql(
      `insert into schedules (project_id, key, workflow_key, interval_s, enabled)
       values ($1, 'plan', 'plan.cycle', 3600, true)`,
      [P],
    )
    await sql(
      `insert into project_config_revisions (project_id, revision, config, reason, changed_by)
       values ($1, 1, $2, 'test', 'test')`,
      [P, JSON.stringify({ piloto: { horizonteDias: 10, finCampana: '2026-09-20' } })],
    )
    // Con contenido reciente, para que este piloto recién «encendido» a mano
    // no dispare también el aviso de «sin producir» y ensucie la prueba.
    await sql(
      `insert into content_ideas (project_id, title, created_at) values ($1, 'reciente', $2)`,
      [P, hace(1)],
    )

    const r = await revisar()
    expect(r.nuevos).toEqual(['campana-terminada:2026-09-20'])
    expect(eventos).toContain('project.campana_terminada')
    const [prog] = await sql<{ enabled: boolean }>(
      `select enabled from schedules where key = 'plan'`,
    )
    expect(prog?.enabled).toBe(false)
    expect(mandados[0]?.titulo).toMatch(/Campaña terminada en Avisos: ¿la renuevo\?/)

    // La segunda vuelta no vuelve a apagar nada ni a emitir el evento, y el
    // aviso no se repite: la misma clave ya está `enviado` en `alert_log`.
    eventos = []
    mandados = []
    const otra = await revisar()
    expect(otra.nuevos).toEqual([])
    expect(eventos).toEqual([])
    expect(mandados).toEqual([])
  })

  it('sin fecha de fin, o sin cumplirse todavía, no toca nada', async () => {
    await sql(
      `insert into schedules (project_id, key, workflow_key, interval_s, enabled)
       values ($1, 'plan', 'plan.cycle', 3600, true)`,
      [P],
    )
    await sql(
      `insert into project_config_revisions (project_id, revision, config, reason, changed_by)
       values ($1, 1, $2, 'test', 'test')`,
      [P, JSON.stringify({ piloto: { horizonteDias: 10, finCampana: '2026-12-31' } })],
    )
    const r = await revisar()
    expect(r.nuevos.some((c) => c.startsWith('campana-terminada'))).toBe(false)
    const [prog] = await sql<{ enabled: boolean }>(
      `select enabled from schedules where key = 'plan'`,
    )
    expect(prog?.enabled).toBe(true)
  })
})

describe('ntfy', () => {
  it('publica en JSON a la raíz con título, prioridad, etiqueta y enlace', async () => {
    let pedido: { url: string; body: Record<string, unknown> } | null = null
    const enviar = enviarPorNtfy('tema-secreto', {
      fetch: (async (url: string, init: RequestInit) => {
        pedido = { url, body: JSON.parse(String(init.body)) }
        return new Response('{}', { status: 200 })
      }) as unknown as typeof fetch,
    })
    await enviar({
      clave: 'x',
      gravedad: 'error',
      titulo: 'Ha fallado «plan.cycle»',
      cuerpo: 'Sin conexión',
      enlace: 'https://contentos.test/p',
    })
    expect(pedido).toEqual({
      url: 'https://ntfy.sh/',
      body: {
        topic: 'tema-secreto',
        title: 'Ha fallado «plan.cycle»',
        message: 'Sin conexión',
        priority: 4,
        tags: ['rotating_light'],
        click: 'https://contentos.test/p',
      },
    })
  })
})
