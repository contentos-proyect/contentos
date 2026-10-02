// Prueba del formato PostgreSQL real en dos contenedores aislados de CI. Ninguna credencial de producción.
import { PgDb, guardarObjeto } from '@contentos/db'
import { migrate } from '@contentos/db/migrate'
import { asProjectId } from '@contentos/core'
const url = process.env.CONTENTOS_BACKUP_DATABASE_URL ?? ''
const u = new URL(url)
if (!['127.0.0.1', 'localhost'].includes(u.hostname) || u.pathname != '/contentos_fixture')
  throw new Error('Fixture permitida solo en localhost/contentos_fixture')
const db = PgDb.fromUrl(url)
try {
  await migrate(db)
  const p = await db.withSystem((sql) =>
    sql.one(
      "insert into projects(slug,name) values('backup-fixture','Prueba aislada') returning id",
    ),
  )
  const id = asProjectId(p.id)
  await db.withProject(id, async (sql) => {
    await guardarObjeto(sql, id, {
      body: Buffer.from('original privado de prueba'),
      mimeType: 'text/plain',
      carpeta: 'prueba',
    })
    await sql.query(
      `insert into knowledge_items(project_id,title,summary,relevance) values($1,'Una muestra comprobable','Texto que debe conservarse',0.8)`,
      [id],
    )
  })
  console.log('Fixture aislada preparada para comprobar copia y restauración.')
} finally {
  await db.close()
}
