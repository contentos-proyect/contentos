/**
 * Spike: ¿soporta PGlite lo que el diseño de aislamiento necesita?
 *
 * Se comprueban, en orden de criticidad:
 *   1. CREATE ROLE + SET ROLE          → sin esto no hay forma de probar RLS
 *   2. RLS + FORCE + policy            → la capa 1 del aislamiento
 *   3. SET LOCAL app.project_id        → el scope por transacción
 *   4. Fallo por defecto = cero filas  → el invariante de ADR-0005
 *   5. FOR UPDATE SKIP LOCKED          → la cola sin pgmq
 *   6. pgvector                        → búsqueda semántica
 *   7. gen_random_uuid()               → claves primarias
 *
 * Si 1-4 fallan, la estrategia de pruebas de aislamiento no es viable con PGlite
 * y hay que replantearla antes de escribir una sola migración.
 */
import { PGlite } from '@electric-sql/pglite'

const results = []
const check = async (name, fn) => {
  try {
    const detail = await fn()
    results.push({ name, ok: true, detail: detail ?? '' })
  } catch (err) {
    results.push({ name, ok: false, detail: String(err.message ?? err).split('\n')[0] })
  }
}

let db
await check('0. arranque de PGlite', async () => {
  db = new PGlite()
  await db.waitReady
  const r = await db.query('select version()')
  return r.rows[0].version.split(',')[0]
})

await check('1. CREATE ROLE + SET ROLE', async () => {
  await db.exec(`create role app_worker nologin;`)
  await db.exec(`set role app_worker;`)
  const r = await db.query('select current_user as u')
  await db.exec('reset role;')
  return `current_user = ${r.rows[0].u}`
})

await check('7. gen_random_uuid()', async () => {
  const r = await db.query('select gen_random_uuid() as id')
  return r.rows[0].id
})

await check('2+3+4. RLS + FORCE + SET LOCAL + fallo cerrado', async () => {
  await db.exec(`
    create table items (id serial primary key, project_id uuid not null, label text);
    alter table items enable row level security;
    alter table items force row level security;
    create function current_project_id() returns uuid language sql stable as $$
      select nullif(current_setting('app.project_id', true), '')::uuid $$;
    create policy iso on items for all
      using (project_id = current_project_id())
      with check (project_id = current_project_id());
    grant select, insert, update, delete on items to app_worker;
    grant usage, select on sequence items_id_seq to app_worker;
  `)

  const A = '11111111-1111-1111-1111-111111111111'
  const B = '22222222-2222-2222-2222-222222222222'
  await db.exec(`insert into items (project_id, label) values ('${A}','de A'), ('${B}','de B');`)

  // Sin scope establecido → debe devolver CERO filas (fallo cerrado)
  await db.exec('begin; set local role app_worker;')
  const sinScope = await db.query('select count(*)::int as n from items')
  await db.exec('rollback;')
  if (sinScope.rows[0].n !== 0)
    throw new Error(`sin scope devolvio ${sinScope.rows[0].n} filas, esperaba 0`)

  // Con scope de A → solo ve A
  await db.exec(`begin; set local role app_worker; set local app.project_id = '${A}';`)
  const conScope = await db.query('select label from items')
  await db.exec('rollback;')
  if (conScope.rows.length !== 1 || conScope.rows[0].label !== 'de A') {
    throw new Error(`con scope A vio ${JSON.stringify(conScope.rows)}`)
  }

  // Intento de escribir en otro proyecto → debe fallar por WITH CHECK
  let bloqueado = false
  await db.exec(`begin; set local role app_worker; set local app.project_id = '${A}';`)
  try {
    await db.query(`insert into items (project_id, label) values ('${B}', 'intruso')`)
  } catch {
    bloqueado = true
  }
  await db.exec('rollback;')
  if (!bloqueado) throw new Error('WITH CHECK no bloqueo la escritura cruzada')

  return 'fallo cerrado OK · lectura acotada OK · escritura cruzada bloqueada OK'
})

await check('3b. SET LOCAL no sobrevive a la transaccion', async () => {
  const A = '11111111-1111-1111-1111-111111111111'
  await db.exec(`begin; set local app.project_id = '${A}'; commit;`)
  const r = await db.query(`select current_setting('app.project_id', true) as v`)
  const v = r.rows[0].v
  if (v) throw new Error(`el ajuste sobrevivio: "${v}" — SET LOCAL no aisla`)
  return 'el ajuste muere con la transaccion (correcto para pooler en modo transaccion)'
})

await check('5. FOR UPDATE SKIP LOCKED', async () => {
  await db.exec(`
    create table jobs (id serial primary key, state text default 'ready');
    insert into jobs (state) select 'ready' from generate_series(1,5);
  `)
  const r = await db.query(`
    with picked as (
      select id from jobs where state = 'ready'
      order by id for update skip locked limit 2
    )
    update jobs set state = 'running' where id in (select id from picked) returning id
  `)
  return `tomados ${r.rows.length} jobs`
})

await check('6. pgvector', async () => {
  const { vector } = await import('@electric-sql/pglite/vector')
  const vdb = new PGlite({ extensions: { vector } })
  await vdb.waitReady
  await vdb.exec(`create extension if not exists vector;`)
  await vdb.exec(`create table emb (id serial primary key, v vector(3));`)
  await vdb.exec(`insert into emb (v) values ('[1,2,3]'), ('[9,9,9]');`)
  const r = await vdb.query(`select id from emb order by v <=> '[1,2,3]' limit 1`)
  await vdb.close()
  return `vecino mas cercano = id ${r.rows[0].id}`
})

await db?.close()

let fail = 0
console.log('')
for (const r of results) {
  if (!r.ok) fail++
  console.log(`${r.ok ? 'OK  ' : 'FALLO'}  ${r.name}${r.detail ? ' :: ' + r.detail : ''}`)
}
console.log(`\n${results.length - fail}/${results.length} comprobaciones superadas`)
process.exit(fail > 0 ? 1 : 0)
