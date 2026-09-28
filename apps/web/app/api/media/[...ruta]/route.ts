import { NextResponse } from 'next/server'
import { asProjectId, leerKek, medioValido } from '@contentos/core'
import { leerObjeto, leerObjetoParcial, medidaDeObjeto } from '@contentos/db'
import { db } from '../../../../lib/engine'
import { resolverRango } from '../../../../lib/rango'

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
 *
 * También sirve `Range` (RFC 7233, un solo tramo): el `<video>` del navegador
 * lo pide para poder buscar por la barra, y Safari directamente no reproduce
 * nada si la primera respuesta no es 206. El recorte a 4 MB (`lib/rango.ts`)
 * es el límite de respuesta de las funciones de Vercel, no un capricho: sin
 * él, pedir 'bytes=0-' en un vídeo de 6 MB tiraría la función entera.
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

  // Sin Range: el comportamiento de siempre, objeto entero. Con Range hace
  // falta el tamaño total ANTES de decidir nada —el 416 y el recorte a 4 MB
  // dependen de él— así que se pide aparte y sin el cuerpo.
  const rangoHeader = request.headers.get('range')
  if (!rangoHeader) {
    const objeto = await database.withProject(projectId, (sql) => leerObjeto(sql, firmado.key))
    if (!objeto) return noEsta()
    return new NextResponse(Buffer.from(objeto.body), {
      status: 200,
      headers: {
        'Content-Type': objeto.mimeType,
        'Content-Length': String(objeto.bytes),
        // El <video> del navegador solo pide Range si anuncia antes que se
        // admite; sin esta cabecera, Safari ni lo intenta.
        'Accept-Ranges': 'bytes',
        // Lo justo para que la plataforma no lo pida diez veces; nunca más que la
        // propia firma.
        'Cache-Control': 'private, max-age=300',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  }

  const medida = await database.withProject(projectId, (sql) => medidaDeObjeto(sql, firmado.key))
  if (!medida) return noEsta()

  const rango = resolverRango(rangoHeader, medida.bytes)
  // `rango` solo es `null` sin cabecera Range, y aquí ya se sabe que la hay:
  // la comprobación es para el tipo, no porque pueda pasar de verdad.
  if (rango === null) return noEsta()
  if (rango === 'invalido') {
    return new NextResponse(null, {
      status: 416,
      headers: {
        'Content-Range': `bytes */${medida.bytes}`,
        'Accept-Ranges': 'bytes',
      },
    })
  }

  const longitud = rango.fin - rango.inicio + 1
  const trozo = await database.withProject(projectId, (sql) =>
    leerObjetoParcial(sql, firmado.key, rango.inicio, longitud),
  )
  if (!trozo) return noEsta()

  return new NextResponse(Buffer.from(trozo.body), {
    status: 206,
    headers: {
      'Content-Type': trozo.mimeType,
      'Content-Length': String(longitud),
      'Content-Range': `bytes ${rango.inicio}-${rango.fin}/${medida.bytes}`,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
