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
 * - Un proveedor que falla no tumba al otro. Cada uno se intenta aparte y su
 *   fallo se cuenta en la salida, que es lo que lee quien lo lanzó.
 */

export interface CanalDescubierto {
  platform: 'youtube' | 'instagram' | 'facebook'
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

/**
 * Las páginas de Facebook que gestiona la cuenta de Meta conectada. Mismo
 * `/me/accounts` que `canalesDeInstagram` — una llamada aparte y no la misma
 * porque cada `Fuente` de la tabla de abajo se intenta y se cuenta por su
 * cuenta, y una página sin Instagram detrás sigue siendo un destino válido
 * para publicar.
 */
export async function canalesDeFacebook(
  token: string,
  buscar: Buscar = fetch,
  signal?: AbortSignal,
): Promise<CanalDescubierto[]> {
  const cuerpo = (await pedir(
    buscar,
    `${GRAPH}/me/accounts?fields=id,name&limit=50`,
    token,
    signal,
  )) as { data?: { id?: string; name?: string }[] }
  return (cuerpo.data ?? [])
    .filter((p): p is { id: string; name?: string } => Boolean(p.id))
    .map((p) => ({
      platform: 'facebook' as const,
      externalId: p.id,
      handle: null,
      nombre: p.name ?? null,
    }))
}

/**
 * Por qué Meta dice que no. Un «API access blocked» no distingue entre un
 * token caducado, un permiso que falta o una app que Meta ha frenado, y cada
 * cosa se arregla en un sitio distinto. Se le pregunta a `debug_token` con la
 * llave de la app y se prueba lo más básico (`/me`) con la del usuario: si
 * hasta eso falla, el bloqueo es de la app o de la cuenta, no de un permiso.
 */
export async function diagnosticoDeMeta(
  token: string,
  env: Record<string, string | undefined>,
  buscar: Buscar = fetch,
  signal?: AbortSignal,
): Promise<string> {
  const partes: string[] = []
  const app = env['META_APP_ID']
  const secreto = env['META_APP_SECRET']
  if (app && secreto) {
    try {
      const u = new URL(`${GRAPH}/debug_token`)
      u.searchParams.set('input_token', token)
      u.searchParams.set('access_token', `${app}|${secreto}`)
      const res = await buscar(u.toString(), signal ? { signal } : {})
      const cuerpo = (await res.json().catch(() => ({}))) as {
        data?: { is_valid?: boolean; scopes?: string[]; error?: { message?: string } }
        error?: { message?: string }
      }
      const d = cuerpo.data
      if (!d) {
        partes.push(`debug_token no contestó (${cuerpo.error?.message ?? res.status})`)
      } else {
        partes.push(
          d.is_valid
            ? 'el token es válido'
            : `el token NO es válido${d.error?.message ? ` (${d.error.message})` : ''}`,
        )
        if (d.scopes) partes.push(`permisos concedidos: ${d.scopes.join(', ') || 'ninguno'}`)
      }
    } catch {
      partes.push('debug_token no respondió')
    }
  }
  try {
    await pedir(buscar, `${GRAPH}/me?fields=id`, token, signal)
    partes.push('/me responde: falta un permiso o la página, no es la app')
  } catch (err) {
    partes.push(
      `/me también falla (${err instanceof Error ? err.message : String(err)}): el bloqueo es de la app o de la cuenta de Facebook`,
    )
  }
  return partes.join('; ')
}

interface Fuente {
  provider: string
  plataforma: CanalDescubierto['platform']
  token: (ctx: StepContext, env: Record<string, string | undefined>) => Promise<string | null>
  listar: (token: string, buscar: Buscar, signal?: AbortSignal) => Promise<CanalDescubierto[]>
  /** Qué hay detrás de un fallo, para que el aviso diga dónde arreglarlo. */
  diagnosticar?: (
    token: string,
    env: Record<string, string | undefined>,
    buscar: Buscar,
    signal?: AbortSignal,
  ) => Promise<string>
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
    diagnosticar: diagnosticoDeMeta,
  },
  {
    provider: 'meta',
    plataforma: 'facebook',
    token: async (ctx) =>
      (await leerCredencial(ctx.db, ctx.scope.projectId, 'meta'))?.accessToken ?? null,
    listar: canalesDeFacebook,
    diagnosticar: diagnosticoDeMeta,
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
      let token: string | null = null
      try {
        token = await fuente.token(ctx, env)
        if (!token) continue
        cuentas++
        canales = await fuente.listar(token, buscar, ctx.signal)
      } catch (err) {
        const motivo = err instanceof Error ? err.message : String(err)
        const porque =
          token && fuente.diagnosticar
            ? await fuente.diagnosticar(token, env, buscar, ctx.signal).catch(() => '')
            : ''
        fallos.push(`${fuente.plataforma}: ${motivo}${porque ? ` — ${porque}` : ''}`)
        continue
      }
      if (canales.length === 0) {
        fallos.push(
          fuente.plataforma === 'instagram'
            ? 'instagram: la cuenta de Meta no tiene ninguna cuenta profesional de Instagram vinculada a una página'
            : fuente.plataforma === 'facebook'
              ? 'facebook: la cuenta de Meta no administra ninguna página'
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
