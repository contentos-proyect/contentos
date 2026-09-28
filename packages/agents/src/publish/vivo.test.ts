import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ProjectId } from '@contentos/core'
import { createTestDb, type TestHarness } from '@contentos/db/testing'
import { guardarObjeto } from '@contentos/db'
import { scopedDb, type StepHandler } from '@contentos/engine'
import { NoConectado, type Publisher } from '@contentos/publish'
import { archivoDeObjetos, fabricaEnVivo, memoriaEnPublicaciones, resolverPublisher } from './vivo'

/**
 * Lo que se prueba aquí es el puente entre el motor y un destino real.
 *
 * Dos cosas, y las dos son de las que solo se notan cuando ya han pasado: que
 * un fallo al armar el adaptador vivo no deje el envío sin destino, y que la
 * sesión de subida sobreviva al proceso que la creó.
 */

type Ctx = Parameters<StepHandler>[0]

let h: TestHarness
let VACAS: ProjectId
let OTRO: ProjectId

function ctxDe(projectId: ProjectId): Ctx {
  // Solo se usan `db` y `scope`: lo demás no interviene en este puente.
  return { db: scopedDb(h.db, projectId), scope: { projectId } } as unknown as Ctx
}

const DECLARADO = new NoConectado('youtube', 'falta conectar la cuenta')

/** Una plataforma sin adaptador: la que sí tiene que caer en lo declarado. */
const SIN_ADAPTADOR = new NoConectado('tiktok', 'falta pasar la auditoría')

class Falso implements Publisher {
  constructor(readonly platform: string) {}
  async isAvailable() {
    return { ok: true as const }
  }
  async whoami() {
    return { externalAccountId: 'x', handle: '@x' }
  }
  async publish() {
    return { externalId: 'e1', url: null }
  }
  async findByIdempotency() {
    return undefined
  }
}

beforeAll(async () => {
  h = await createTestDb()
  VACAS = await h.createProject('vacas-v', 'Vacas')
  OTRO = await h.createProject('ropa-v', 'Ropa')
}, 60_000)

afterAll(async () => await h?.close())

beforeEach(async () => {
  for (const t of ['publications', 'channels']) {
    await h.db.withSystem((sql) => sql.query(`delete from ${t}`))
  }
})

// ---------------------------------------------------------------------------
// Quién atiende cada plataforma
// ---------------------------------------------------------------------------

describe('elegir destino', () => {
  it('el adaptador vivo gana al declarado', async () => {
    const vivo = new Falso('youtube')
    const elegido = await resolverPublisher([DECLARADO], async () => vivo, ctxDe(VACAS), 'youtube')
    expect(elegido).toBe(vivo)
  })

  it('sin fábrica, lo que no tiene adaptador queda en el declarado', async () => {
    const elegido = await resolverPublisher([SIN_ADAPTADOR], undefined, ctxDe(VACAS), 'tiktok')
    expect(elegido).toBe(SIN_ADAPTADOR)
  })

  /**
   * Y lo que sí tiene adaptador, no.
   *
   * El declarado de YouTube dice «falta conectar la cuenta», y sin pestillo eso
   * puede ser mentira: la cuenta puede estar recién conectada. Mandar a conectar
   * lo que ya está conectado cuesta más que no decir nada, así que se contesta
   * lo único que seguro falta.
   */
  it('sin fábrica, YouTube dice que falta el pestillo y no que falte la cuenta', async () => {
    const elegido = await resolverPublisher([DECLARADO], undefined, ctxDe(VACAS), 'youtube')
    expect(elegido).not.toBe(DECLARADO)
    const disponible = await elegido!.isAvailable()
    expect(disponible.ok).toBe(false)
    expect(disponible.reason).toMatch(/PUBLISH_LIVE/)
  })

  /**
   * Lo importante de esta: un fallo al leer la credencial NO puede dejar el
   * envío sin destino, porque un destino nulo es un camino distinto —y sin
   * explicación— al de «no está conectado». Cae en el declarado, que sí dice
   * qué falta, y el envío no sale.
   */
  it('si la fábrica revienta, cae en el declarado en vez de quedarse sin destino', async () => {
    const elegido = await resolverPublisher(
      [DECLARADO],
      async () => {
        throw new Error('la credencial está cifrada con otra clave')
      },
      ctxDe(VACAS),
      'youtube',
    )
    expect(elegido).toBe(DECLARADO)
  })

  it('una plataforma que nadie atiende devuelve null', async () => {
    const elegido = await resolverPublisher([DECLARADO], undefined, ctxDe(VACAS), 'tiktok')
    expect(elegido).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// La sesión de subida
// ---------------------------------------------------------------------------

async function crearEnvio(p: ProjectId, key: string): Promise<void> {
  await h.db.withProject(p, async (sql) => {
    const canal = await sql.one<{ id: string }>(
      `insert into channels (project_id, platform, external_account_id, handle)
       values ($1,'youtube','canal-1','@canal') returning id`,
      [p],
    )
    await sql.query(
      `insert into publications (project_id, channel_id, platform, title, idempotency_key)
       values ($1,$2,'youtube','Un vídeo',$3)`,
      [p, canal.id, key],
    )
  })
}

describe('la sesión de subida sobrevive al proceso', () => {
  it('lo apuntado se recupera tal cual', async () => {
    await crearEnvio(VACAS, 'pub:1')
    const memoria = memoriaEnPublicaciones(scopedDb(h.db, VACAS))
    await memoria.recordar('pub:1', { uri: 'https://subida/abc', bytes: 4096 })

    // Otra instancia a propósito: el proceso que pregunta después casi nunca es
    // el que subía. Si esto dependiera de memoria viva, no probaría nada.
    const otra = memoriaEnPublicaciones(scopedDb(h.db, VACAS))
    expect(await otra.recuperar('pub:1')).toEqual({ uri: 'https://subida/abc', bytes: 4096 })
  })

  /** Sin sesión apuntada no hubo bytes: es lo que permite decir «no llegó». */
  it('una marca desconocida no tiene sesión', async () => {
    const memoria = memoriaEnPublicaciones(scopedDb(h.db, VACAS))
    expect(await memoria.recuperar('pub:no-existe')).toBeNull()
  })

  it('un envío sin sesión todavía tampoco la inventa', async () => {
    await crearEnvio(VACAS, 'pub:2')
    const memoria = memoriaEnPublicaciones(scopedDb(h.db, VACAS))
    expect(await memoria.recuperar('pub:2')).toBeNull()
  })

  /**
   * La misma marca en dos proyectos son dos envíos distintos: `idempotency_key`
   * solo es única POR proyecto. Si esto se filtrara, un proyecto podría dar por
   * publicado lo de otro.
   */
  it('no se ve la sesión de otro proyecto', async () => {
    await crearEnvio(VACAS, 'pub:3')
    await crearEnvio(OTRO, 'pub:3')
    await memoriaEnPublicaciones(scopedDb(h.db, VACAS)).recordar('pub:3', {
      uri: 'https://subida/vacas',
      bytes: 10,
    })
    expect(await memoriaEnPublicaciones(scopedDb(h.db, OTRO)).recuperar('pub:3')).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// De dónde lee YouTube el vídeo
// ---------------------------------------------------------------------------

/**
 * Migración 0026: el vídeo que sube YouTube puede vivir en `objects`, no en
 * disco. `archivoDeObjetos` es la puerta que hace que a `YouTubePublisher` —que
 * solo sabe de rutas— le dé igual cuál de los dos es.
 */
describe('el archivo que sube YouTube puede ser un objeto guardado', () => {
  it('una ruta `objeto:<key>` se lee de la tabla objects del proyecto', async () => {
    const db = scopedDb(h.db, VACAS)
    const objeto = await db.run((sql) =>
      guardarObjeto(sql, VACAS, {
        body: Buffer.from('mp4-de-mentira'),
        mimeType: 'video/mp4',
        carpeta: 'video',
      }),
    )

    const archivo = archivoDeObjetos(db)
    const ruta = `objeto:${objeto.key}`

    expect(await archivo.bytes(ruta)).toBe(objeto.bytes)
    const cuerpo = (await archivo.cuerpo(ruta)) as Uint8Array
    expect(Buffer.from(cuerpo).toString()).toBe('mp4-de-mentira')
  })

  it('un objeto que no existe no se inventa: falla claro', async () => {
    const archivo = archivoDeObjetos(scopedDb(h.db, VACAS))
    await expect(archivo.bytes('objeto:video/no-existe.mp4')).rejects.toThrow(/no existe/i)
  })
})

// ---------------------------------------------------------------------------
// La fábrica
// ---------------------------------------------------------------------------

describe('la fábrica de destinos reales', () => {
  it('solo responde por YouTube', async () => {
    const fabrica = fabricaEnVivo({})
    expect(await fabrica(ctxDe(VACAS), 'tiktok')).toBeNull()
    expect((await fabrica(ctxDe(VACAS), 'youtube'))?.platform).toBe('youtube')
  })

  /**
   * Construir el publicador NO puede tocar la red ni la base: `isAvailable` es
   * quien pregunta si se puede, y elegir destino ocurre para cada envío.
   */
  it('construirlo no gasta una renovación de token', async () => {
    const fabrica = fabricaEnVivo({})
    const publicador = await fabrica(ctxDe(VACAS), 'youtube')
    expect(publicador).not.toBeNull()
    // Sin credencial guardada, preguntar sí falla, y eso es lo correcto.
    expect(await publicador!.isAvailable()).toMatchObject({ ok: false })
  })
})
