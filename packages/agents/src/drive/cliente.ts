import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { ContentOsError } from '@contentos/core'

/**
 * Google Drive v3, a mano y con lo justo.
 *
 * Sin `googleapis`: ese paquete son decenas de megas de clientes generados para
 * doscientas API, y de aquí se usan exactamente dos llamadas. Meterlo en el
 * despliegue para eso es pagar el peso de todo Google por listar una carpeta.
 *
 * Todo lo que hay aquí está verificado contra la documentación oficial vigente
 * (developers.google.com/workspace/drive/api), no contra la memoria:
 *
 *   · listar   → GET /drive/v3/files con `q`, `fields`, `pageToken`, `pageSize`
 *   · bajar    → GET /drive/v3/files/{id}?alt=media
 *   · renovar  → POST https://oauth2.googleapis.com/token, grant_type=refresh_token
 *
 * Las URL se construyen aquí enteras y nunca salen de datos del usuario, así
 * que no hace falta la guarda anti-SSRF del `FetchAdapter`; lo que sí hace
 * falta y aquel no da es descargar BINARIO —`FetchAdapter` devuelve el cuerpo ya
 * decodificado como texto UTF-8, que para un MP4 es corromperlo—.
 */

const API = 'https://www.googleapis.com/drive/v3'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'

/** La carpeta es un archivo más en Drive; solo se distingue por el tipo. */
export const TIPO_CARPETA = 'application/vnd.google-apps.folder'

/**
 * Prefijo de los documentos nativos de Google (Docs, Hojas, Presentaciones).
 *
 * No tienen bytes que bajar: hay que exportarlos a otro formato por otro
 * endpoint, con un techo de 10 MB. Quedan fuera a propósito — lo que este
 * sistema procesa es material audiovisual, y un documento nativo exportado a
 * PDF no es eso.
 */
export const TIPO_NATIVO = 'application/vnd.google-apps.'

export interface ArchivoDrive {
  id: string
  name: string
  mimeType: string
  /** Sube en cada cambio del servidor, aunque el cambio no se vea. */
  version: string
  /** Ausente en carpetas y accesos directos. */
  size: number | null
  modifiedTime: string | null
}

/** Los campos que se piden: menos es más barato y más rápido. */
const CAMPOS = 'nextPageToken,files(id,name,mimeType,version,size,modifiedTime)'

interface RespuestaLista {
  files?: {
    id?: string
    name?: string
    mimeType?: string
    version?: string
    size?: string
    modifiedTime?: string
  }[]
  nextPageToken?: string
}

function comoError(status: number, cuerpo: string, retryAfter: string | null): ContentOsError {
  const detalle = { muestra: cuerpo.slice(0, 300) }
  if (status === 401 || status === 403) {
    return new ContentOsError(
      `Google Drive rechazó la petición (${status}). Vuelve a conectar la cuenta de Google en «Conexiones», aceptando el acceso a Drive.`,
      { class: 'needs_auth', provider: 'google-drive', status, detail: detalle },
    )
  }
  if (status === 404) {
    return new ContentOsError(
      'Google Drive no encuentra eso. O la carpeta se borró, o la cuenta conectada no es la que tiene acceso.',
      { class: 'terminal', provider: 'google-drive', status, detail: detalle },
    )
  }
  if (status === 429) {
    const segundos = Number(retryAfter)
    return new ContentOsError('Google Drive está limitando las peticiones', {
      class: 'rate_limited',
      provider: 'google-drive',
      status,
      retryAfterMs: Number.isFinite(segundos) && segundos > 0 ? segundos * 1000 : 60_000,
      detail: detalle,
    })
  }
  return new ContentOsError(`Google Drive devolvió ${status}`, {
    class: status >= 500 ? 'retryable' : 'terminal',
    provider: 'google-drive',
    status,
    detail: detalle,
  })
}

export interface TokenRenovado {
  accessToken: string
  expiresInS: number | null
}

/**
 * Cambia el permiso de larga duración por un acceso nuevo.
 *
 * Es lo que permite que el sistema trabaje de noche: el acceso de Google dura
 * una hora, así que sin esto cualquier ciclo automático moriría en cuanto
 * pasara la primera.
 */
export async function renovarAcceso(
  refreshToken: string,
  clientId: string,
  clientSecret: string,
  signal?: AbortSignal,
): Promise<TokenRenovado> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
    ...(signal ? { signal } : {}),
  })
  const cuerpo = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok || typeof cuerpo['access_token'] !== 'string') {
    const descripcion =
      typeof cuerpo['error_description'] === 'string' ? cuerpo['error_description'] : ''
    throw new ContentOsError(
      `No se pudo renovar el acceso a Google (${res.status}). ${descripcion} ` +
        'Desconecta y vuelve a conectar la cuenta.',
      { class: 'needs_auth', provider: 'google-drive', status: res.status },
    )
  }
  return {
    accessToken: cuerpo['access_token'],
    expiresInS: typeof cuerpo['expires_in'] === 'number' ? cuerpo['expires_in'] : null,
  }
}

export interface OpcionesListar {
  /** Solo lo modificado después de esto. Sin ello, barrido completo. */
  desde?: Date | undefined
  /** Solo carpetas: se usa para descubrir subcarpetas sin bajar la lista entera. */
  soloCarpetas?: boolean
  signal?: AbortSignal | undefined
}

export interface Peticion {
  /** Cuántas llamadas costó, para el libro de costes. */
  llamadas: number
}

export interface Listado extends Peticion {
  archivos: ArchivoDrive[]
}

/**
 * Cliente de una cuenta ya autorizada.
 *
 * El token va en el constructor y no en cada llamada porque en la práctica se
 * renueva una vez y se usa muchas: pasarlo por parámetro invitaría a que un
 * sitio se quedara con el caducado.
 */
export class DriveClient {
  constructor(private readonly accessToken: string) {}

  private cabeceras(): Record<string, string> {
    return { authorization: `Bearer ${this.accessToken}` }
  }

  /**
   * Lo que hay dentro de una carpeta, un nivel.
   *
   * `supportsAllDrives` e `includeItemsFromAllDrives` van siempre: sin ellos
   * una carpeta de una unidad compartida —el caso normal en cuanto hay más de
   * una persona— sale vacía sin que nada falle, que es el peor error posible.
   */
  async listar(folderId: string, opts: OpcionesListar = {}): Promise<Listado> {
    const partes = [`'${folderId.replace(/'/g, "\\'")}' in parents`, 'trashed = false']
    if (opts.soloCarpetas) partes.push(`mimeType = '${TIPO_CARPETA}'`)
    else partes.push(`mimeType != '${TIPO_CARPETA}'`)
    // Un margen hacia atrás: un archivo subido mientras corría el barrido
    // anterior tiene fecha anterior a su final, y sin margen no lo vería nadie
    // nunca. Repetir uno ya visto no cuesta nada —`drive_seen` lo filtra—.
    if (opts.desde) {
      const margen = new Date(opts.desde.getTime() - 300_000).toISOString()
      partes.push(`modifiedTime > '${margen}'`)
    }

    const archivos: ArchivoDrive[] = []
    let pageToken: string | undefined
    let llamadas = 0

    do {
      const u = new URL(`${API}/files`)
      u.searchParams.set('q', partes.join(' and '))
      u.searchParams.set('fields', CAMPOS)
      u.searchParams.set('pageSize', '200')
      u.searchParams.set('orderBy', 'modifiedTime desc')
      u.searchParams.set('supportsAllDrives', 'true')
      u.searchParams.set('includeItemsFromAllDrives', 'true')
      if (pageToken) u.searchParams.set('pageToken', pageToken)

      const res = await fetch(u, {
        headers: this.cabeceras(),
        ...(opts.signal ? { signal: opts.signal } : {}),
      })
      llamadas++
      if (!res.ok) {
        throw comoError(
          res.status,
          await res.text().catch(() => ''),
          res.headers.get('retry-after'),
        )
      }
      const cuerpo = (await res.json()) as RespuestaLista
      for (const f of cuerpo.files ?? []) {
        if (!f.id || !f.name) continue
        archivos.push({
          id: f.id,
          name: f.name,
          mimeType: f.mimeType ?? 'application/octet-stream',
          // Sin versión no hay forma de saber si un archivo cambió. Se usa la
          // fecha como sustituto antes que descartarlo.
          version: f.version ?? f.modifiedTime ?? '0',
          size: f.size !== undefined ? Number(f.size) : null,
          modifiedTime: f.modifiedTime ?? null,
        })
      }
      pageToken = cuerpo.nextPageToken
      // Techo duro: una carpeta con cien mil archivos no se barre en un paso, y
      // seguir paginando sin fin es cómo se agota el tiempo del trabajo.
    } while (pageToken && archivos.length < 2000)

    return { archivos, llamadas }
  }

  /**
   * Trae los bytes a un archivo local y devuelve su SHA-256.
   *
   * Va por streaming y no por `arrayBuffer()` porque el caso que justifica todo
   * esto es el vídeo largo: cargar medio giga en memoria para escribirlo en
   * disco es la forma más rápida de tumbar el worker.
   *
   * El hash se calcula DE PASO, sobre los mismos bytes que se escriben. Así no
   * puede desviarse de lo guardado ni hay que releer el archivo para saberlo.
   */
  async descargar(
    fileId: string,
    destino: string,
    opts: { signal?: AbortSignal | undefined } = {},
  ): Promise<{ bytes: number; sha256: Buffer }> {
    const u = new URL(`${API}/files/${encodeURIComponent(fileId)}`)
    u.searchParams.set('alt', 'media')
    u.searchParams.set('supportsAllDrives', 'true')

    const res = await fetch(u, {
      headers: this.cabeceras(),
      ...(opts.signal ? { signal: opts.signal } : {}),
    })
    if (!res.ok || !res.body) {
      throw comoError(res.status, await res.text().catch(() => ''), res.headers.get('retry-after'))
    }

    await mkdir(dirname(destino), { recursive: true })
    const hash = createHash('sha256')
    let bytes = 0

    try {
      await pipeline(
        // El cuerpo de `fetch` es un stream web; `Readable.fromWeb` lo convierte
        // sin materializarlo.
        Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]),
        async function* (origen) {
          for await (const trozo of origen) {
            const buf = trozo as Buffer
            hash.update(buf)
            bytes += buf.length
            yield buf
          }
        },
        createWriteStream(destino),
      )
    } catch (err) {
      // Un archivo a medias es peor que ninguno: parece descargado y tiene el
      // nombre correcto, así que el siguiente intento se lo creería.
      await rm(destino, { force: true }).catch(() => undefined)
      throw err
    }

    return { bytes, sha256: hash.digest() }
  }
}
