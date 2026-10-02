import 'server-only'
import { randomUUID } from 'node:crypto'
import {
  consultarGino,
  detectaSecreto,
  enmascararSecretos,
  entender,
  esAccion,
  suficiente,
} from '@contentos/agents'
import { acquireLock, releaseLock } from '@contentos/engine'
import type { Db } from '@contentos/db'
import { db, modelRouter } from './engine'
import { listProjects, systemStatus, turnosGinoGlobales } from './queries'
import type { RespuestaGino } from './gino-orden'
import { responderLectura } from './gino'

/** Compartido por web y Telegram. Solo lectura; nunca llama acciones con una sesión inventada. */
export async function consultaInformativa(
  userId: string,
  texto: string,
  opts: { database?: Db; proyectoActual?: string } = {},
): Promise<RespuestaGino> {
  const base = opts.database ?? (await db())
  const usuario = await base.withSystem((sql) =>
    sql.maybeOne('select id from users where id=$1', [userId]),
  )
  if (!usuario) throw new Error('Usuario de consulta no autorizado')
  const key = `gino:consulta:${userId}`
  const holder = randomUUID()
  if (!(await acquireLock(base, key, holder, 45)))
    return {
      modo: 'consulta',
      titular: 'Estoy respondiendo tu consulta anterior.',
      lineas: ['Espera a que termine y vuelve a preguntarme.'],
      enlace: null,
    }
  try {
    const frecuencia = await base.withSystem((sql) =>
      sql.one<{ n: string }>(
        `select count(*)::text as n from gino_turnos where user_id=$1 and respuesta->>'modo'='consulta' and at>now()-interval '5 minutes'`,
        [userId],
      ),
    )
    if (Number(frecuencia.n) >= 10)
      return {
        modo: 'consulta',
        titular: 'Hagamos una pausa breve para cuidar la cuota.',
        lineas: [
          'Ya hay diez consultas recientes. Las órdenes y aprobaciones siguen disponibles; vuelve a preguntar en unos minutos.',
        ],
        enlace: null,
      }
    const [proyectos, status, previos] = await Promise.all([
      listProjects(),
      systemStatus(),
      turnosGinoGlobales(userId, 6),
    ])
    const guardar = async (result: RespuestaGino) => {
      await base.withSystem((sql) =>
        sql.query(
          `insert into gino_turnos(user_id,pregunta,respuesta,estado) values($1,$2,$3,'respondido')`,
          [userId, enmascararSecretos(texto).slice(0, 2000), JSON.stringify(result)],
        ),
      )
      return result
    }
    if (texto.trim() === '/estado')
      return guardar({
        modo: 'consulta',
        ...status.diagnostico,
        enlace: { href: '/', texto: 'Ver GINO' },
      })
    if (texto.trim() === '/ayuda')
      return guardar({
        modo: 'consulta',
        titular: 'Soy GINO, también en Telegram.',
        lineas: [
          'Puedes preguntarme por el proyecto, escribir /estado, pedir explicaciones o pensar ideas conmigo. Recuerdo los últimos turnos de tu usuario.',
          'Aquí consulto y converso; las órdenes se ejecutan en la web. Los botones de aprobar/rechazar y las respuestas a comentarios conservan su funcionamiento.',
        ],
        enlace: { href: '/', texto: 'Abrir GINO' },
      })
    const intencion = entender(texto)
    if (!detectaSecreto(texto) && suficiente(intencion) && !esAccion(intencion.habilidad)) {
      if (intencion.habilidad === 'estado' || texto.trim() === '/estado')
        return guardar({
          modo: 'consulta',
          ...status.diagnostico,
          enlace: { href: '/', texto: 'Ver GINO' },
        })
      const proyecto =
        proyectos.find(
          (p) =>
            p.slug === opts.proyectoActual ||
            texto.toLocaleLowerCase('es').includes(p.slug) ||
            texto.toLocaleLowerCase('es').includes(p.name.toLocaleLowerCase('es')),
        ) ?? (proyectos.length === 1 ? proyectos[0] : null)
      if (proyecto) {
        const r = await responderLectura(proyecto, intencion)
        return guardar({ modo: 'consulta', titular: r.titular, lineas: r.lineas, enlace: r.enlace })
      }
      if (proyectos.length > 1)
        return guardar({
          modo: 'consulta',
          titular: '¿De qué proyecto hablamos?',
          lineas: proyectos.map((p) => p.name),
          enlace: null,
        })
    }
    let modelo = null
    try {
      modelo = await modelRouter()
    } catch {
      /* Respaldo sin inventar. */
    }
    const respuesta = await consultarGino(
      texto,
      {
        estado: [status.diagnostico.titular, ...status.diagnostico.lineas],
        proyectos: proyectos.map((p) => ({
          slug: p.slug,
          name: p.name,
          status: p.status,
          runsOpen: p.runsOpen,
          pendingApprovals: p.pendingApprovals,
        })),
        turnos: previos
          .slice()
          .reverse()
          .map((t) => ({
            pregunta: t.pregunta,
            respuesta: [
              t.respuesta['titular'],
              ...(Array.isArray(t.respuesta['lineas']) ? t.respuesta['lineas'] : []),
            ]
              .filter((s) => typeof s === 'string')
              .join('\n'),
          })),
      },
      modelo,
    )
    const result: RespuestaGino = { ...respuesta, enlace: null }
    return guardar(result)
  } finally {
    await releaseLock(base, key, holder)
  }
}
