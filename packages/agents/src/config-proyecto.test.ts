import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ProjectId } from '@contentos/core'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import type { StepContext } from '@contentos/engine'
import { paraNinosDelProyecto, zonaHorariaDelProyecto } from './config-proyecto'

let h: TestHarness
let P: ProjectId

function ctx(): StepContext {
  return {
    db: { run: ((fn) => h.db.withProject(P, fn)) as StepContext['db']['run'] },
  } as unknown as StepContext
}

/** Escribe una revisión de configuración, igual que `guardarConfig` en la web. */
async function fijarConfig(config: unknown): Promise<void> {
  await h.db.withProject(P, (sql) =>
    sql.query(
      `insert into project_config_revisions (project_id, revision, config, reason, changed_by)
       select $1, coalesce((select max(revision) from project_config_revisions where project_id = $1), 0) + 1,
              $2, 'prueba', 'test'`,
      [P, JSON.stringify(config)],
    ),
  )
}

beforeAll(async () => {
  h = await createTestDb()
  P = await h.createProject('zona-horaria', 'Zona horaria')
}, 60_000)

afterAll(async () => await h?.close())

describe('el canal para niños', () => {
  it('solo cuenta si la ficha dice true, de verdad', async () => {
    expect(await paraNinosDelProyecto(ctx())).toBe(false)
    await fijarConfig({ video: { paraNinos: 'true' } })
    expect(await paraNinosDelProyecto(ctx())).toBe(false)
    await fijarConfig({ video: { paraNinos: true } })
    expect(await paraNinosDelProyecto(ctx())).toBe(true)
  })
})

/**
 * La zona horaria del proyecto, leída por un paso del motor.
 *
 * El defecto tiene que ser EXACTAMENTE el mismo que `apps/web/lib/config.ts`
 * (`ZONA_HORARIA_POR_DEFECTO`, importado de `@contentos/core` en los dos
 * sitios): un proyecto sin configurar tiene que calcular la misma hora se mire
 * desde donde se mire.
 */
describe('zonaHorariaDelProyecto', () => {
  it('sin ninguna configuración guardada, cae al defecto', async () => {
    expect(await zonaHorariaDelProyecto(ctx())).toBe('America/Caracas')
  })

  it('lee la zona guardada en identity.zonaHoraria', async () => {
    await fijarConfig({ identity: { zonaHoraria: 'Europe/Madrid' } })
    expect(await zonaHorariaDelProyecto(ctx())).toBe('Europe/Madrid')
  })

  it('una zona que Intl no reconoce cae al defecto, no se devuelve tal cual', async () => {
    await fijarConfig({ identity: { zonaHoraria: 'Lima' } })
    expect(await zonaHorariaDelProyecto(ctx())).toBe('America/Caracas')
  })

  it('una ficha sin la sección identity también cae al defecto', async () => {
    await fijarConfig({ voice: { lang: 'español' } })
    expect(await zonaHorariaDelProyecto(ctx())).toBe('America/Caracas')
  })
})
