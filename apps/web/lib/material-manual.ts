import 'server-only'
import type { Db } from '@contentos/db'
import { guardarObjeto, huellaDe } from '@contentos/db'
import type { ProjectId } from '@contentos/core'
import { formatoDe, medirImagen } from '@contentos/media'
import { revisar } from './subida'

// La carga directa debe caber también en el límite HTTP de Vercel, no sólo en Postgres.
export const TOPE_CARGA_MANUAL = 4 * 1024 * 1024

export async function guardarFotosManuales(database: Db, proyecto: ProjectId, archivos: File[]) {
  if (archivos.length > 10 || archivos.reduce((n, f) => n + f.size, 0) > TOPE_CARGA_MANUAL)
    throw new Error(
      'La carga admite hasta diez fotos y 4 MB en total. Reduce las imágenes o utiliza la Biblioteca',
    )
  const revisados = await Promise.all(
    archivos.map(async (f) => {
      const v = revisar(f.name, f.type, f.size)
      if (!v.ok || v.tipo.kind !== 'image')
        throw new Error(
          'La carga directa admite fotos; elige los vídeos ya comprobados desde la Biblioteca',
        )
      const body = new Uint8Array(await f.arrayBuffer()),
        mime = formatoDe(body)
      if (!mime) throw new Error('Alguna foto no contiene una imagen válida')
      const medidas = medirImagen(body, mime)
      if (!medidas) throw new Error('No se pudieron leer las dimensiones de una foto')
      return { body, mime, medidas, nombre: v.nombre }
    }),
  )
  return database.withProject(proyecto, async (sql) => {
    const ids: string[] = []
    for (const foto of revisados) {
      const o = await guardarObjeto(sql, proyecto, {
        body: foto.body,
        mimeType: foto.mime,
        carpeta: 'imagenes',
        origin: 'upload',
      })
      const a = await sql.one<{ id: string }>(
        `insert into assets(project_id,kind,origin,storage_key,filename,bytes,checksum,width,height,status)
         values($1,'image','upload',$2,$3,$4,$5,$6,$7,'ready')
         on conflict(project_id,checksum) do update set storage_key=coalesce(assets.storage_key,excluded.storage_key) returning id`,
        [
          proyecto,
          o.key,
          foto.nombre,
          o.bytes,
          Buffer.from(huellaDe(foto.body), 'hex'),
          foto.medidas.width,
          foto.medidas.height,
        ],
      )
      ids.push(a.id)
    }
    if (new Set(ids).size !== ids.length) throw new Error('La selección contiene fotos repetidas')
    return ids
  })
}
