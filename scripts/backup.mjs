// Snapshot consistente, copia de objetos externos, cifrado y simulacro aislado.
// Nunca imprime URLs, claves, errores SQL ni cuerpos de datos.
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import pg from 'pg'
import { claveBackup, cifrarBackup, descifrarBackup, peticionR2 } from '@contentos/db'

const quote = (s) => `"${s.replaceAll('"', '""')}"`
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
function envPG(url) {
  const u = new URL(url)
  return {
    ...process.env,
    PGHOST: u.hostname,
    PGPORT: u.port || '5432',
    PGDATABASE: u.pathname.slice(1),
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGSSLMODE: u.searchParams.get('sslmode') ?? 'require',
  }
}
async function command(bin, args, env) {
  return await new Promise((resolve, reject) => {
    const child = spawn(bin, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
    const chunks = []
    child.stdout.on('data', (chunk) => chunks.push(chunk))
    child.stderr.resume() // Los mensajes pueden contener datos de la base: no publicarlos en Actions.
    child.once('error', () => reject(new Error(`${bin} no disponible`)))
    child.once('exit', (code) =>
      code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`${bin} falló (${code})`)),
    )
  })
}
async function counts(client) {
  const { rows } = await client.query(
    `select schemaname,tablename from pg_tables where schemaname in ('public','app') order by schemaname,tablename`,
  )
  const result = {}
  for (const r of rows) {
    const {
      rows: [row],
    } = await client.query(
      `select count(*)::text as n from ${quote(r.schemaname)}.${quote(r.tablename)}`,
    )
    result[`${r.schemaname}.${r.tablename}`] = row.n
  }
  return result
}

/**
 * Sin secretos propios se usa la conexión del carril pesado. pg_dump necesita
 * sesión: en el pooler de Supabase es el mismo host por el puerto 5432, no 6543.
 */
function urlDeCopia() {
  const propia = process.env.CONTENTOS_BACKUP_DATABASE_URL
  if (propia) return propia
  const compartida = process.env.DATABASE_URL
  if (!compartida) return undefined
  const u = new URL(compartida)
  if (u.port === '6543') u.port = '5432'
  return u.toString()
}

/**
 * Sin clave propia, se deriva de esa misma conexión: quien la tiene ya puede leer
 * la base, así que la copia no abre nada nuevo. Si se rota la contraseña, las
 * copias anteriores (14 días) dejan de abrirse: hay que descifrarlas antes.
 */
function claveDeCopia() {
  const propia = process.env.CONTENTOS_BACKUP_KEY
  if (propia) return claveBackup(propia)
  const base = process.env.DATABASE_URL
  if (!base) return claveBackup('')
  return claveBackup(hash(Buffer.from(`contentos-backup-v1:${base}`)))
}

async function main() {
  const sourceUrl = urlDeCopia()
  const restoreUrl = process.env.CONTENTOS_RESTORE_DATABASE_URL
  const key = claveDeCopia()
  if (process.argv.includes('--certify')) {
    if (!sourceUrl) throw new Error('Falta la base de copia')
    const manifest = JSON.parse(
      descifrarBackup(
        await readFile(
          join(resolve(process.env.CONTENTOS_BACKUP_DIR ?? '.data/backups/latest'), 'manifest.enc'),
        ),
        key,
      ).toString(),
    )
    const client = new pg.Client({ connectionString: sourceUrl })
    try {
      await client.connect()
      await client.query(
        `insert into system_heartbeat(key,at,detail) values('backup_verified',now(),$1)
        on conflict(key) do update set at=now(),detail=excluded.detail`,
        [
          JSON.stringify({
            tables: Object.keys(manifest.counts).length,
            objects: manifest.objects.length,
            restored: true,
            stored: true,
          }),
        ],
      )
      console.log('Copia restaurada y almacenada: comprobación registrada.')
    } finally {
      await client.end().catch(() => {})
    }
    return
  }
  if (!sourceUrl || !restoreUrl) throw new Error('Falta configurar base de copia/restauración')
  const u = new URL(restoreUrl)
  if (
    !['127.0.0.1', 'localhost'].includes(u.hostname) ||
    u.pathname != '/contentos_restore' ||
    restoreUrl === sourceUrl
  )
    throw new Error('Restauración permitida únicamente en localhost/contentos_restore')
  const source = new pg.Client({ connectionString: sourceUrl })
  const target = new pg.Client({ connectionString: restoreUrl })
  const temp = await mkdtemp(join(tmpdir(), 'contentos-backup-'))
  const output = resolve(process.env.CONTENTOS_BACKUP_DIR ?? '.data/backups/latest')
  await mkdir(output, { recursive: true })
  try {
    await source.connect()
    await target.connect()
    const {
      rows: [targetState],
    } = await target.query(
      `select count(*)::int as n from pg_tables where schemaname in ('public','app')`,
    )
    if (targetState.n !== 0)
      throw new Error('La base de simulacro no está vacía; no se sobrescribe')
    await source.query('begin isolation level repeatable read read only')
    const {
      rows: [snapshot],
    } = await source.query('select pg_export_snapshot() as id')
    const dump = join(temp, 'database.dump')
    const extensions = (
      await source.query(
        `select e.extname,n.nspname from pg_extension e join pg_namespace n on n.oid=e.extnamespace where e.extname not in ('plpgsql','pg_net','pg_cron','supabase_vault')`,
      )
    ).rows
    // pg_dump --schema no incluye CREATE EXTENSION: registrar solo las usadas en el esquema de aplicación.
    const needed = extensions.filter((e) => ['vector', 'pgcrypto', 'uuid-ossp'].includes(e.extname))
    const manifest = {
      version: 1,
      at: new Date().toISOString(),
      counts: await counts(source),
      extensions: needed,
      objects: [],
    }
    await command(
      'pg_dump',
      [
        '--format=custom',
        '--no-owner',
        '--no-acl',
        '--schema=public',
        '--schema=app',
        '--schema=extensions',
        `--snapshot=${snapshot.id}`,
        `--file=${dump}`,
      ],
      envPG(sourceUrl),
    )
    console.log('Snapshot PostgreSQL exportado.')
    const { rows: objects } = await source.query(
      'select external_key,key from objects where external_key is not null',
    )
    for (const object of objects) {
      const body = Buffer.from(await (await peticionR2(object.external_key, 'GET')).arrayBuffer())
      const sha256 = hash(body)
      if (!object.key.includes(sha256))
        throw new Error('Un objeto externo no coincide con su huella')
      const file = `object-${hash(Buffer.from(object.external_key))}.enc`
      await writeFile(join(output, file), cifrarBackup(body, key))
      manifest.objects.push({ externalKey: object.external_key, file, sha256 })
    }
    await source.query('commit')
    await writeFile(join(output, 'database.enc'), cifrarBackup(await readFile(dump), key))
    await writeFile(
      join(output, 'manifest.enc'),
      cifrarBackup(Buffer.from(JSON.stringify(manifest)), key),
    )
    // Leer los archivos cifrados reales, no reutilizar el buffer original.
    const verified = JSON.parse(
      descifrarBackup(await readFile(join(output, 'manifest.enc')), key).toString(),
    )
    const recovered = join(temp, 'recovered.dump')
    await writeFile(recovered, descifrarBackup(await readFile(join(output, 'database.enc')), key))
    await target.query(`create role app_worker nologin nobypassrls`)
    for (const extension of verified.extensions) {
      await target.query(`create schema if not exists ${quote(extension.nspname)}`)
      await target.query(
        `create extension if not exists ${quote(extension.extname)} with schema ${quote(extension.nspname)}`,
      )
    }
    // Los esquemas de extensiones ya existen tras el bootstrap; omitir solamente sus CREATE SCHEMA.
    const list = (await command('pg_restore', ['--list', recovered], envPG(restoreUrl))).toString()
    const existingSchemas = (await target.query('select nspname from pg_namespace')).rows.map(
      (r) => r.nspname,
    )
    const filtered = list
      .split('\n')
      .filter(
        (line) => !existingSchemas.some((schema) => new RegExp(` SCHEMA - ${schema} `).test(line)),
      )
      .join('\n')
    const toc = join(temp, 'restore.list')
    await writeFile(toc, filtered)
    await command(
      'pg_restore',
      [
        '--exit-on-error',
        '--no-owner',
        '--no-acl',
        `--use-list=${toc}`,
        '--dbname=contentos_restore',
        recovered,
      ],
      envPG(restoreUrl),
    )
    console.log('Archivo cifrado descifrado y restaurado en la base aislada.')
    if (JSON.stringify(await counts(target)) !== JSON.stringify(verified.counts))
      throw new Error('Las cantidades restauradas no coinciden con el snapshot')
    for (const object of verified.objects)
      if (hash(descifrarBackup(await readFile(join(output, object.file)), key)) !== object.sha256)
        throw new Error('No se pudo restaurar un objeto externo')
    // pg_dump no transporta roles ni sus GRANT. Recrear el aislamiento de aplicación y comprobarlo.
    await target.query(`grant usage on schema public,app to app_worker; grant execute on all functions in schema app to app_worker;
      grant select on projects,project_config to app_worker;
      do $$ declare t record; begin for t in select tablename from pg_tables p where schemaname='public'
        and exists(select 1 from information_schema.columns c where c.table_schema=p.schemaname and c.table_name=p.tablename and c.column_name='project_id') loop
        execute format('grant select,insert,update,delete on %I to app_worker',t.tablename); end loop; end $$`)
    await target.query(`begin; set local role app_worker`)
    const {
      rows: [isolated],
    } = await target.query('select count(*)::int as n from objects')
    await target.query('rollback')
    if (isolated.n !== 0) throw new Error('El simulacro no mantiene el aislamiento sin proyecto')
    const localObjects = (await target.query('select key,body from objects where body is not null'))
      .rows
    for (const object of localObjects)
      if (!object.key.includes(hash(object.body)))
        throw new Error('Un original restaurado no coincide con su huella')
    console.log(
      `Backup cifrado y restauración comprobados: ${Object.keys(manifest.counts).length} tablas, ${objects.length} objetos externos.`,
    )
  } finally {
    await source.end().catch(() => {})
    await target.end().catch(() => {})
    await rm(temp, { recursive: true, force: true }) // Únicamente el directorio creado por mkdtemp.
  }
}
main().catch(() => {
  console.error(
    'Backup/restauración falló. Comprobar configuración y conectividad; no se certificó la copia.',
  )
  process.exitCode = 1
})
