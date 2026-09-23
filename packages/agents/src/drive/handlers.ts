import { readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { ContentOsError, type JsonObject, type ProjectId } from '@contentos/core'
import { guardarObjeto } from '@contentos/db'
import type { StepContext, StepHandler } from '@contentos/engine'
import { accesoDrive } from './acceso'
import { type ArchivoDrive, type DriveClient, TIPO_NATIVO } from './cliente'
import { leerRemoto, nombreCache, uriRemota } from './uri'

/**
 * «Vigila esta carpeta de Drive».
 *
 * Es la frase más corta del sistema y la que más trabajo ahorra: en vez de
 * subir cada vídeo a mano por el navegador, se deja el material donde ya está y
 * el sistema va a buscarlo. Todo lo que viene después —sonda, transcripción,
 * comprensión, guion— ya existía; lo que faltaba era la puerta.
 *
 * Tres decisiones sostienen este paso:
 *
 * 1. **El checksum sigue siendo el SHA-256 del contenido de verdad.** Drive da
 *    un MD5 que habría evitado la descarga, pero guardarlo habría roto el
 *    deduplicado contra todo lo demás —lo subido, lo generado— y convertido la
 *    columna en una mentira según de dónde viniera la fila. Así que lo que se
 *    registra, se baja. El precio es ancho de banda; la compra es que un vídeo
 *    subido antes desde el móvil y luego visto en Drive sea UNA fila.
 *
 * 2. **Lo grande no se guarda en la base.** El almacén de objetos tiene un
 *    techo de 8 MB por fila puesto a propósito. Por debajo, el archivo entra
 *    ahí y se comporta exactamente igual que una subida; por encima, el activo
 *    guarda solo su `remote_uri` y quien necesite los bytes se los trae —esa es
 *    la tercera forma que abrió la migración 0018—.
 *
 * 3. **Lo que no se pudo traer NO se marca como visto.** Un archivo saltado por
 *    tamaño o por tipo deja un evento explicándolo y sigue pendiente, así que
 *    subir el techo o añadir soporte lo recoge en el siguiente barrido sin que
 *    nadie tenga que acordarse.
 *
 * Sobre el barrido incremental: la columna `page_token` de `drive_folders` se
 * queda sin usar y no es un olvido. El testigo incremental de verdad de Drive
 * pertenece a `changes.list` y es de la CUENTA entera, no de una carpeta, así
 * que no cabe en una fila por carpeta. Lo que sí es por carpeta y sí es
 * consultable es la fecha de modificación: cada barrido pide solo lo cambiado
 * desde el anterior, con unos minutos de margen hacia atrás, y `drive_seen`
 * filtra lo repetido.
 */

export interface DriveDeps {
  /**
   * Dónde se dejan los bytes que se traen.
   *
   * Es —debe ser— el mismo directorio que usa multimedia: así el vídeo que este
   * paso acaba de bajar ya está en disco cuando el paso de sonda lo pide, y no
   * se descarga dos veces en el mismo minuto.
   */
  workDir: string
  env?: Record<string, string | undefined>
  /**
   * Arranca la comprensión de un activo recién llegado.
   *
   * Se inyecta porque un paso solo tiene la transacción acotada del proyecto, y
   * crear una ejecución necesita la conexión entera. Es el mismo patrón que el
   * motor de imagen en multimedia o los publicadores en publicación: lo que
   * este módulo no puede alcanzar, se le da.
   */
  entender?: (projectId: ProjectId, assetId: string, kind: string) => Promise<string | null>
}

interface Carpeta {
  id: string
  folder_id: string
  folder_name: string
  on_new: string
  last_sync_at: string | null
}

/** Lo que se decidió NO traer, para poder contarlo y explicarlo. */
interface Omitido extends JsonObject {
  archivo: string
  motivo: string
}

/** 8 MB: el techo del almacén de objetos (`objects_tamano_razonable`). */
const TECHO_ALMACEN = 8 * 1024 * 1024

/**
 * Hasta dónde bajar por las subcarpetas.
 *
 * Tres niveles no es un número mágico: es lo que cubre la forma en que la gente
 * organiza material —«2026 / septiembre / brutos»— sin convertir un barrido en
 * un rastreo del disco entero. Sin recursión ninguna, «vigila esta carpeta»
 * devolvería cero archivos en cuanto hubiera una subcarpeta, que es el caso
 * normal y el peor fallo posible: el silencioso.
 */
const PROFUNDIDAD = 3

/** Techo de carpetas por raíz, por si alguien vigila su Drive entero. */
const MAX_CARPETAS = 40

/**
 * Lo que este paso deja escrito de sí mismo.
 *
 * Misma forma siempre, incluso cuando no había nada que hacer. Un resultado que
 * cambia de forma según lo que pasó obliga a quien lo lee —la pantalla, GINO,
 * la prueba— a comprobar antes qué caso le tocó.
 */
interface Resultado extends JsonObject {
  carpetas: number
  revisados: number
  nuevos: number
  reutilizados: number
  lanzados: number
  omitidos: number
  mb: number
  llamadas: number
  motivo: string | null
}

function tipoDe(mimeType: string): 'video' | 'audio' | 'image' | null {
  if (mimeType.startsWith('video/')) return 'video'
  if (mimeType.startsWith('audio/')) return 'audio'
  if (mimeType.startsWith('image/')) return 'image'
  return null
}

/**
 * Las subcarpetas que cuelgan de una, hasta `PROFUNDIDAD` niveles.
 *
 * Va en una consulta aparte —solo carpetas, y SIN filtro de fecha— por una
 * razón medida: Drive no actualiza de forma fiable la fecha de una carpeta
 * cuando cambia lo que hay dentro. Filtrarlas por fecha dejaría invisible una
 * subcarpeta antigua con un vídeo nuevo.
 */
async function descubrirCarpetas(
  cliente: DriveClient,
  raiz: string,
  signal: AbortSignal,
): Promise<{ ids: string[]; llamadas: number }> {
  const ids = [raiz]
  let frontera = [raiz]
  let llamadas = 0

  for (let nivel = 0; nivel < PROFUNDIDAD && frontera.length > 0; nivel++) {
    const siguiente: string[] = []
    for (const id of frontera) {
      if (ids.length >= MAX_CARPETAS) break
      const { archivos, llamadas: n } = await cliente.listar(id, { soloCarpetas: true, signal })
      llamadas += n
      for (const c of archivos) {
        if (ids.includes(c.id) || ids.length >= MAX_CARPETAS) continue
        ids.push(c.id)
        siguiente.push(c.id)
      }
    }
    frontera = siguiente
  }
  return { ids, llamadas }
}

/**
 * Trae un archivo y lo registra como activo.
 *
 * `nuevo: false` significa que el contenido YA estaba en la biblioteca —el
 * mismo vídeo subido antes desde el móvil, por ejemplo—. Entonces no se crea
 * una fila gemela: se le añade a la que ya había de dónde más se le ha visto.
 */
async function registrar(
  ctx: StepContext,
  deps: DriveDeps,
  cliente: DriveClient,
  archivo: ArchivoDrive,
  kind: 'video' | 'audio' | 'image',
): Promise<{ assetId: string; nuevo: boolean; bytes: number }> {
  const uri = uriRemota(archivo.id, archivo.version)
  const destino = join(deps.workDir, nombreCache(uri))

  const { bytes, sha256 } = await cliente.descargar(archivo.id, destino, { signal: ctx.signal })

  // El almacén, solo para lo que cabe. Por encima del techo el activo se queda
  // con su identificador remoto y los bytes se vuelven a traer cuando hagan
  // falta: es exactamente el caso para el que se añadió `remote_uri`.
  let storageKey: string | null = null
  if (bytes <= TECHO_ALMACEN) {
    const cuerpo = await readFile(destino)
    const objeto = await ctx.db.run((sql) =>
      guardarObjeto(sql, ctx.scope.projectId, {
        body: cuerpo,
        mimeType: archivo.mimeType,
        carpeta: kind === 'image' ? 'imagenes' : 'medios',
        origin: 'external',
      }),
    )
    storageKey = objeto.key
  }

  const checksum = Buffer.from(sha256)
  const insertado = await ctx.db.run((sql) =>
    sql.maybeOne<{ id: string }>(
      `insert into assets
         (project_id, kind, origin, remote_uri, storage_key, filename, bytes, checksum, status)
       values ($1,$2,'drive',$3,$4,$5,$6,$7,'registered')
       on conflict (project_id, checksum) do nothing
       returning id`,
      [ctx.scope.projectId, kind, uri, storageKey, archivo.name, bytes, checksum],
    ),
  )

  // Los bytes locales solo sobreviven si son la única copia. Si entraron en el
  // almacén, el disco del worker es prestado y no hay que dejar nada ahí.
  if (storageKey) await rm(destino, { force: true }).catch(() => undefined)

  if (insertado) return { assetId: insertado.id, nuevo: true, bytes }

  const existente = await ctx.db.run((sql) =>
    sql.one<{ id: string }>(
      `update assets
          set remote_uri = coalesce(remote_uri, $2),
              storage_key = coalesce(storage_key, $3)
        where checksum = $1
        returning id`,
      [checksum, uri, storageKey],
    ),
  )
  return { assetId: existente.id, nuevo: false, bytes }
}

const VACIO = (motivo: string): Resultado => ({
  carpetas: 0,
  revisados: 0,
  nuevos: 0,
  reutilizados: 0,
  lanzados: 0,
  omitidos: 0,
  mb: 0,
  llamadas: 0,
  motivo,
})

export function createDriveSync(deps: DriveDeps): StepHandler {
  return async (ctx) => {
    const maxArchivos = Math.max(1, Number(ctx.params['maxFiles'] ?? 15))
    const maxMb = Math.max(1, Number(ctx.params['maxMb'] ?? 600))
    const techo = maxMb * 1024 * 1024

    const carpetas = await ctx.db.run((sql) =>
      sql.query<Carpeta>(
        `select id, folder_id, folder_name, on_new, last_sync_at
           from drive_folders
          where enabled and on_new <> 'ignore'
          order by coalesce(last_sync_at, to_timestamp(0)) asc`,
      ),
    )
    if (carpetas.length === 0) return VACIO('no hay carpetas vigiladas')

    const cliente = await accesoDrive(ctx.db, ctx.scope.projectId, deps.env, ctx.signal)

    const omitidos: Omitido[] = []
    let revisados = 0
    let nuevos = 0
    let reutilizados = 0
    let lanzados = 0
    let bytesTotales = 0
    let llamadas = 0
    // Presupuesto de archivos para TODO el barrido, no por carpeta: lo que se
    // quiere acotar es cuánto dura y cuánto baja este paso, y eso no depende de
    // entre cuántas carpetas se reparta. Las que no entren hoy van primero
    // mañana — por eso la lista viene ordenada por la revisión más antigua.
    let presupuesto = maxArchivos

    for (const carpeta of carpetas) {
      if (presupuesto <= 0) break
      const nombre = carpeta.folder_name
      const comienzo = new Date()

      try {
        const desde = carpeta.last_sync_at ? new Date(carpeta.last_sync_at) : undefined
        const sub = await descubrirCarpetas(cliente, carpeta.folder_id, ctx.signal)
        llamadas += sub.llamadas

        // Lo ya visto, de una vez por carpeta raíz. Preguntar archivo a archivo
        // sería una consulta por elemento justo en el barrido completo, que es
        // el que más elementos tiene.
        const vistos = new Map<string, string>()
        const filas = await ctx.db.run((sql) =>
          sql.query<{ file_id: string; version: string }>(
            `select file_id, version from drive_seen where folder_id = $1`,
            [carpeta.folder_id],
          ),
        )
        for (const f of filas) vistos.set(f.file_id, f.version)

        for (const id of sub.ids) {
          if (presupuesto <= 0) break
          const listado = await cliente.listar(id, {
            ...(desde ? { desde } : {}),
            signal: ctx.signal,
          })
          llamadas += listado.llamadas

          for (const archivo of listado.archivos) {
            if (presupuesto <= 0) break
            if (vistos.get(archivo.id) === archivo.version) continue
            revisados++

            // Los documentos nativos de Google no tienen bytes que bajar: hay
            // que exportarlos, con techo de 10 MB y a un formato que este
            // sistema no procesa. Se dice y se sigue, en vez de fallar.
            if (archivo.mimeType.startsWith(TIPO_NATIVO)) {
              omitidos.push({ archivo: archivo.name, motivo: 'documento nativo de Google' })
              continue
            }
            const kind = tipoDe(archivo.mimeType)
            if (!kind) {
              omitidos.push({
                archivo: archivo.name,
                motivo: `tipo no tratado (${archivo.mimeType})`,
              })
              continue
            }
            if (archivo.size !== null && archivo.size > techo) {
              const mb = Math.round(archivo.size / 1024 / 1024)
              omitidos.push({ archivo: archivo.name, motivo: `${mb} MB, por encima del techo` })
              continue
            }

            presupuesto--
            const reg = await registrar(ctx, deps, cliente, archivo, kind)
            bytesTotales += reg.bytes
            if (reg.nuevo) nuevos++
            else reutilizados++

            await ctx.db.run((sql) =>
              sql.query(
                `insert into drive_seen (project_id, folder_id, file_id, version, asset_id)
                 values ($1,$2,$3,$4,$5)
                 on conflict (project_id, file_id) do update
                    set version = excluded.version,
                        folder_id = excluded.folder_id,
                        asset_id = excluded.asset_id,
                        seen_at = now()`,
                [ctx.scope.projectId, carpeta.folder_id, archivo.id, archivo.version, reg.assetId],
              ),
            )
            vistos.set(archivo.id, archivo.version)

            await ctx.emit({
              kind: 'drive.file_ingested',
              severity: 'info',
              subjectType: 'asset',
              subjectId: reg.assetId,
              summary: reg.nuevo
                ? `Llegó de Drive: ${archivo.name}`
                : `Ya estaba en la biblioteca: ${archivo.name}`,
              data: { carpeta: nombre, bytes: reg.bytes, kind },
            })

            // Y ahora, lo que la carpeta pidió que pasara con lo nuevo. Solo
            // con lo realmente nuevo: relanzar la comprensión de un activo que
            // ya estaba sería pagar el análisis dos veces por el mismo vídeo.
            if (carpeta.on_new === 'understand' && reg.nuevo && deps.entender) {
              const runId = await deps.entender(ctx.scope.projectId, reg.assetId, kind)
              if (runId) lanzados++
            }
          }
        }

        await ctx.db.run((sql) =>
          sql.query(`update drive_folders set last_sync_at = $2, last_error = null where id = $1`, [
            carpeta.id,
            comienzo,
          ]),
        )
      } catch (err) {
        // El fallo de una carpeta no se lleva por delante las demás: si la
        // segunda de cinco perdió el permiso, las otras cuatro tienen que
        // sincronizarse igual. Queda escrito en la fila, que es donde la
        // pantalla de conexiones lo puede enseñar. La forma —`{motivo}`— es la
        // misma que usa `publications.last_error`: una pantalla que enseñe dos
        // errores guardados no debería tener que saber cuál de los dos es.
        const msg = err instanceof Error ? err.message : String(err)
        await ctx.db.run((sql) =>
          sql.query(`update drive_folders set last_error = $2 where id = $1`, [
            carpeta.id,
            JSON.stringify({ at: new Date().toISOString(), motivo: msg }),
          ]),
        )
        await ctx.emit({
          kind: 'drive.folder_failed',
          severity: 'warn',
          summary: `No se pudo revisar «${nombre}»: ${msg}`,
          data: { folderId: carpeta.folder_id },
        })
        // Lo que impide seguir con TODAS las carpetas —la cuenta desconectada,
        // el límite de peticiones— sí para el paso, y con su clase intacta para
        // que el motor sepa si reintentar o pedir intervención.
        if (
          err instanceof ContentOsError &&
          (err.class === 'needs_auth' || err.class === 'rate_limited')
        ) {
          throw err
        }
      }
    }

    // Llamar a Drive es usar una API externa, aunque no cueste dinero. Se anota
    // igual: lo que no se mide no se puede limitar, y el día que Google apriete
    // la cuota hará falta saber quién la gasta.
    if (llamadas > 0) {
      await ctx.spend({
        category: 'api',
        provider: 'google-drive',
        units: llamadas,
        unitType: 'requests',
        costCents: 0,
        free: true,
      })
    }

    if (omitidos.length > 0) {
      await ctx.emit({
        kind: 'drive.files_skipped',
        severity: 'info',
        summary: `${omitidos.length} archivo(s) de Drive quedaron fuera de este barrido`,
        data: { omitidos: omitidos.slice(0, 20) },
      })
    }

    const resultado: Resultado = {
      carpetas: carpetas.length,
      revisados,
      nuevos,
      reutilizados,
      lanzados,
      omitidos: omitidos.length,
      mb: Math.round((bytesTotales / 1024 / 1024) * 10) / 10,
      llamadas,
      motivo: null,
    }
    return resultado
  }
}

/**
 * Los bytes de un activo remoto, en disco.
 *
 * Vive aquí y no en multimedia porque lo que sabe es de Drive —cómo se lee un
 * identificador remoto y cómo se consigue acceso—, y multimedia no tiene por
 * qué saber nada de eso: pide una ruta local y se le da.
 *
 * Es una caché sin invalidación a propósito, igual que la del almacén: el
 * nombre del archivo sale del identificador, y el identificador lleva dentro la
 * versión. Si el archivo está, ES este contenido.
 */
export async function traerRemoto(
  ctx: StepContext,
  uri: string,
  workDir: string,
  env?: Record<string, string | undefined>,
): Promise<string> {
  const destino = join(workDir, nombreCache(uri))
  try {
    const info = await stat(destino)
    if (info.size > 0) return destino
  } catch {
    // No estaba en disco. Se trae abajo.
  }

  const remoto = leerRemoto(uri)
  if (!remoto) {
    throw new ContentOsError(`No se entiende el origen remoto "${uri}"`, { class: 'terminal' })
  }
  const cliente = await accesoDrive(ctx.db, ctx.scope.projectId, env, ctx.signal)
  await cliente.descargar(remoto.id, destino, { signal: ctx.signal })
  return destino
}
