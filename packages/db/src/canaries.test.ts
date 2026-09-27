import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asProjectId, type ProjectId } from '@contentos/core'
import { createTestDb, type TestHarness } from './testing'

/**
 * CANARIOS DE AISLAMIENTO (ADR-0005, capa 3).
 *
 * Si algo de este fichero se pone rojo, NO se despliega. Un fallo de aislamiento
 * no lanza excepción en producción: devuelve datos de más, en silencio, y te
 * enteras cuando el contenido de una marca aparece en otra.
 */

let h: TestHarness
let A: ProjectId
let B: ProjectId

beforeAll(async () => {
  h = await createTestDb()
  A = await h.createProject('proyecto-a', 'Proyecto A')
  B = await h.createProject('proyecto-b', 'Proyecto B')
}, 60_000)

afterAll(async () => {
  await h?.close()
})

const seedEvent = (p: ProjectId, summary: string) =>
  h.db.withProject(p, (sql) =>
    sql.query('insert into events (project_id, kind, actor, summary) values ($1,$2,$3,$4)', [
      p,
      'test',
      'test',
      summary,
    ]),
  )

describe('canario estructural', () => {
  /**
   * El canario más valioso del proyecto: en vez de comprobar las tablas que
   * existen HOY, comprueba una propiedad que toda tabla futura debe cumplir.
   * Una tabla nueva con project_id que olvide `enable_project_isolation`
   * rompe el build sin que nadie tenga que acordarse de añadir un test.
   */
  it('toda tabla con project_id tiene RLS activado, forzado y con política', async () => {
    const rows = await h.db.withSystem((sql) =>
      sql.query<{
        table_name: string
        rls_enabled: boolean
        rls_forced: boolean
        policies: string
      }>(`
        select c.relname as table_name,
               c.relrowsecurity as rls_enabled,
               c.relforcerowsecurity as rls_forced,
               (select count(*) from pg_policy p where p.polrelid = c.oid) as policies
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        join pg_attribute a on a.attrelid = c.oid
             and a.attname = 'project_id' and a.attnum > 0 and not a.attisdropped
        where n.nspname = 'public' and c.relkind = 'r'
        order by c.relname
      `),
    )

    expect(rows.length).toBeGreaterThan(8)

    // `gino_turnos` es la única excepción a propósito: tiene `project_id`
    // porque UN TURNO puede referirse a un proyecto, pero la conversación
    // empieza ANTES de elegir uno («vamos a hacer uno nuevo» no tiene
    // project_id todavía) y es del USUARIO, no del proyecto — se lee con
    // `withSystem`, nunca con el scope de un proyecto. Es la misma familia que
    // `users`/`sessions`, cerrada con RLS sin políticas (migración 0024), y
    // por eso el segundo canario de abajo sí la exige sin política.
    const EXCEPCIONES_GLOBALES = new Set(['gino_turnos'])

    const defectuosas = rows.filter(
      (r) =>
        !EXCEPCIONES_GLOBALES.has(r.table_name) &&
        (!r.rls_enabled || !r.rls_forced || Number(r.policies) === 0),
    )
    expect(
      defectuosas.map((r) => r.table_name),
      'tablas con project_id pero sin aislamiento completo',
    ).toEqual([])
  })

  it('el rol de aplicación no puede saltarse RLS', async () => {
    const row = await h.db.withSystem((sql) =>
      sql.one<{ rolbypassrls: boolean }>('select rolbypassrls from pg_roles where rolname = $1', [
        'app_worker',
      ]),
    )
    expect(row.rolbypassrls).toBe(false)
  })

  /**
   * El hermano del primero, para las tablas SIN project_id. Supabase publica
   * `public` por su API REST y una tabla sin RLS queda abierta a la clave
   * anónima: así estuvieron `users`, `sessions` y `projects` hasta la 0021.
   * Aquí no se exige política —sin ella nadie más que el sistema entra, que es
   * lo que se quiere—, solo que la puerta exista.
   */
  it('toda tabla de public tiene RLS activado, tenga project_id o no', async () => {
    const rows = await h.db.withSystem((sql) =>
      sql.query<{ table_name: string }>(`
        select c.relname as table_name
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity
        order by c.relname
      `),
    )
    expect(
      rows.map((r) => r.table_name),
      'tablas de public sin RLS: la API REST de Supabase las deja abiertas',
    ).toEqual([])
  })
})

describe('canario de comportamiento', () => {
  beforeAll(async () => {
    await seedEvent(A, 'evento de A')
    await seedEvent(B, 'evento de B')
  })

  it('con scope de A solo se ven filas de A', async () => {
    const rows = await h.db.withProject(A, (sql) =>
      sql.query<{ summary: string }>('select summary from events'),
    )
    expect(rows).toEqual([{ summary: 'evento de A' }])
  })

  it('con scope de B solo se ven filas de B', async () => {
    const rows = await h.db.withProject(B, (sql) =>
      sql.query<{ summary: string }>('select summary from events'),
    )
    expect(rows).toEqual([{ summary: 'evento de B' }])
  })

  it('pedir explícitamente el id del otro proyecto tampoco funciona', async () => {
    const rows = await h.db.withProject(A, (sql) =>
      sql.query('select summary from events where project_id = $1', [B]),
    )
    expect(rows).toEqual([])
  })

  it('un contador agregado no filtra el total real', async () => {
    const row = await h.db.withProject(A, (sql) =>
      sql.one<{ n: string }>('select count(*)::text as n from events'),
    )
    expect(Number(row.n)).toBe(1)
  })

  it('escribir en otro proyecto se bloquea por WITH CHECK', async () => {
    await expect(
      h.db.withProject(A, (sql) =>
        sql.query('insert into events (project_id, kind, actor, summary) values ($1,$2,$3,$4)', [
          B,
          'intruso',
          'test',
          'no debería entrar',
        ]),
      ),
    ).rejects.toThrow()

    const rows = await h.db.withProject(B, (sql) =>
      sql.query('select 1 from events where kind = $1', ['intruso']),
    )
    expect(rows).toEqual([])
  })

  it('actualizar filas del otro proyecto no afecta a ninguna', async () => {
    await h.db.withProject(A, (sql) =>
      sql.query('update events set summary = $1 where summary = $2', [
        'secuestrado',
        'evento de B',
      ]),
    )
    const rows = await h.db.withProject(B, (sql) =>
      sql.query<{ summary: string }>('select summary from events'),
    )
    expect(rows).toEqual([{ summary: 'evento de B' }])
  })

  it('borrar filas del otro proyecto no borra nada', async () => {
    await h.db.withProject(A, (sql) => sql.query('delete from events'))
    const b = await h.db.withProject(B, (sql) => sql.query('select 1 from events'))
    expect(b.length).toBe(1)
  })
})

describe('la tabla de proyectos', () => {
  it('con scope de A, el rol de aplicación solo ve el proyecto A', async () => {
    const ids = await h.db.withProject(A, (sql) =>
      sql.query<{ id: string }>('select id from projects'),
    )
    expect(ids.map((r) => r.id)).toEqual([A])
  })

  it('pedir el proyecto B con scope de A no devuelve nada', async () => {
    const fila = await h.db.withProject(A, (sql) =>
      sql.maybeOne<{ id: string }>('select id from projects where id = $1', [B]),
    )
    expect(fila).toBeNull()
  })

  it('el rol de aplicación no puede renombrar ni borrar proyectos', async () => {
    await expect(
      h.db.withProject(A, (sql) => sql.query('update projects set name = $1', ['x'])),
    ).rejects.toThrow()
    await expect(
      h.db.withProject(A, (sql) => sql.query('delete from projects where id = $1', [A])),
    ).rejects.toThrow()
  })
})

describe('la vista de configuración', () => {
  /**
   * Los agentes leen `select config from project_config limit 1` y dan por hecho
   * que la vista ya viene filtrada por su proyecto. Una vista corre por defecto
   * con los permisos de su dueño, y el dueño se salta RLS: la vista devolvía la
   * configuración de TODOS y `limit 1` cogía una cualquiera. Con dos marcas,
   * los guiones de una salían con el tono de la otra. Hasta la 0022.
   */
  it('cada proyecto lee su configuración y solo la suya', async () => {
    const guardar = (p: ProjectId, tono: string) =>
      h.db.withProject(p, (sql) =>
        sql.query(
          'insert into project_config_revisions (project_id, revision, config, changed_by) values ($1, 1, $2, $3)',
          [p, JSON.stringify({ tono }), 'test'],
        ),
      )
    await guardar(A, 'tono-de-a')
    await guardar(B, 'tono-de-b')
    for (const [p, tono] of [
      [A, 'tono-de-a'],
      [B, 'tono-de-b'],
    ] as const) {
      const filas = await h.db.withProject(p, (sql) =>
        sql.query<{ config: { tono: string } }>('select config from project_config'),
      )
      expect(filas.map((f) => f.config.tono)).toEqual([tono])
    }
  })
})

describe('fallo cerrado', () => {
  /**
   * El invariante que hace todo lo demás sostenible: olvidarse del scope
   * produce "no veo nada", nunca "lo veo todo".
   */
  it('sin scope, el rol de aplicación ve cero filas', async () => {
    await seedEvent(B, 'otro de B')
    const rows = await h.db.withSystem(async (sql) => {
      await sql.exec('set local role app_worker')
      return sql.query('select 1 from events')
    })
    expect(rows).toEqual([])
  })

  it('el scope no sobrevive a la transacción', async () => {
    await h.db.withProject(A, async (sql) => {
      const r = await sql.one<{ v: string | null }>(
        `select current_setting('app.project_id', true) as v`,
      )
      expect(r.v).toBe(A)
    })
    const after = await h.db.withSystem((sql) =>
      sql.one<{ v: string | null }>(`select current_setting('app.project_id', true) as v`),
    )
    expect(after.v === null || after.v === '').toBe(true)
  })

  it('un id inexistente no ve nada de nadie', async () => {
    const fantasma = asProjectId('99999999-9999-9999-9999-999999999999')
    const rows = await h.db.withProject(fantasma, (sql) => sql.query('select 1 from events'))
    expect(rows).toEqual([])
  })
})

describe('filas globales (workflows)', () => {
  /**
   * `workflows` es la única tabla con filas compartidas: project_id NULL
   * significa "disponible para todos". Necesita una política asimétrica, y
   * esa asimetría hay que probarla explícitamente.
   */
  beforeAll(async () => {
    await h.db.withSystem((sql) =>
      sql.query(
        `insert into workflows (project_id, key, version, spec)
         values (null, 'global_demo', 1, '{}'::jsonb)`,
      ),
    )
    await h.db.withProject(A, (sql) =>
      sql.query(
        `insert into workflows (project_id, key, version, spec)
         values ($1, 'solo_de_a', 1, '{}'::jsonb)`,
        [A],
      ),
    )
  })

  it('un proyecto ve los workflows globales', async () => {
    const rows = await h.db.withProject(B, (sql) =>
      sql.query<{ key: string }>('select key from workflows order by key'),
    )
    expect(rows.map((r) => r.key)).toEqual(['global_demo'])
  })

  it('un proyecto ve los suyos además de los globales', async () => {
    const rows = await h.db.withProject(A, (sql) =>
      sql.query<{ key: string }>('select key from workflows order by key'),
    )
    expect(rows.map((r) => r.key)).toEqual(['global_demo', 'solo_de_a'])
  })

  it('un proyecto NO ve los workflows privados de otro', async () => {
    const rows = await h.db.withProject(B, (sql) =>
      sql.query('select 1 from workflows where key = $1', ['solo_de_a']),
    )
    expect(rows).toEqual([])
  })

  it('un proyecto no puede crear un workflow global', async () => {
    await expect(
      h.db.withProject(A, (sql) =>
        sql.query(
          `insert into workflows (project_id, key, version, spec)
           values (null, 'colado', 1, '{}'::jsonb)`,
        ),
      ),
    ).rejects.toThrow()
  })
})

describe('utilidades del esquema', () => {
  it('uuid_generate_v7 produce UUIDs con formato válido de versión 7', async () => {
    const rows = await h.db.withSystem((sql) =>
      sql.query<{ id: string }>('select app.uuid_generate_v7() as id from generate_series(1, 50)'),
    )
    const ids = rows.map((r) => r.id)
    expect(ids).toHaveLength(50)
    for (const id of ids) {
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    }
    expect(new Set(ids).size).toBe(50)
  })

  it('el prefijo temporal es monótono: es lo que da localidad de índice', async () => {
    // v7 solo ordena a granularidad de milisegundo; dentro del mismo ms los
    // bits son aleatorios. La garantía real es que el prefijo no decrece.
    const ids: string[] = []
    for (let i = 0; i < 3; i++) {
      const rows = await h.db.withSystem((sql) =>
        sql.query<{ id: string }>('select app.uuid_generate_v7() as id from generate_series(1, 5)'),
      )
      ids.push(...rows.map((r) => r.id))
      await new Promise((r) => setTimeout(r, 5))
    }
    const prefijos = ids.map((id) => id.slice(0, 8) + id.slice(9, 13))
    expect([...prefijos].sort()).toEqual(prefijos)
    // Y avanzan de verdad entre lotes separados en el tiempo.
    expect(prefijos[prefijos.length - 1]! > prefijos[0]!).toBe(true)
  })
})
