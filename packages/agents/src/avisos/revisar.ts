import {
  fechaLocalDeHoy,
  ZONA_HORARIA_POR_DEFECTO,
  zonaHorariaValida,
  type JsonObject,
} from '@contentos/core'
import type { StepContext, StepHandler } from '@contentos/engine'

/**
 * Avisos: lo que se ha roto o está a punto de caducar, al móvil de quien lleva
 * el proyecto.
 *
 * El sistema trabaja solo y de noche. Si un permiso caduca o una ejecución
 * falla, hasta ahora la única forma de enterarse era entrar a mirar. Cada dos
 * horas se repasa una lista corta de cosas que YA han pasado —no predicciones— y
 * cada una sale UNA vez: la clave del aviso dice qué y en qué ventana, y
 * `alert_log` no deja repetirla. Un aviso que se repite en cada vuelta se
 * silencia; uno que llega una vez se lee.
 */

export type Gravedad = 'info' | 'warn' | 'error'

export interface Aviso {
  /** Qué se avisa y en qué ventana. Única por proyecto. */
  clave: string
  gravedad: Gravedad
  titulo: string
  cuerpo: string
  /** A dónde lleva el aviso al tocarlo. */
  enlace?: string
}

export type Enviar = (aviso: Aviso) => Promise<void>

/**
 * Los recordatorios diarios salen a partir de esta hora UTC: las nueve de la
 * mañana en Caracas. Los fallos no esperan a ninguna hora.
 */
export const HORA_DE_LOS_RECORDATORIOS_UTC = 13

const DIA = 24 * 3600 * 1000
const PRIORIDAD: Record<Gravedad, number> = { error: 4, warn: 3, info: 2 }
const ETIQUETA: Record<Gravedad, string> = {
  error: 'rotating_light',
  warn: 'warning',
  info: 'bell',
}
const RED: Record<string, string> = {
  youtube: 'YouTube',
  instagram: 'Instagram',
  tiktok: 'TikTok',
  facebook: 'Facebook',
}

/**
 * ntfy.sh: sin cuentas ni app propia. El tema hace de contraseña —quien lo
 * sabe, lee los avisos—, por eso es aleatorio y vive en el entorno, no en el
 * código. Se publica en JSON a la raíz del servidor, que es la forma en la que
 * el título y el cuerpo llegan en UTF-8 sin trucos de cabeceras.
 */
export function enviarPorNtfy(
  topic: string,
  opts: { servidor?: string; fetch?: typeof fetch; signal?: AbortSignal } = {},
): Enviar {
  const buscar = opts.fetch ?? fetch
  const servidor = (opts.servidor ?? 'https://ntfy.sh').replace(/\/$/, '')
  return async (aviso) => {
    const res = await buscar(`${servidor}/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        topic,
        title: aviso.titulo,
        message: aviso.cuerpo,
        priority: PRIORIDAD[aviso.gravedad],
        tags: [ETIQUETA[aviso.gravedad]],
        ...(aviso.enlace ? { click: aviso.enlace } : {}),
      }),
      ...(opts.signal ? { signal: opts.signal } : {}),
    })
    if (!res.ok) throw new Error(`ntfy respondió ${res.status}`)
  }
}

type Sql = Parameters<Parameters<StepContext['db']['run']>[0]>[0]

const dia = (d: Date | string): string => new Date(d).toISOString().slice(0, 10)
const recorta = (s: string, n = 300): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** Lo que hay que avisar ahora mismo, sin mirar si ya se avisó. */
export async function avisosPendientes(
  sql: Sql,
  ahora: Date,
  pagina: (ruta: string) => string,
  projectId?: string,
): Promise<Aviso[]> {
  const avisos: Aviso[] = []

  // 1 · Ejecuciones que fallaron en el último día: una por flujo y día, con el
  // último error. Diez fallos del mismo flujo son un problema, no diez.
  const fallidas = await sql.query<{
    workflow_key: string
    n: number
    ultima: Date
    error: string | null
  }>(
    // El motivo suele estar en el paso, no en la ejecución: sin mirarlo, el aviso
    // decía «Sin detalle» justo cuando más hacía falta.
    `select r.workflow_key, count(*)::int as n, max(r.finished_at) as ultima,
            (array_agg(coalesce(
               r.error->>'message',
               left(r.error::text, 400),
               (select s.error->>'message' from run_steps s
                 where s.run_id = r.id and s.status = 'failed'
                 order by s.finished_at desc nulls last limit 1))
             order by r.finished_at desc))[1] as error
       from runs r
      where r.status = 'failed' and r.finished_at > $1::timestamptz - interval '24 hours'
      group by r.workflow_key`,
    [ahora],
  )
  for (const f of fallidas) {
    avisos.push({
      clave: `ejecucion-fallida:${f.workflow_key}:${dia(f.ultima)}`,
      gravedad: 'error',
      titulo: `Ha fallado «${f.workflow_key}»${f.n > 1 ? ` (${f.n} veces)` : ''}`,
      cuerpo: recorta(f.error ?? 'Sin detalle del error.'),
      enlace: pagina('/agentes'),
    })
  }

  // 2 · Envíos que no salieron. Cada uno es una pieza concreta que no está
  // donde debería, así que se avisa por envío.
  const envios = await sql.query<{
    id: string
    platform: string
    title: string
    motivo: string | null
  }>(
    `select id, platform, title,
            coalesce(last_error->>'motivo', last_error->>'message', left(last_error::text, 300)) as motivo
       from publications
      where state = 'failed' and created_at > $1::timestamptz - interval '3 days'
      order by created_at desc
      limit 5`,
    [ahora],
  )
  for (const e of envios) {
    avisos.push({
      clave: `envio-fallido:${e.id}`,
      gravedad: 'error',
      titulo: `No se pudo publicar en ${RED[e.platform] ?? e.platform}`,
      cuerpo: recorta(`«${e.title}»: ${e.motivo ?? 'sin detalle'}`),
      enlace: pagina('/publicaciones'),
    })
  }

  // 3 · Permisos que caducan.
  const credenciales = await sql.query<{
    provider: string
    consented_at: Date | null
    rotated_at: Date | null
    expires_at: Date | null
  }>(
    `select provider, consented_at, rotated_at, expires_at from credentials where label = 'default'`,
  )
  for (const c of credenciales) {
    if (c.provider === 'google' && c.consented_at) {
      const desde = new Date(c.consented_at).getTime()
      // Un token renovado después del día siete demuestra que la app ya no
      // está en modo de prueba: ese permiso no caduca y no hay nada que avisar.
      const publicada = c.rotated_at !== null && new Date(c.rotated_at).getTime() > desde + 7 * DIA
      const edad = ahora.getTime() - desde
      if (!publicada && edad >= 6 * DIA && edad < 7 * DIA) {
        const horas = Math.max(1, Math.round((desde + 7 * DIA - ahora.getTime()) / 3_600_000))
        avisos.push({
          clave: `google-7-dias:${dia(c.consented_at)}`,
          gravedad: 'warn',
          titulo: `El permiso de Google caduca en ${horas} h`,
          cuerpo:
            'Mientras la app de Google esté en modo de prueba, el permiso dura siete días. ' +
            'Publícala en Google Cloud (Audiencia → Publicar app) y vuelve a conectar la ' +
            'cuenta en Conexiones: así deja de caducar.',
          enlace: pagina('/conexiones'),
        })
      }
    }
    if (c.provider === 'meta' && c.expires_at) {
      const expira = new Date(c.expires_at)
      const falta = expira.getTime() - ahora.getTime()
      if (falta <= 0) {
        avisos.push({
          clave: `meta-caducado:${dia(expira)}`,
          gravedad: 'error',
          titulo: 'El permiso de Meta ha caducado',
          cuerpo:
            'Instagram no puede publicar ni leer nada hasta que vuelvas a conectar Meta en Conexiones.',
          enlace: pagina('/conexiones'),
        })
      } else if (falta < 7 * DIA) {
        const dias = Math.ceil(falta / DIA)
        avisos.push({
          clave: `meta-caduca:${dia(expira)}`,
          gravedad: 'warn',
          titulo: `El permiso de Meta caduca en ${dias} ${dias === 1 ? 'día' : 'días'}`,
          cuerpo:
            'Meta da permisos de sesenta días y no se renuevan solos. Vuelve a conectar Meta ' +
            `en Conexiones antes del ${dia(expira)}.`,
          enlace: pagina('/conexiones'),
        })
      }
    }
  }

  // 4 · Cuentas cuyos canales no se pudieron leer. Es el primer sitio donde se
  // nota un permiso retirado: el mantenimiento pregunta cada seis horas.
  const [descubrir] = await sql.query<{ at: Date; data: { fallos?: string[] } | null }>(
    `select at, data from events
      where kind = 'channel.discovery_failed' and at > $1::timestamptz - interval '24 hours'
      order by at desc
      limit 1`,
    [ahora],
  )
  if (descubrir) {
    const fallos = (descubrir.data?.fallos ?? []).join('\n')
    const google = /renovar el acceso a Google|invalid_grant|expired or revoked/i.test(fallos)
    avisos.push({
      clave: `canales:${dia(descubrir.at)}`,
      gravedad: google ? 'error' : 'warn',
      titulo: google
        ? 'Google ha retirado el permiso: vuelve a conectar la cuenta'
        : 'No pude leer los canales de una cuenta',
      cuerpo: recorta(fallos || 'Sin detalle.', 700),
      enlace: pagina('/conexiones'),
    })
  }

  // 5 · Vídeos esperando al carril pesado, que corre en GitHub Actions.
  const [pesado] = await sql.query<{ n: number }>(
    `select count(*)::int as n from jobs
      where queue = 'heavy' and state = 'ready' and created_at < $1::timestamptz - interval '2 hours'`,
    [ahora],
  )
  if (pesado && pesado.n > 0) {
    avisos.push({
      clave: `carril-pesado:${dia(ahora)}`,
      gravedad: 'warn',
      titulo: `${pesado.n} ${pesado.n === 1 ? 'vídeo lleva' : 'vídeos llevan'} más de dos horas esperando`,
      cuerpo:
        'Los vídeos se renderizan en GitHub Actions, y sin el secreto DATABASE_URL del ' +
        'repositorio no arrancan. Los posts y los carruseles no dependen de esto.',
      enlace: pagina('/agentes'),
    })
  }

  // 6 · Lo que espera tu visto bueno. Una vez al día y por la mañana: es un
  // recordatorio, no una alarma.
  if (ahora.getUTCHours() >= HORA_DE_LOS_RECORDATORIOS_UTC) {
    const [pendientes] = await sql.query<{ n: number }>(
      `select count(*)::int as n from approvals
        where status = 'pending' and (expires_at is null or expires_at > $1::timestamptz)`,
      [ahora],
    )
    if (pendientes && pendientes.n > 0) {
      avisos.push({
        clave: `aprobaciones:${dia(ahora)}`,
        gravedad: 'info',
        titulo: `${pendientes.n} ${pendientes.n === 1 ? 'pieza espera' : 'piezas esperan'} tu visto bueno`,
        cuerpo: 'Están listas y paradas hasta que las apruebes o las descartes.',
        enlace: pagina('/publicaciones'),
      })
    }
  }

  // 7 · El piloto sigue apagado. Un proyecto recién creado tarda su primer
  // ciclo de mantenimiento en programarse: por eso solo cuenta si ya lleva un
  // día vivo. Una vez al día, no cada dos horas, porque no cambia entre vueltas.
  let pilotoEncendido = false
  if (projectId) {
    const [proyecto] = await sql.query<{ status: string; created_at: Date }>(
      `select status, created_at from projects where id = $1`,
      [projectId],
    )
    const [plan] = await sql.query<{ enabled: boolean }>(
      `select enabled from schedules where key = 'plan' limit 1`,
    )
    pilotoEncendido = plan?.enabled === true
    if (
      proyecto &&
      proyecto.status === 'active' &&
      !pilotoEncendido &&
      ahora.getTime() - new Date(proyecto.created_at).getTime() > DIA
    ) {
      avisos.push({
        clave: `piloto-apagado:${dia(ahora)}`,
        gravedad: 'warn',
        titulo: 'El piloto automático está apagado',
        cuerpo: 'Investiga pero no produce nada nuevo. Enciéndelo desde el proyecto.',
        enlace: pagina(''),
      })
    }

    // 8 · Piloto encendido pero sin nada nuevo en tres días: ideas, guiones o
    // envíos. Es la misma marca de agua que el panel, para que el móvil y la
    // web cuenten la misma historia.
    if (pilotoEncendido) {
      // El encendido del piloto (la programación 'plan') cuenta como punto de
      // partida: sin él, un proyecto recién creado que aún no había producido
      // nada medía desde 1970 y avisaba de «20724 días sin contenido nuevo».
      const [ultimo] = await sql.query<{ ultimo: Date | null }>(
        `select greatest(
                  coalesce((select max(created_at) from content_ideas), 'epoch'),
                  coalesce((select max(created_at) from scripts), 'epoch'),
                  coalesce((select max(created_at) from publications), 'epoch'),
                  coalesce((select created_at from schedules where key = 'plan'), 'epoch')
                ) as ultimo`,
      )
      const marca = ultimo?.ultimo ? new Date(ultimo.ultimo).getTime() : 0
      const sinProducir = ahora.getTime() - marca
      if (sinProducir > 3 * DIA) {
        const dias = Math.floor(sinProducir / DIA)
        avisos.push({
          clave: `sin-producir:${dia(ahora)}`,
          gravedad: 'warn',
          titulo: `${dias} ${dias === 1 ? 'día' : 'días'} sin contenido nuevo`,
          cuerpo: 'El piloto está encendido pero no ha producido ideas ni guiones en ese tiempo.',
          enlace: pagina(''),
        })
      }
    }
  }

  // 9 · La base se acerca al techo del plan gratuito (500 MB). Con ella llena
  // deja de escribirse todo, así que se avisa con margen para reaccionar.
  const [base] = await sql.query<{ bytes: string }>(
    `select pg_database_size(current_database())::text as bytes`,
  )
  const megas = Math.round(Number(base?.bytes ?? 0) / (1024 * 1024))
  if (megas >= 400) {
    avisos.push({
      clave: `base-llena:${dia(ahora)}`,
      gravedad: 'warn',
      titulo: 'La base de datos se está llenando',
      cuerpo: `Va por ${megas} MB de 500. La limpieza automática ya retira lo antiguo; si sigue subiendo, hay que activar R2.`,
      enlace: pagina('/conexiones'),
    })
  }

  // 10 · Un vídeo salió con la voz de respaldo. Casi siempre son los créditos de
  // ElevenLabs agotados; una vez al día basta.
  const [respaldo] = await sql.query<{ data: { fallos?: string[] } | null }>(
    `select data from events
      where kind = 'video.voz_respaldo' and at > $1::timestamptz - interval '24 hours'
      order by at desc
      limit 1`,
    [ahora],
  )
  if (respaldo) {
    avisos.push({
      clave: `voz-respaldo:${dia(ahora)}`,
      gravedad: 'warn',
      titulo: 'Un vídeo salió con la voz de respaldo',
      cuerpo: recorta((respaldo.data?.fallos ?? []).join('\n') || 'La voz principal no respondió.'),
      enlace: pagina('/conexiones'),
    })
  }

  return avisos
}

/**
 * La campaña que GINO encendió con un número de días («publica durante diez
 * días») tiene fecha de fin, y nadie la apaga a mano: si la fecha local del
 * proyecto ya la pasó, la programación `plan` se desactiva sola y se avisa una
 * vez, con la pregunta que hay que contestar («¿la renuevo?»).
 *
 * Apagar la programación es idempotente —`and enabled` no vuelve a tocarla
 * la segunda vez— y el evento solo se emite cuando de verdad la apagó esta
 * vuelta; el aviso al móvil, en cambio, pasa siempre por `alert_log` con la
 * misma clave, así que es ESE mecanismo —no este código— el que garantiza que
 * solo se manda una vez.
 */
async function revisarFinCampana(ctx: StepContext, ahora: Date): Promise<Aviso | null> {
  const fila = await ctx.db.run((sql) =>
    sql.maybeOne<{ config: JsonObject }>(`select config from project_config limit 1`),
  )
  const piloto = (fila?.config?.['piloto'] ?? {}) as JsonObject
  const finCampana = piloto['finCampana']
  if (typeof finCampana !== 'string' || finCampana.length === 0) return null

  const identity = (fila?.config?.['identity'] ?? {}) as JsonObject
  const zonaBruta = identity['zonaHoraria']
  const zona =
    typeof zonaBruta === 'string' && zonaHorariaValida(zonaBruta)
      ? zonaBruta
      : ZONA_HORARIA_POR_DEFECTO
  const hoy = fechaLocalDeHoy(zona, ahora)
  if (hoy <= finCampana) return null

  const proyecto = await ctx.db.run((sql) =>
    sql.maybeOne<{ name: string }>(`select name from projects where id = $1`, [
      ctx.scope.projectId,
    ]),
  )
  const desactivada = await ctx.db.run((sql) =>
    sql.maybeOne<{ key: string }>(
      `update schedules set enabled = false where key = 'plan' and enabled returning key`,
    ),
  )
  if (desactivada) {
    await ctx.emit({
      kind: 'project.campana_terminada',
      severity: 'info',
      summary: `La campaña terminó el ${finCampana}: el piloto deja de programar contenido nuevo`,
      data: { finCampana },
    })
  }

  return {
    clave: `campana-terminada:${finCampana}`,
    gravedad: 'info',
    titulo: `Campaña terminada en ${proyecto?.name ?? 'el proyecto'}: ¿la renuevo?`,
    cuerpo: `El horizonte que pediste terminó el ${finCampana}. Dime cuántos días más y sigo.`,
  }
}

export interface AvisosDeps {
  env?: Record<string, string | undefined>
  fetch?: typeof fetch
  /** A dónde van los avisos. Sin esto, a ntfy con el tema del entorno. */
  enviar?: Enviar | null
  ahora?: () => Date
}

export function createRevisarAvisos(deps: AvisosDeps = {}): StepHandler {
  return async (ctx) => {
    const env = deps.env ?? process.env
    const ahora = deps.ahora?.() ?? new Date()
    const topic = env['AVISOS_NTFY_TOPIC']?.trim()
    const enviar =
      deps.enviar !== undefined
        ? deps.enviar
        : topic
          ? enviarPorNtfy(topic, {
              ...(deps.fetch ? { fetch: deps.fetch } : {}),
              signal: ctx.signal,
            })
          : null
    const canal = enviar ? 'ntfy' : 'registro'
    const base = (env['CONTENTOS_URL'] ?? '').replace(/\/$/, '')

    const avisos = await ctx.db.run(async (sql) => {
      const [p] = await sql.query<{ slug: string }>(`select slug from projects where id = $1`, [
        ctx.scope.projectId,
      ])
      const raiz = `${base}/projects/${p?.slug ?? ''}`
      return avisosPendientes(sql, ahora, (ruta) => `${raiz}${ruta}`, ctx.scope.projectId)
    })
    const finCampana = await revisarFinCampana(ctx, ahora)
    if (finCampana) avisos.push(finCampana)

    const nuevos: string[] = []
    const enviados: string[] = []
    const fallidos: string[] = []
    for (const aviso of avisos) {
      // Entra si es nuevo, o si no se pudo mandar y todavía es de hoy: un
      // corte de ntfy no se come un aviso, pero tampoco se manda uno viejo.
      const [fila] = await ctx.db.run((sql) =>
        sql.query<{ id: string; nuevo: boolean }>(
          `insert into alert_log (project_id, clave, gravedad, titulo, cuerpo, canal)
           values ($1, $2, $3, $4, $5, $6)
           on conflict (project_id, clave) do update
              set canal = excluded.canal
            where not alert_log.enviado
              and alert_log.created_at > $7::timestamptz - interval '1 day'
           returning id, (xmax = 0) as nuevo`,
          [
            ctx.scope.projectId,
            aviso.clave,
            aviso.gravedad,
            aviso.titulo,
            aviso.cuerpo,
            canal,
            ahora,
          ],
        ),
      )
      if (!fila) continue

      if (fila.nuevo) {
        nuevos.push(aviso.clave)
        // También queda en la actividad, para quien mire la web y no el móvil.
        await ctx.emit({
          kind: 'alert.raised',
          severity: aviso.gravedad,
          summary: aviso.titulo,
          data: { clave: aviso.clave, cuerpo: aviso.cuerpo, canal },
        })
      }
      if (!enviar) continue

      try {
        await enviar(aviso)
        enviados.push(aviso.clave)
        await ctx.db.run((sql) =>
          sql.query(`update alert_log set enviado = true, error = null where id = $1`, [fila.id]),
        )
      } catch (err) {
        const motivo = err instanceof Error ? err.message : String(err)
        fallidos.push(`${aviso.clave}: ${motivo}`)
        await ctx.db.run((sql) =>
          sql.query(`update alert_log set error = $2 where id = $1`, [fila.id, recorta(motivo)]),
        )
      }
    }

    const salida: JsonObject = {
      revisados: avisos.length,
      nuevos,
      enviados,
      fallidos,
      canal,
      motivo: enviar
        ? null
        : 'no hay tema de ntfy (AVISOS_NTFY_TOPIC): los avisos se quedan en la actividad',
    }
    return salida
  }
}
