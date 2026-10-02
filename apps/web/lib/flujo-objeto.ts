import type { ProjectId } from '@contentos/core'
import { leerObjetoParcial, type Db } from '@contentos/db'
/** Sirve los originales grandes sin cargar cientos de MB en una función web. */
export function flujoObjeto(db: Db, projectId: ProjectId, key: string, bytes: number) {
  let offset = 0
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (offset >= bytes) {
        controller.close()
        return
      }
      const length = Math.min(1024 * 1024, bytes - offset)
      const chunk = await db.withProject(projectId, (sql) =>
        leerObjetoParcial(sql, key, offset, length),
      )
      if (!chunk || chunk.body.length !== length) {
        controller.error(new Error('Objeto incompleto'))
        return
      }
      controller.enqueue(chunk.body)
      offset += length
    },
  })
}
