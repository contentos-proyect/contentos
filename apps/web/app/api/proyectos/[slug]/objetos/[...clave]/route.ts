import { leerObjetoParcial, medidaDeObjeto } from '@contentos/db'
import { findProjectBySlug } from '../../../../../../lib/queries'
import { flujoObjeto } from '../../../../../../lib/flujo-objeto'
import { sesionActual } from '../../../../../../lib/auth'
import { db } from '../../../../../../lib/engine'
import { resolverRango } from '../../../../../../lib/rango'

/**
 * Sirve un objeto del almacén.
 *
 * Cuatro cosas que esta ruta hace a propósito:
 *
 * 1 · **Comprueba la sesión de verdad.** El cerrojo de fuera (`proxy.ts`) solo
 *     mira si HAY cookie; una imagen de un proyecto no se sirve por tener una
 *     cookie cualquiera. Aquí se consulta la base.
 *
 * 2 · **La clave se resuelve DENTRO del proyecto del slug.** El `projectId` sale
 *     del slug de la URL y el objeto se lee con ese scope, así que pedir la
 *     clave de otro proyecto devuelve 404 aunque la clave sea correcta. No es
 *     una comprobación extra: es el aislamiento por filas de la base.
 *
 * 3 · **Caché inmutable.** La clave ES el hash del contenido, así que el mismo
 *     URL nunca devuelve bytes distintos. Es `private` porque esto no es
 *     público: no debe quedar en la caché de un CDN compartido.
 *
 * 4 · **`Range`, como `api/media`.** Por aquí pasan los vídeos que reproduce la
 *     Biblioteca: el `<video>` pide tramos para poder buscar, Safari no
 *     reproduce sin un 206, y un vídeo de más de 4,5 MB entero no cabe en la
 *     respuesta de una función de Vercel (`lib/rango.ts` lo recorta a 4 MB).
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ slug: string; clave: string[] }> },
) {
  const usuario = await sesionActual()
  if (!usuario) return new Response('No autorizado', { status: 401 })

  const { slug, clave } = await params
  const proyecto = await findProjectBySlug(slug)
  if (!proyecto) return new Response('No existe', { status: 404 })

  // El catch-all llega troceado por '/'; la clave es justamente
  // 'imagenes/<hash>.jpg', así que se vuelve a unir tal cual.
  const key = clave.map((t) => decodeURIComponent(t)).join('/')

  const cabeceraRango = req.headers.get('range')
  if (!cabeceraRango) {
    const database = await db()
    const objeto = await database.withProject(proyecto.id, (sql) => medidaDeObjeto(sql, key))
    if (!objeto) return new Response('No existe', { status: 404 })
    return new Response(flujoObjeto(database, proyecto.id, key, objeto.bytes), {
      headers: {
        'content-type': objeto.mimeType,
        'content-length': String(objeto.bytes),
        'accept-ranges': 'bytes',
        'cache-control': 'private, max-age=31536000, immutable',
        // Por si algún día se sirve algo que el navegador interpretaría.
        'x-content-type-options': 'nosniff',
      },
    })
  }

  const database = await db()
  const medida = await database.withProject(proyecto.id, (sql) => medidaDeObjeto(sql, key))
  if (!medida) return new Response('No existe', { status: 404 })

  const rango = resolverRango(cabeceraRango, medida.bytes)
  if (rango === null || rango === 'invalido') {
    return new Response(null, {
      status: 416,
      headers: { 'content-range': `bytes */${medida.bytes}`, 'accept-ranges': 'bytes' },
    })
  }

  const longitud = rango.fin - rango.inicio + 1
  const trozo = await database.withProject(proyecto.id, (sql) =>
    leerObjetoParcial(sql, key, rango.inicio, longitud),
  )
  if (!trozo) return new Response('No existe', { status: 404 })

  return new Response(Buffer.from(trozo.body), {
    status: 206,
    headers: {
      'content-type': trozo.mimeType,
      'content-length': String(longitud),
      'content-range': `bytes ${rango.inicio}-${rango.fin}/${medida.bytes}`,
      'accept-ranges': 'bytes',
      'cache-control': 'private, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
    },
  })
}
