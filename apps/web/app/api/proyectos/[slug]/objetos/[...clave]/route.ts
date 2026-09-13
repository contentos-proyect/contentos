import { findProjectBySlug, objetoDelProyecto } from '../../../../../../lib/queries'
import { sesionActual } from '../../../../../../lib/auth'

/**
 * Sirve un objeto del almacén.
 *
 * Tres cosas que esta ruta hace a propósito:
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
 */
export async function GET(
  _req: Request,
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
  const objeto = await objetoDelProyecto(proyecto.id, key)
  if (!objeto) return new Response('No existe', { status: 404 })

  return new Response(Buffer.from(objeto.body), {
    headers: {
      'content-type': objeto.mimeType,
      'content-length': String(objeto.bytes),
      'cache-control': 'private, max-age=31536000, immutable',
      // Por si algún día se sirve algo que el navegador interpretaría.
      'x-content-type-options': 'nosniff',
    },
  })
}
