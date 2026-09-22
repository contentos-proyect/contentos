import type { JsonObject } from '@contentos/core'
import type { StepContext, StepHandler } from '@contentos/engine'
import { leerCredencial } from '../credenciales'
import { accesoGoogle, PROVEEDOR_GOOGLE } from '../google/acceso'

/**
 * Los destinos de publicación, preguntados a la plataforma.
 *
 * Conectar una cuenta guardaba la credencial y nada más: la tabla `channels`
 * solo la llenaba el botón del canal de ensayo. Y todo lo que viene después
 * pregunta por `channels` —el plan decide para qué redes planificar según los
 * canales conectados, y el envío necesita uno—, así que con Google y Meta
 * conectados el sistema seguía creyendo que no tenía a dónde publicar. El plan
 * contestaba «el proyecto no tiene ningún canal conectado» y no proponía nada.
 *
 * Este paso cierra ese hueco preguntando a cada plataforma qué cuentas hay
 * detrás de la credencial. Corre al volver de conectar, en cada mantenimiento
 * —así una cuenta conectada antes de que existiera se arregla sola— y cuando
 * GINO recibe el encargo de la semana.
 *
 * Lo que NO hace, a propósito:
 * - No da de baja canales que la plataforma ya no devuelve. Una respuesta vacía
 *   por un permiso a medias no es lo mismo que una cuenta borrada, y marcar
 *   como revocado lo que solo no se pudo leer pararía envíos que iban bien.
 * - No crea páginas de Facebook. Hoy no hay adaptador ni permiso para publicar
 *   en ellas, y un canal conectado hace que el plan le reserve huecos: serían
 *   piezas escritas para un sitio al que nunca van a llegar.
 * - Un proveedor que falla no tumba al otro. Cada uno se intenta aparte y su
 *   fallo se cuenta en la salida, que es lo que lee quien lo lanzó.
 */

export interface CanalDescubierto {
  platform: 'youtube' | 'instagram'
  externalId: string
  handle: string | null
  nombre: string | null
}

type Buscar = typeof fetch

/** La misma versión que usa el canje de tokens en la web. */
const GRAPH = 'https://graph.facebook.com/v21.0'

async function pedir(
  buscar: Buscar,
  url: string,
  token: string,
  signal?: AbortSignal,
): Promise<unknown> {
  const res = await buscar(url, {
    headers: { Authorization: `Bearer ${token}` },
    ...(signal ? { signal } : {}),
  })
  if (!res.ok) {
    const detalle = (await res.text().catch(() => '')).slice(0, 160)
    throw new Error(`respondió ${res.status}${detalle ? `: ${detalle}` : ''}`)
  }
  return res.json()
}

/** Los canales de YouTube de la cuenta de Google conectada. */
export async function canalesDeYoutube(
  token: string,
  buscar: Buscar = fetch,
  signal?: AbortSignal,
): Promise<CanalDescubierto[]> {
  const cuerpo = (await pedir(
    buscar,
    'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
    token,
    signal,
  )) as { items?: { id?: string; snippet?: { title?: string; customUrl?: string } }[] }
  return (cuerpo.items ?? [])
    .filter((c): c is { id: string; snippet?: { title?: string; customUrl?: string } } =>
      Boolean(c.id),
    )
    .map((c) => ({
      platform: 'youtube' as const,
      externalId: c.id,
      handle: c.snippet?.customUrl ?? null,
      nombre: c.snippet?.title ?? null,
    }))
}

/**
 * Las cuentas profesionales de Instagram colgadas de las páginas que gestiona
 * la cuenta de Meta. Es el identificador que pide la API para publicar
 * (`/{ig-user-id}/media`), no el nombre de usuario.
 */
export async function canalesDeInstagram(
  token: string,
  buscar: Buscar = fetch,
  signal?: AbortSignal,
): Promise<CanalDescubierto[]> {
  const cuerpo = (await pedir(
    buscar,
    `${GRAPH}/me/accounts?fields=name,instagram_business_account{id,username,name}&limit=50`,
    token,
    signal,
  )) as {
    data?: {
      name?: string
      instagram_business_account?: { id?: string; username?: string; name?: string }
    }[]
  }
  const vistos = new Set<string>()
  const canales: CanalDescubierto[] = []
  for (const pagina of cuerpo.data ?? []) {
    const ig = pagina.instagram_business_account
    if (!ig?.id || vistos.has(ig.id)) continue
    vistos.add(ig.id)
    canales.push({
      platform: 'instagram',
      externalId: ig.id,
      handle: ig.username ? `@${ig.username}` : null,
      nombre: ig.name ?? pagina.name ?? null,
    })
  }
  return canales
}

interface Fuente {
  provider: string
  plataforma: CanalDescubierto['platform']
  token: (ctx: StepContext, env: Record<string, string | undefined>) => Promise<string | null>
  listar: (token: string, buscar: Buscar, signal?: AbortSignal) => Promise<CanalDescubierto[]>
}

const FUENTES: readonly Fuente[] = [
  {
    provider: PROVEEDOR_GOOGLE,
    plataforma: 'youtube',
    // Google caduca en una hora: `accesoGoogle` renueva y guarda si hace falta.
    token: async (ctx, env) =>
      (await leerCredencial(ctx.db, ctx.scope.projectId, PROVEEDOR_GOOGLE))
        ? await accesoGoogle(ctx.db, ctx.scope.projectId, env, ctx.signal)
        : null,
    listar: canalesDeYoutube,
  },
  {
    provider: 'meta',
    plataforma: 'instagram',
    // Meta da un token de sesenta días que no se renueva por detrás.
    token: async (ctx) =>
      (await leerCredencial(ctx.db, ctx.scope.projectId, 'meta'))?.accessToken ?? null,
    listar: canalesDeInstagram,
  },
]

export interface DescubrirDeps {
  fetch?: Buscar
  env?: Record<string, string | undefined>
}

export function createDescubrirCanales(deps: DescubrirDeps = {}): StepHandler {
  return async (ctx) => {
    const buscar = deps.fetch ?? fetch
    const env = deps.env ?? process.env
    const encontrados: string[] = []
    const nuevos: string[] = []
    const fallos: string[] = []
    let cuentas = 0

    for (const fuente of FUENTES) {
      let canales: CanalDescubierto[]
      try {
        const token = await fuente.token(ctx, env)
        if (!token) continue
        cuentas++
        canales = await fuente.listar(token, buscar, ctx.signal)
      } catch (err) {
        fallos.push(`${fuente.plataforma}: ${err instanceof Error ? err.message : String(err)}`)
        continue
      }
      if (canales.length === 0) {
        fallos.push(
          fuente.plataforma === 'instagram'
            ? 'instagram: la cuenta de Meta no tiene ninguna cuenta profesional de Instagram vinculada a una página'
            : 'youtube: la cuenta de Google no tiene canal de YouTube',
        )
        continue
      }

      for (const c of canales) {
        const fila = await ctx.db.run((sql) =>
          sql.one<{ nuevo: boolean }>(
            `insert into channels
               (project_id, platform, external_account_id, handle, display_name, credential_id, status, verified_at)
             values ($1, $2, $3, $4, $5,
                     (select id from credentials where provider = $6 and label = 'default'),
                     'connected', now())
             on conflict (project_id, platform, external_account_id) do update
                set handle = excluded.handle,
                    display_name = excluded.display_name,
                    credential_id = excluded.credential_id,
                    status = 'connected',
                    verified_at = now()
             returning (xmax = 0) as nuevo`,
            [ctx.scope.projectId, c.platform, c.externalId, c.handle, c.nombre, fuente.provider],
          ),
        )
        const etiqueta = `${c.platform} ${c.handle ?? c.nombre ?? c.externalId}`
        encontrados.push(etiqueta)
        if (fila.nuevo) {
          nuevos.push(etiqueta)
          await ctx.emit({
            kind: 'channel.connected',
            severity: 'info',
            summary: `Canal listo para publicar: ${etiqueta}`,
            data: { platform: c.platform, externalId: c.externalId },
          })
        }
      }
    }

    if (fallos.length > 0) {
      await ctx.emit({
        kind: 'channel.discovery_failed',
        severity: 'warn',
        summary: `No pude leer los canales de ${fallos.length === 1 ? 'una cuenta' : `${fallos.length} cuentas`}`,
        data: { fallos },
      })
    }

    const salida: JsonObject = {
      cuentas,
      encontrados,
      nuevos,
      fallos,
      motivo: cuentas === 0 ? 'no hay ninguna cuenta de Google ni de Meta conectada' : null,
    }
    return salida
  }
}
