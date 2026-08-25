/**
 * Reaplica migraciones concretas.
 *
 * Existe porque PGlite es una base EN PROCESO: si el servidor de desarrollo la
 * tiene abierta mientras la CLI migra, cada uno trabaja sobre su copia en
 * memoria y el último en volcar pisa al otro. El síntoma es desconcertante —
 * la migración dice que se aplicó y la tabla no existe.
 *
 *   npx tsx scripts/reaplicar-migracion.mjs 0010_drive
 *
 * Las migraciones son idempotentes (`create table if not exists`), así que
 * reaplicar no destruye nada. PARA EL SERVIDOR ANTES.
 */
import { createDb } from '@contentos/db'

const ids = process.argv.slice(2)
if (ids.length === 0) {
  console.error('Uso: npx tsx scripts/reaplicar-migracion.mjs <id> [id...]')
  process.exit(1)
}

const db = await createDb()
const antes = await db.withSystem((sql) =>
  sql.query(`select tablename from pg_tables where schemaname = 'public' order by tablename`),
)
console.log(`${antes.length} tablas antes`)

await db.withSystem((sql) =>
  sql.query(`delete from schema_migrations where version = any($1::text[])`, [ids]),
)
console.log(`retirados los registros de: ${ids.join(', ')}`)
await db.close?.()
