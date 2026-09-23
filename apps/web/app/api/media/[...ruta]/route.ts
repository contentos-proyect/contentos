import { NextResponse } from 'next/server'
import { asProjectId, leerKek, medioValido } from '@contentos/core'
import { leerObjeto } from '@contentos/db'
import { db } from '../../../../lib/engine'

export const dynamic = 'force-dynamic'

/**
 * Un archivo de la biblioteca, para quien traiga la firma.
 *
 * Es la puerta por la que Instagram descarga las imágenes que se le mandan a
 * publicar: su API no acepta subidas, pide una URL. Por eso esta ruta está
 * fuera del inicio de sesión (ver `proxy.ts`), y por eso no sirve nada sin una
 * firma válida y sin caducar para ESE proyecto y ESE archivo (`core/medios.ts`).
 *
 * Todos los fallos contestan lo mismo, 404: decir «firma caducada» a quien no
 * la tiene es darle pistas sobre qué archivos existen.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ ruta: string[] }> },
): Promise<NextResponse> {
  const { ruta } = await params
  const [proyecto, ...partes] = ruta ?? []
  const url = new URL(request.url)
  const kek = leerKek()
  const noEsta = () => new NextResponse('No encontrado', { status: 404 })

  if (!kek || !proyecto || partes.length === 0) return noEsta()
  const firmado = {
    projectId: decodeURIComponent(proyecto),
    key: partes.map(decodeURIComponent).join('/'),
    expira: Number(url.searchParams.get('e')),
    firma: url.searchParams.get('s') ?? '',
  }
  if (!medioValido(kek, firmado)) return noEsta()

  let projectId
  try {
    projectId = asProjectId(firmado.projectId)
  } catch {
    return noEsta()
  }

  const database = await db()
  const objeto = await database.withProject(projectId, (sql) => leerObjeto(sql, firmado.key))
  if (!objeto) return noEsta()

  return new NextResponse(Buffer.from(objeto.body), {
    status: 200,
    headers: {
      'Content-Type': objeto.mimeType,
      'Content-Length': String(objeto.bytes),
      // Lo justo para que la plataforma no lo pida diez veces; nunca más que la
      // propia firma.
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
