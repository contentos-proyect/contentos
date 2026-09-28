import { NextResponse } from 'next/server'
import { asProjectId, leerKek, medioValido, type ProjectId } from '@contentos/core'
import { leerObjetoParcial, medidaDeObjeto } from '@contentos/db'
import { db } from '../../../../lib/engine'
import { resolverRango, TOPE_RANGO_BYTES } from '../../../../lib/rango'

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
 * es el límite de respuesta de las funciones de Vercel para una respuesta NO
 * transmitida, no un capricho: sin él, pedir 'bytes=0-' en un vídeo de 6 MB
 * tiraría la función entera.
 *
 * Meta, en cambio, descarga el vídeo de un Reel o de una página SIN `Range`:
 * pide la URL entera de una vez. Ese límite de 4,5 MB es del payload de la
 * respuesta, y la documentación de Vercel confirma que una función que
 * TRANSMITE su respuesta —no la arma entera en memoria y la devuelve de una
 * vez— no está sujeta a él (sí sigue estándolo el cuerpo de la petición, lo
 * que aquí no aplica: esto es una descarga, no una subida). Por eso la rama
 * sin `Range` no trae el objeto entero a un `Buffer` y lo devuelve: arma un
 * `ReadableStream` que lo va leyendo de la base en tramos del mismo tamaño que
 * un `Range` (`TOPE_RANGO_BYTES`) y los va encolando, así que un vídeo de
 * hasta 8 MB —el techo de la tabla `objects`, migración 0016— llega entero sin
 * que la función tenga que sostenerlo de golpe.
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

  // El tamaño total hace falta ANTES de decidir nada, con Range o sin él: sin
  // Range es el `Content-Length` de la transmisión; con Range, el 416 y el
  // recorte a 4 MB dependen de él. Se pide aparte y sin el cuerpo.
  const medida = await database.withProject(projectId, (sql) => medidaDeObjeto(sql, firmado.key))
  if (!medida) return noEsta()

  const rangoHeader = request.headers.get('range')
  if (!rangoHeader) {
    return new NextResponse(flujoDelObjeto(database, projectId, firmado.key, medida.bytes), {
      status: 200,
      headers: {
        'Content-Type': medida.mimeType,
        'Content-Length': String(medida.bytes),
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

/**
 * Lee un objeto de la base en tramos de `TOPE_RANGO_BYTES` y los va
 * encolando, para que la respuesta salga TRANSMITIDA en vez de como un
 * `Buffer` entero armado en memoria (el porqué está en la documentación de la
 * ruta, arriba).
 */
function flujoDelObjeto(
  database: Awaited<ReturnType<typeof db>>,
  projectId: ProjectId,
  key: string,
  bytes: number,
): ReadableStream<Uint8Array> {
  let leido = 0
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (leido >= bytes) {
        controller.close()
        return
      }
      const longitud = Math.min(TOPE_RANGO_BYTES, bytes - leido)
      const trozo = await database.withProject(projectId, (sql) =>
        leerObjetoParcial(sql, key, leido, longitud),
      )
      if (!trozo) {
        // El objeto desapareció entre medirlo y leerlo: mejor cortar el flujo
        // con un error que mandar menos bytes de los que dijo `Content-Length`
        // sin que quien lo descarga se entere de que salió mal.
        controller.error(new Error(`el objeto ${key} desapareció durante la transmisión`))
        return
      }
      controller.enqueue(Buffer.from(trozo.body))
      leido += longitud
    },
  })
}
