import 'server-only'
import type { ProjectId } from '@contentos/core'
import { cifrar, descifrar, leerKek, secretoAleatorio, SinClaveMaestra } from '@contentos/core'
import { db } from './engine'

/**
 * OAuth, entero, sin credenciales todavía.
 *
 * Todo el circuito está construido: pedir permiso, volver, canjear el código,
 * guardar el token cifrado, refrescarlo cuando caduque y desconectar. Lo único
 * que falta es que Alberto cree la app en cada plataforma y pegue dos variables
 * en `.env.local`.
 *
 * Las credenciales de la APP van en el entorno y no en un formulario de la web
 * a propósito. Un formulario significa que el secreto viaja por la red y acaba
 * en una base de datos; el fichero de entorno está a un editor de distancia y
 * no se filtra por una captura de pantalla. Lo que sí se guarda en la base —
 * cifrado y atado al proyecto— es el token DEL USUARIO, que es lo que no se
 * puede pedir dos veces sin molestar.
 */

export interface ProveedorOAuth {
  clave: string
  nombre: string
  authorizeUrl: string
  tokenUrl: string
  scopes: string[]
  /** Variables de entorno con las credenciales de la app. */
  envId: string
  envSecret: string
  /** Qué hay que hacer para conseguirlas. */
  comoObtener: string[]
  /** Parámetros extra que exige este proveedor. */
  extraAuth?: Record<string, string>
  /**
   * Lo que se pide de más con «Conectar con permiso para publicar». Va aparte
   * porque un permiso que la app no tiene añadido hace que la plataforma
   * rechace el diálogo entero: el botón normal tiene que seguir funcionando.
   */
  publicar?: string[]
}

export const PROVEEDORES: Record<string, ProveedorOAuth> = {
  google: {
    clave: 'google',
    nombre: 'Google (YouTube y Drive)',
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    // Los dos servicios comparten proyecto de Google Cloud, así que se piden
    // juntos: dos consentimientos para la misma cuenta es fricción sin motivo.
    scopes: [
      'https://www.googleapis.com/auth/youtube.upload',
      'https://www.googleapis.com/auth/youtube.readonly',
      // Contestar comentarios (la bandeja). Es el único de YouTube que deja
      // escribir un comentario; quien conectó antes de que existiera tiene que
      // volver a conectar para que se le pida.
      'https://www.googleapis.com/auth/youtube.force-ssl',
      'https://www.googleapis.com/auth/drive.readonly',
      'openid',
      'email',
    ],
    envId: 'GOOGLE_CLIENT_ID',
    envSecret: 'GOOGLE_CLIENT_SECRET',
    comoObtener: [
      'Entra en console.cloud.google.com y crea un proyecto (gratis).',
      'Activa la YouTube Data API v3 y la Google Drive API.',
      'En «Credenciales», crea un ID de cliente OAuth de tipo «Aplicación web».',
      'Añade como URI de redirección: {redirect}',
      'Pega el ID y el secreto en .env.local como GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET.',
    ],
    // `offline` es lo que hace que Google devuelva un refresh_token; sin él, el
    // acceso caduca en una hora y el sistema deja de poder trabajar de noche.
    // `consent` fuerza que lo devuelva también en reconexiones.
    extraAuth: { access_type: 'offline', prompt: 'consent' },
  },
  meta: {
    clave: 'meta',
    nombre: 'Meta (Instagram y Facebook)',
    authorizeUrl: 'https://www.facebook.com/v21.0/dialog/oauth',
    tokenUrl: 'https://graph.facebook.com/v21.0/oauth/access_token',
    // instagram_basic + pages_show_list son los que abren Business Discovery
    // (analizar cuentas); business_management hace falta si la página cuelga
    // de un portfolio empresarial. El de publicar va en `publicar`, con su
    // propio botón: pedir un permiso que la app no tiene añadido hace que
    // Facebook rechace el diálogo entero con «Invalid Scopes».
    scopes: ['instagram_basic', 'pages_show_list', 'pages_read_engagement', 'business_management'],
    // `pages_manage_posts` es el de publicar EN LA PÁGINA (vídeo y foto de
    // Facebook); va aquí y no en `scopes` por el mismo motivo que
    // `instagram_content_publish`: pedirlo sin tenerlo añadido en la app tira
    // abajo el diálogo entero con «Invalid Scopes».
    // `instagram_manage_comments` y `pages_manage_engagement` son los de la
    // bandeja de comentarios (leer y contestar en Instagram, contestar en la
    // página). Van con los de publicar por lo mismo: la app tiene que tenerlos
    // añadidos o Meta rechaza el diálogo entero.
    publicar: [
      'instagram_content_publish',
      'pages_manage_posts',
      'instagram_manage_comments',
      'pages_manage_engagement',
    ],
    envId: 'META_APP_ID',
    envSecret: 'META_APP_SECRET',
    comoObtener: [
      'Convierte tu cuenta de Instagram a profesional (empresa o creador) y vincúlala a una página de Facebook.',
      'Crea una app de tipo Empresa en developers.facebook.com, con el caso de uso de Instagram (API con inicio de sesión de Facebook).',
      'En «Inicio de sesión con Facebook» → Configuración, añade como URI de redirección OAuth válida: {redirect}',
      'Mientras la app esté en modo desarrollo, tú (como administrador de la app) puedes conectar tu cuenta y analizar perfiles sin revisión de Meta.',
      'Copia el identificador y la clave secreta de la app (Configuración → Básica) en Vercel como META_APP_ID y META_APP_SECRET, y vuelve a desplegar.',
      'Publicar de verdad en nombre de otros sí exige pasar la revisión de Meta.',
    ],
  },
  tiktok: {
    clave: 'tiktok',
    nombre: 'TikTok',
    authorizeUrl: 'https://www.tiktok.com/v2/auth/authorize/',
    tokenUrl: 'https://open.tiktokapis.com/v2/oauth/token/',
    scopes: ['user.info.basic', 'video.publish'],
    envId: 'TIKTOK_CLIENT_KEY',
    envSecret: 'TIKTOK_CLIENT_SECRET',
    comoObtener: [
      'Regístrate en developers.tiktok.com y crea una app.',
      'Añade como URI de redirección: {redirect}',
      'Pide el scope video.publish.',
      'Pasa la auditoría de contenido de TikTok; hasta entonces todo sale en privado.',
      'Pega las claves en .env.local como TIKTOK_CLIENT_KEY y TIKTOK_CLIENT_SECRET.',
    ],
  },
}

export interface EstadoProveedor {
  proveedor: ProveedorOAuth
  configurado: boolean
  redirectUri: string
  /** Pasos con la URI de redirección ya sustituida. */
  pasos: string[]
}

export function urlBase(): string {
  return (process.env['CONTENTOS_URL'] ?? 'http://localhost:3100').replace(/\/$/, '')
}

export function redirectUri(clave: string): string {
  return `${urlBase()}/api/oauth/${clave}/callback`
}

export function estadoProveedor(clave: string): EstadoProveedor | null {
  const proveedor = PROVEEDORES[clave]
  if (!proveedor) return null
  const uri = redirectUri(clave)
  return {
    proveedor,
    configurado: Boolean(process.env[proveedor.envId] && process.env[proveedor.envSecret]),
    redirectUri: uri,
    pasos: proveedor.comoObtener.map((p) => p.replace('{redirect}', uri)),
  }
}

export function todosLosProveedores(): EstadoProveedor[] {
  return Object.keys(PROVEEDORES)
    .map((k) => estadoProveedor(k))
    .filter((e): e is EstadoProveedor => e !== null)
}

/**
 * La URL a la que hay que mandar al usuario para que autorice. Con
 * `conPublicar`, pide además los permisos de publicar del proveedor.
 */
export function urlDeConsentimiento(
  clave: string,
  state: string,
  conPublicar = false,
): string | null {
  const e = estadoProveedor(clave)
  if (!e || !e.configurado) return null
  const extra = conPublicar ? (e.proveedor.publicar ?? []) : []
  const u = new URL(e.proveedor.authorizeUrl)
  u.searchParams.set('client_id', process.env[e.proveedor.envId]!)
  u.searchParams.set('redirect_uri', e.redirectUri)
  u.searchParams.set('response_type', 'code')
  u.searchParams.set('scope', [...e.proveedor.scopes, ...extra].join(' '))
  u.searchParams.set('state', state)
  for (const [k, v] of Object.entries(e.proveedor.extraAuth ?? {})) u.searchParams.set(k, v)
  // Si alguna vez se dijo que no a ese permiso, Meta no lo vuelve a preguntar
  // salvo que se le pida expresamente.
  if (extra.length > 0 && clave === 'meta') u.searchParams.set('auth_type', 'rerequest')
  return u.toString()
}

export interface TokenCanjeado {
  accessToken: string
  refreshToken: string | null
  expiresInS: number | null
  scope: string | null
}

/** Cambia el código que devuelve la plataforma por un token utilizable. */
export async function canjearCodigo(clave: string, code: string): Promise<TokenCanjeado> {
  const e = estadoProveedor(clave)
  if (!e?.configurado) throw new Error(`${clave} no está configurado`)

  const res = await fetch(e.proveedor.tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env[e.proveedor.envId]!,
      client_secret: process.env[e.proveedor.envSecret]!,
      code,
      grant_type: 'authorization_code',
      redirect_uri: e.redirectUri,
    }),
  })
  const cuerpo = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) {
    const detalle =
      typeof cuerpo['error_description'] === 'string' ? cuerpo['error_description'] : ''
    throw new Error(`${e.proveedor.nombre} rechazó el canje (${res.status}). ${detalle}`.trim())
  }

  const token: TokenCanjeado = {
    accessToken: String(cuerpo['access_token'] ?? ''),
    refreshToken: typeof cuerpo['refresh_token'] === 'string' ? cuerpo['refresh_token'] : null,
    expiresInS: typeof cuerpo['expires_in'] === 'number' ? cuerpo['expires_in'] : null,
    scope: typeof cuerpo['scope'] === 'string' ? cuerpo['scope'] : null,
  }
  return clave === 'meta' && token.accessToken
    ? await permisosDeMeta(await alargarTokenMeta(token))
    : token
}

/**
 * Meta no dice en el canje qué permisos se dieron, y es lo que distingue una
 * cuenta que puede publicar de una que solo lee. Se pregunta y se guarda. Si
 * la pregunta falla, se queda como estaba.
 */
async function permisosDeMeta(token: TokenCanjeado): Promise<TokenCanjeado> {
  try {
    const res = await fetch('https://graph.facebook.com/v21.0/me/permissions', {
      headers: { Authorization: `Bearer ${token.accessToken}` },
    })
    const cuerpo = (await res.json().catch(() => ({}))) as {
      data?: { permission?: string; status?: string }[]
    }
    const dados = (cuerpo.data ?? [])
      .filter((p) => p.status === 'granted' && p.permission)
      .map((p) => p.permission!)
    return res.ok && dados.length > 0 ? { ...token, scope: dados.join(' ') } : token
  } catch {
    return token
  }
}

/**
 * Meta no da refresh token: el token del canje dura una o dos horas. Se cambia
 * en el acto por uno de larga duración (unos 60 días). Si el cambio falla, se
 * queda el corto: peor, pero la conexión no se pierde.
 */
async function alargarTokenMeta(corto: TokenCanjeado): Promise<TokenCanjeado> {
  try {
    const res = await fetch('https://graph.facebook.com/v21.0/oauth/access_token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'fb_exchange_token',
        client_id: process.env['META_APP_ID']!,
        client_secret: process.env['META_APP_SECRET']!,
        fb_exchange_token: corto.accessToken,
      }),
    })
    const cuerpo = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (!res.ok || typeof cuerpo['access_token'] !== 'string') return corto
    return {
      ...corto,
      accessToken: cuerpo['access_token'],
      expiresInS: typeof cuerpo['expires_in'] === 'number' ? cuerpo['expires_in'] : 60 * 24 * 3600,
    }
  } catch {
    return corto
  }
}

// ---------------------------------------------------------------------------
// Guardar y recuperar, siempre cifrado
// ---------------------------------------------------------------------------

export interface CredencialGuardada {
  accessToken: string
  refreshToken: string | null
  expiresAt: string | null
  scopes: string[]
}

export async function guardarCredencial(
  projectId: ProjectId,
  provider: string,
  token: TokenCanjeado,
  label = 'default',
): Promise<void> {
  const kek = leerKek()
  if (!kek) throw new SinClaveMaestra()

  const secreto = JSON.stringify({
    accessToken: token.accessToken,
    refreshToken: token.refreshToken,
  })
  const { ciphertext, nonce, keyVersion } = cifrar(secreto, { projectId, provider, label }, kek)
  const expira = token.expiresInS ? new Date(Date.now() + token.expiresInS * 1000) : null

  const database = await db()
  await database.withProject(projectId, (sql) =>
    sql.query(
      // `consented_at`: cuándo dio permiso una persona, que no es lo mismo que
      // cuándo se renovó el token. Es el reloj de los siete días de Google en
      // modo de prueba, y el de los avisos.
      `insert into credentials (project_id, provider, label, ciphertext, nonce, key_version, scopes, expires_at, consented_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8, now())
       on conflict (project_id, provider, label) do update
          set ciphertext = excluded.ciphertext,
              nonce = excluded.nonce,
              key_version = excluded.key_version,
              scopes = excluded.scopes,
              expires_at = excluded.expires_at,
              consented_at = now(),
              rotated_at = now()`,
      [
        projectId,
        provider,
        label,
        ciphertext,
        nonce,
        keyVersion,
        token.scope ? token.scope.split(/[\s,]+/).filter(Boolean) : [],
        expira,
      ],
    ),
  )
}

export async function leerCredencial(
  projectId: ProjectId,
  provider: string,
  label = 'default',
): Promise<CredencialGuardada | null> {
  const kek = leerKek()
  if (!kek) throw new SinClaveMaestra()

  const database = await db()
  const fila = await database.withProject(projectId, (sql) =>
    sql.maybeOne<{
      ciphertext: Buffer
      nonce: Buffer
      scopes: string[] | null
      expires_at: string | null
    }>(
      `select ciphertext, nonce, scopes, expires_at from credentials
        where provider = $1 and label = $2`,
      [provider, label],
    ),
  )
  if (!fila) return null

  const claro = descifrar(
    { ciphertext: Buffer.from(fila.ciphertext), nonce: Buffer.from(fila.nonce), keyVersion: 1 },
    { projectId, provider, label },
    kek,
  )
  const { accessToken, refreshToken } = JSON.parse(claro) as {
    accessToken: string
    refreshToken: string | null
  }
  return {
    accessToken,
    refreshToken,
    expiresAt: fila.expires_at,
    scopes: fila.scopes ?? [],
  }
}

/** Olvida una credencial. El token sigue vivo en la plataforma: hay que revocarlo allí. */
export async function borrarCredencial(
  projectId: ProjectId,
  provider: string,
  label = 'default',
): Promise<void> {
  const database = await db()
  await database.withProject(projectId, (sql) =>
    sql.query(`delete from credentials where provider = $1 and label = $2`, [provider, label]),
  )
}

export interface ConexionResumen {
  provider: string
  label: string
  scopes: string[]
  expiresAt: string | null
  rotatedAt: string | null
  createdAt: string
}

/** Qué hay conectado, sin descifrar nada. */
export async function conexionesDe(projectId: ProjectId): Promise<ConexionResumen[]> {
  const database = await db()
  const filas = await database.withProject(projectId, (sql) =>
    sql.query<{
      provider: string
      label: string
      scopes: string[] | null
      expires_at: string | null
      rotated_at: string | null
      created_at: string
    }>(
      `select provider, label, scopes, expires_at, rotated_at, created_at
         from credentials order by created_at`,
    ),
  )
  return filas.map((f) => ({
    provider: f.provider,
    label: f.label,
    scopes: f.scopes ?? [],
    expiresAt: f.expires_at,
    rotatedAt: f.rotated_at,
    createdAt: f.created_at,
  }))
}

export const COOKIE_ESTADO = 'contentos_oauth'

/** El estado de OAuth: aleatorio, atado al proyecto, y de un solo uso. */
export function nuevoEstado(projectId: string, slug: string): string {
  return `${secretoAleatorio(24)}.${projectId}.${slug}`
}

export function leerEstado(
  state: string,
): { nonce: string; projectId: string; slug: string } | null {
  const partes = state.split('.')
  if (partes.length !== 3) return null
  const [nonce, projectId, slug] = partes
  if (!nonce || !projectId || !slug) return null
  return { nonce, projectId, slug }
}
