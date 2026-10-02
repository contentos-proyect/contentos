// Transferencia verificable e idempotente. No borrar en Postgres hasta que R2 responda con los mismos bytes.
import { PgDb, r2Configurado, peticionR2, huellaDe } from '@contentos/db'
if (!r2Configurado() || !process.env.DATABASE_URL)
  throw new Error('Configura R2 y DATABASE_URL antes de migrar')
const db = PgDb.fromUrl(process.env.DATABASE_URL)
try {
  const rows = await db.withSystem((sql) =>
    sql.query(
      `select project_id,key,body from objects where body is not null and (mime_type like 'video/%' or bytes>1048576) order by created_at limit 20`,
    ),
  )
  let count = 0
  for (const row of rows) {
    const bytes = Buffer.from(row.body)
    const external = `${row.project_id}/${row.key}`
    await peticionR2(external, 'PUT', bytes)
    const readback = Buffer.from(await (await peticionR2(external, 'GET')).arrayBuffer())
    if (huellaDe(readback) !== huellaDe(bytes))
      throw new Error('R2 no conserva la huella del original; se conserva Postgres')
    await db.withSystem((sql) =>
      sql.query(
        `update objects set external_key=$1,external_bytes=$2,body=null where project_id=$3 and key=$4 and body=$5`,
        [external, bytes.length, row.project_id, row.key, bytes],
      ),
    )
    count++
  }
  console.log(`${count} objetos verificados en R2. Repite por lotes hasta completar.`)
} finally {
  await db.close()
}
