import type { ScopedDb, StepHandler } from '@contentos/engine'
import {
  YouTubePublisher,
  type MemoriaDeSubida,
  type Publisher,
  type SesionDeSubida,
} from '@contentos/publish'
import { accesoGoogle } from '../google/acceso'

/**
 * Los destinos que no se pueden armar en el arranque.
 *
 * `buildPublishStack` monta los publicadores con lo que hay en el entorno, y
 * eso alcanza para el ensayo y para los declarados-sin-conectar. No alcanza
 * para uno real: la credencial de YouTube es **del proyecto**, vive cifrada en
 * la base y se renueva sobre la marcha. Un publicador construido al arrancar el
 * proceso no tiene ni proyecto ni transacción con la que leerla.
 *
 * De ahí esta fábrica: el publicador real se arma DENTRO del paso, que es el
 * único sitio donde existen las dos cosas. Lo que no cambia es el puerto —desde
 * fuera sigue siendo un `Publisher` y nadie más se entera— ni el orden de
 * preferencia: primero lo vivo, y si no hay, lo declarado, que al menos explica
 * qué le falta.
 */

type Ctx = Parameters<StepHandler>[0]

export type FabricaEnVivo = (ctx: Ctx, platform: string) => Promise<Publisher | null>

/**
 * Quién atiende esta plataforma: el adaptador real si lo hay, el declarado si no.
 *
 * Un fallo al construir el vivo NO deja el envío sin destino: cae en el
 * declarado, que responde «no disponible» con su motivo. Publicar de menos es
 * recuperable; publicar por un camino a medio construir, no.
 */
export async function resolverPublisher(
  publishers: readonly Publisher[],
  enVivo: FabricaEnVivo | undefined,
  ctx: Ctx,
  platform: string,
): Promise<Publisher | null> {
  if (enVivo) {
    const vivo = await enVivo(ctx, platform).catch(() => null)
    if (vivo) return vivo
  }
  return publishers.find((p) => p.platform === platform) ?? null
}

/**
 * Dónde se apunta la sesión de subida: en la propia fila del envío.
 *
 * No hace falta una tabla aparte. La marca de idempotencia ya es única por
 * proyecto y ya identifica la fila, así que la prueba de la subida vive pegada
 * a lo que prueba y desaparece con ella si el envío se borra.
 */
export function memoriaEnPublicaciones(db: ScopedDb): MemoriaDeSubida {
  return {
    async recordar(key, sesion) {
      await db.run((sql) =>
        sql.query(`update publications set upload_session = $2::jsonb where idempotency_key = $1`, [
          key,
          JSON.stringify(sesion),
        ]),
      )
    },
    async recuperar(key) {
      const fila = await db.run((sql) =>
        sql.maybeOne<{ upload_session: unknown }>(
          `select upload_session from publications where idempotency_key = $1`,
          [key],
        ),
      )
      return comoSesion(fila?.upload_session)
    },
  }
}

/** `jsonb` llega como objeto o como texto según el conductor; se aceptan los dos. */
function comoSesion(valor: unknown): SesionDeSubida | null {
  let dato = valor
  if (typeof dato === 'string') {
    try {
      dato = JSON.parse(dato)
    } catch {
      return null
    }
  }
  if (!dato || typeof dato !== 'object') return null
  const { uri, bytes } = dato as { uri?: unknown; bytes?: unknown }
  return typeof uri === 'string' && typeof bytes === 'number' ? { uri, bytes } : null
}

/**
 * La fábrica de publicadores reales.
 *
 * Solo se llama si `PUBLISH_LIVE` está puesto: el pestillo es el mismo patrón
 * de siempre —tener la credencial no basta— porque el estreno de lo único
 * irreversible del sistema no debería depender de que alguien recuerde que
 * conectó una cuenta hace tres semanas.
 */
export function fabricaEnVivo(env: Record<string, string | undefined>): FabricaEnVivo {
  const categoryId = env['YOUTUBE_CATEGORY_ID']
  const declarado = env['YOUTUBE_CONTENIDO_SINTETICO']
  const sintetico = declarado === 'true' ? true : declarado === 'false' ? false : undefined

  return async (ctx, platform) => {
    if (platform !== 'youtube') return null
    return new YouTubePublisher({
      // Perezoso a propósito: construir el publicador no debe costar una
      // renovación de token, y `isAvailable` es quien pregunta si se puede.
      acceso: () => accesoGoogle(ctx.db, ctx.scope.projectId, env, ctx.signal),
      memoria: memoriaEnPublicaciones(ctx.db),
      ...(categoryId ? { categoryId } : {}),
      ...(sintetico === undefined ? {} : { sintetico }),
    })
  }
}
