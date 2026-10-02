import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectId } from '@contentos/core'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import type { ClienteTelegram, Teclado } from './telegram'
import {
  atenderTelegram,
  crearCodigoVinculacion,
  type ActualizacionTelegram,
  type DepsWebhook,
} from './telegram-webhook'

/**
 * El webhook contra una base de verdad (PGlite con todas las migraciones).
 * Lo que se prueba es la seguridad: el bot es público, cualquiera puede
 * escribirle, y solo el chat vinculado con un código válido puede decidir.
 */

let h: TestHarness
let P: ProjectId
let USUARIO: string

/** Telegram de mentira: apunta todo lo que se le pide. */
class TelegramFalso implements ClienteTelegram {
  mensajes: { chatId: number; texto: string }[] = []
  respuestas: { id: string; texto: string }[] = []
  teclados: { messageId: number; teclado: Teclado | null }[] = []
  async enviarMensaje(chatId: number, texto: string) {
    this.mensajes.push({ chatId, texto })
    return { messageId: 100 + this.mensajes.length }
  }
  async enviarVideo(chatId: number, _v: unknown, pie: string) {
    return this.enviarMensaje(chatId, pie)
  }
  async responderBoton(id: string, texto: string) {
    this.respuestas.push({ id, texto })
  }
  async cambiarTeclado(_c: number, messageId: number, teclado: Teclado | null) {
    this.teclados.push({ messageId, teclado })
  }
  async configurarWebhook() {}
  async quienSoy() {
    return { usuario: 'contentos_prueba_bot', nombre: 'Prueba' }
  }
}

let tg: TelegramFalso
let decisiones: { approvalId: string; decision: string; quien: string }[]
let empujones: number

function deps(): DepsWebhook {
  return {
    database: h.db,
    cliente: tg,
    decidir: async (o) => {
      decisiones.push({ approvalId: o.approvalId, decision: o.decision, quien: o.quien })
      await h.db.withSystem((sql) =>
        sql.query(`update approvals set status = $2 where id = $1`, [o.approvalId, o.decision]),
      )
      return { decidida: true, estado: o.decision }
    },
    alAprobar: () => {
      empujones++
    },
    urlWeb: 'https://contentos.test',
  }
}

const CHAT = 5550001
const EXTRANO = 5550999

const mensaje = (chatId: number, text: string, type = 'private'): ActualizacionTelegram => ({
  update_id: 1,
  message: {
    message_id: 1,
    chat: { id: chatId, type },
    from: { id: chatId, username: 'alberto' },
    text,
  },
})

const boton = (chatId: number, data: string, deQuien = chatId): ActualizacionTelegram => ({
  update_id: 2,
  callback_query: {
    id: `cb-${data}`,
    from: { id: deQuien, username: 'alberto' },
    data,
    message: { message_id: 77, chat: { id: chatId, type: 'private' } },
  },
})

async function vincular(chatId = CHAT): Promise<void> {
  const codigo = await crearCodigoVinculacion(h.db, USUARIO)
  expect(await atenderTelegram(mensaje(chatId, `/start ${codigo}`), deps())).toBe('vinculado')
}

async function aprobacionPendiente(): Promise<string> {
  const fila = await h.db.withProject(P, (sql) =>
    sql.one<{ id: string }>(
      `insert into approvals (project_id, action, capability, payload, status)
       values ($1, 'publish.send', 'PUBLISH', '{}', 'pending') returning id`,
      [P],
    ),
  )
  return fila.id
}

const OTRO_CHAT = 5550002
/** El id del mensaje con el que el bot avisó de la respuesta. */
const AVISO = 900

/** Contestar (con «Responder» de Telegram) a un mensaje del bot. */
const contestaA = (chatId: number, citado: number, text: string): ActualizacionTelegram => ({
  update_id: 3,
  message: {
    message_id: 2,
    chat: { id: chatId, type: 'private' },
    from: { id: chatId, username: 'alberto' },
    text,
    reply_to_message: { message_id: citado },
  },
})

/** Una respuesta a un comentario, esperando permiso y ya avisada al chat vinculado. */
async function respuestaAvisada(): Promise<{ runId: string; avisoId: string }> {
  return await h.db.withProject(P, async (sql) => {
    const run = await sql.one<{ id: string }>(
      `insert into runs (project_id, workflow_key, workflow_version, spec, trigger, status)
       values ($1, 'comments.reply', 1, '{}', '{}', 'awaiting_approval') returning id`,
      [P],
    )
    await sql.query(
      `insert into comments (project_id, platform, external_id, reply_to, body, status,
                             suggested_reply, run_id)
       values ($1, 'youtube', 'c1', 'c1', '¿Tienen talla 4?', 'propuesto', 'Sí.', $2)`,
      [P, run.id],
    )
    const ap = await sql.one<{ id: string }>(
      `insert into approvals (project_id, action, capability, payload, status, run_id, notify_ref)
       values ($1, 'comments.reply', 'PUBLISH', '{}', 'pending', $2, $3) returning id`,
      [P, run.id, JSON.stringify([{ chat_id: CHAT, message_id: AVISO }])],
    )
    return { runId: run.id, avisoId: ap.id }
  })
}

const textoDeRespuesta = async (runId: string) =>
  (
    await h.db.withProject(P, (sql) =>
      sql.one<{ reply_text: string | null }>(`select reply_text from comments where run_id = $1`, [
        runId,
      ]),
    )
  ).reply_text

beforeAll(async () => {
  h = await createTestDb()
  P = await h.createProject('ropa', 'Ropa infantil')
  const u = await h.db.withSystem((sql) =>
    sql.one<{ id: string }>(
      `insert into users (email, password_hash) values ('alberto@prueba.es', 'x') returning id`,
    ),
  )
  USUARIO = u.id
}, 60_000)

afterAll(async () => await h?.close())

beforeEach(async () => {
  tg = new TelegramFalso()
  decisiones = []
  empujones = 0
  await h.db.withSystem(async (sql) => {
    await sql.query('delete from telegram_chats')
    await sql.query('delete from telegram_codigos')
    await sql.query('delete from approvals')
    await sql.query('delete from comments')
    await sql.query('delete from runs')
    await sql.query("delete from system_locks where key like 'telegram:consulta:%'")
  })
})

describe('vincular el chat', () => {
  it('conversa solo con el usuario vinculado y no repite actualizaciones', async () => {
    await vincular()
    const consultar = vi.fn(async () => ({
      titular: 'Una explicación',
      lineas: ['Información, no acciones.'],
    }))
    const d = { ...deps(), consultar }
    await h.db.withSystem((sql) =>
      sql.query(
        "insert into system_locks(key,holder,expires_at) values('telegram:consulta:caducada','fixture',now()-interval '1 day')",
      ),
    )
    expect(await atenderTelegram(mensaje(EXTRANO, 'explícame una idea'), d)).toBe('ignorado')
    expect(consultar).not.toHaveBeenCalled()
    const suplantado = mensaje(CHAT, 'hola')
    suplantado.message!.from!.id = EXTRANO
    expect(await atenderTelegram(suplantado, d)).toBe('ignorado')
    expect(await atenderTelegram(mensaje(CHAT, 'explícame una idea'), d)).toBe('consulta')
    expect(await atenderTelegram(mensaje(CHAT, 'explícame una idea'), d)).toBe('ignorado')
    expect(consultar).toHaveBeenCalledOnce()
    expect(consultar).toHaveBeenCalledWith(USUARIO, 'explícame una idea')
    expect(decisiones).toHaveLength(0)
    expect(
      await h.db.withSystem((sql) =>
        sql.maybeOne("select key from system_locks where key='telegram:consulta:caducada'"),
      ),
    ).toBeNull()
  })
  it('contestar a GINO conversa, pero contestar a un aviso conserva la edición sin aprobar', async () => {
    await vincular()
    const consultar = vi.fn(async () => ({
      titular: 'Sigo la conversación',
      lineas: ['Sin ejecutar.'],
    }))
    const d = { ...deps(), consultar }
    expect(await atenderTelegram(contestaA(CHAT, 77777, '¿y por qué?'), d)).toBe('consulta')
    await respuestaAvisada()
    const editar = contestaA(CHAT, AVISO, 'Sí, disponible.')
    editar.update_id = 4
    expect(await atenderTelegram(editar, d)).toBe('respuesta-cambiada')
    expect(consultar).toHaveBeenCalledOnce()
    expect(decisiones).toHaveLength(0)
  })
  it('la consulta diferida contesta rápido al webhook y limita HTML sin inyectar etiquetas', async () => {
    await vincular()
    let trabajo: (() => Promise<void>) | undefined
    const consultar = vi.fn(async () => ({
      titular: '<script>texto</script>',
      lineas: ['<'.repeat(6000)],
    }))
    const d = {
      ...deps(),
      consultar,
      diferirConsulta: (f: () => Promise<void>) => {
        trabajo = f
      },
    }
    expect(await atenderTelegram(mensaje(CHAT, 'explícame algo'), d)).toBe('consulta')
    expect(consultar).not.toHaveBeenCalled()
    await trabajo!()
    expect(tg.mensajes.at(-1)!.texto).not.toContain('<script>')
    expect(tg.mensajes.at(-1)!.texto.length).toBeLessThan(4096)
  })
  it('con un código válido, el chat queda vinculado a su usuario', async () => {
    await vincular()
    const fila = await h.db.withSystem((sql) =>
      sql.one<{ user_id: string; username: string }>(
        `select user_id, username from telegram_chats where chat_id = $1`,
        [CHAT],
      ),
    )
    expect(fila).toEqual({ user_id: USUARIO, username: 'alberto' })
    expect(tg.mensajes.at(-1)!.texto).toContain('Listo')
  })

  it('el código solo sirve una vez', async () => {
    const codigo = await crearCodigoVinculacion(h.db, USUARIO)
    expect(await atenderTelegram(mensaje(CHAT, `/start ${codigo}`), deps())).toBe('vinculado')
    // Otro chat con el mismo enlace (alguien que lo vio): no entra.
    expect(await atenderTelegram(mensaje(EXTRANO, `/start ${codigo}`), deps())).toBe(
      'codigo-invalido',
    )
    const chats = await h.db.withSystem((sql) => sql.query(`select chat_id from telegram_chats`))
    expect(chats).toHaveLength(1)
  })

  it('un código caducado no vincula', async () => {
    const codigo = await crearCodigoVinculacion(h.db, USUARIO)
    await h.db.withSystem((sql) =>
      sql.query(`update telegram_codigos set expires_at = now() - interval '1 minute'`),
    )
    expect(await atenderTelegram(mensaje(CHAT, `/start ${codigo}`), deps())).toBe('codigo-invalido')
  })

  it('el código se guarda como huella, no tal cual', async () => {
    const codigo = await crearCodigoVinculacion(h.db, USUARIO)
    const filas = await h.db.withSystem((sql) =>
      sql.query<{ huella: string }>(`select huella from telegram_codigos`),
    )
    expect(filas[0]!.huella).not.toContain(codigo)
    expect(filas[0]!.huella).toMatch(/^[0-9a-f]{64}$/)
  })

  it('en un grupo no se vincula nada: cualquiera del grupo podría pulsar', async () => {
    const codigo = await crearCodigoVinculacion(h.db, USUARIO)
    expect(await atenderTelegram(mensaje(-100123, `/start ${codigo}`, 'group'), deps())).toBe(
      'ignorado',
    )
  })

  it('a un desconocido que escribe no se le contesta nada', async () => {
    expect(await atenderTelegram(mensaje(EXTRANO, 'hola'), deps())).toBe('ignorado')
    expect(tg.mensajes).toHaveLength(0)
  })
})

describe('decidir con los botones', () => {
  it('aprobar desde el chat vinculado decide y empuja el envío', async () => {
    await vincular()
    const id = await aprobacionPendiente()

    expect(await atenderTelegram(boton(CHAT, `a:${id}`), deps())).toBe('aprobada')
    expect(decisiones).toEqual([
      { approvalId: id, decision: 'approved', quien: 'telegram:alberto' },
    ])
    expect(empujones).toBe(1)
    expect(tg.respuestas.at(-1)!.texto).toContain('Aprobado')
  })

  it('un chat que no está vinculado no decide nada', async () => {
    await vincular()
    const id = await aprobacionPendiente()

    expect(await atenderTelegram(boton(EXTRANO, `a:${id}`), deps())).toBe('no-autorizado')
    // Ni siquiera reenviando el botón del mensaje de otro.
    expect(await atenderTelegram(boton(CHAT, `a:${id}`, EXTRANO), deps())).toBe('no-autorizado')
    expect(decisiones).toHaveLength(0)
  })

  it('rechazar pide confirmación antes de deshacer nada', async () => {
    await vincular()
    const id = await aprobacionPendiente()

    expect(await atenderTelegram(boton(CHAT, `r:${id}`), deps())).toBe('confirmar-rechazo')
    expect(decisiones).toHaveLength(0)
    const confirmar = tg.teclados.at(-1)!.teclado!
    expect(confirmar[0]!.map((b) => ('datos' in b ? b.datos : ''))).toEqual([`s:${id}`, `v:${id}`])

    // «No, volver»: siguen los botones de siempre y no se decidió nada.
    expect(await atenderTelegram(boton(CHAT, `v:${id}`), deps())).toBe('volver')
    expect(decisiones).toHaveLength(0)

    // «Sí, rechazar»: ahora sí.
    expect(await atenderTelegram(boton(CHAT, `s:${id}`), deps())).toBe('rechazada')
    expect(decisiones).toEqual([
      { approvalId: id, decision: 'rejected', quien: 'telegram:alberto' },
    ])
    expect(empujones).toBe(0)
  })

  it('una aprobación ya decidida no se vuelve a decidir, y pierde los botones', async () => {
    await vincular()
    const id = await aprobacionPendiente()
    await atenderTelegram(boton(CHAT, `a:${id}`), deps())

    // El segundo toque (un doble clic, un reintento de Telegram).
    expect(await atenderTelegram(boton(CHAT, `a:${id}`), deps())).toBe('ya-decidida')
    expect(decisiones).toHaveLength(1)
    expect(tg.teclados.at(-1)!.teclado).toBeNull()
    expect(tg.respuestas.at(-1)!.texto).toContain('aprobada')
  })

  it('contestando al aviso de un comentario se cambia el texto, sin aprobar nada', async () => {
    await vincular()
    const { runId, avisoId } = await respuestaAvisada()

    const r = await atenderTelegram(contestaA(CHAT, AVISO, 'Sí, tallas de la 2 a la 8 🙂'), deps())
    expect(r).toBe('respuesta-cambiada')
    expect(await textoDeRespuesta(runId)).toBe('Sí, tallas de la 2 a la 8 🙂')
    expect(tg.mensajes.at(-1)!.texto).toContain('Pulsa <b>✅ Aprobar</b>')
    // Sigue pendiente: cambiar el texto no es decir que sí.
    expect(decisiones).toHaveLength(0)
    const estado = await h.db.withSystem((sql) =>
      sql.one<{ status: string }>(`select status from approvals where id = $1`, [avisoId]),
    )
    expect(estado.status).toBe('pending')
  })

  it('otro chat no puede cambiar la respuesta de un aviso que no es suyo', async () => {
    await vincular()
    await vincular(OTRO_CHAT)
    const { runId } = await respuestaAvisada()
    expect(await atenderTelegram(contestaA(OTRO_CHAT, AVISO, 'Hackeado'), deps())).toBe(
      'respuesta-no-cambiada',
    )
    expect(await textoDeRespuesta(runId)).toBeNull()
    // Y un desconocido, ni eso: no se le contesta.
    expect(await atenderTelegram(contestaA(EXTRANO, AVISO, 'Hackeado'), deps())).toBe('ignorado')
    expect(await textoDeRespuesta(runId)).toBeNull()
  })

  it('una respuesta ya decidida no se cambia', async () => {
    await vincular()
    const { runId, avisoId } = await respuestaAvisada()
    await h.db.withSystem((sql) =>
      sql.query(`update approvals set status = 'approved' where id = $1`, [avisoId]),
    )
    expect(await atenderTelegram(contestaA(CHAT, AVISO, 'Tarde'), deps())).toBe(
      'respuesta-no-cambiada',
    )
    expect(await textoDeRespuesta(runId)).toBeNull()
    expect(tg.mensajes.at(-1)!.texto).toContain('aprobada')
  })

  it('un botón inventado no llega a la base', async () => {
    await vincular()
    expect(await atenderTelegram(boton(CHAT, 'a:1 or 1=1'), deps())).toBe('boton-invalido')
    expect(
      await atenderTelegram(boton(CHAT, `a:01a0f050-0bf7-7201-886e-000000000000`), deps()),
    ).toBe('no-existe')
    expect(decisiones).toHaveLength(0)
  })
})
