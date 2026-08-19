/* eslint-disable no-console */
import { createDb } from '../factory.js'
import { migrate } from '../migrate.js'

/**
 * `npm run db:migrate`
 *
 * Sin DATABASE_URL migra la base local de PGlite; con ella, la real. Las
 * migraciones nunca corren dentro de una petición HTTP, así que pueden leer
 * del sistema de ficheros sin problemas de empaquetado.
 */
const db = await createDb()
try {
  const target = process.env['DATABASE_URL'] ? 'Postgres remoto' : 'PGlite local'
  console.log(`Migrando ${target}...`)
  const result = await migrate(db)
  for (const v of result.applied) console.log(`  aplicada  ${v}`)
  for (const v of result.skipped) console.log(`  ya estaba ${v}`)
  console.log(
    result.applied.length > 0
      ? `\n${result.applied.length} migración(es) aplicada(s).`
      : '\nNada que hacer: el esquema está al día.',
  )
} catch (err) {
  console.error('\nLa migración falló:', err instanceof Error ? err.message : err)
  process.exitCode = 1
} finally {
  await db.close()
}
