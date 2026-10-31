import { createHash } from 'node:crypto'
import type { Db } from '@contentos/db'

/**
 * El freno a adivinar contraseñas.
 *
 * Por pareja correo+IP y por IP, nunca por correo solo: frenar por correo daría
 * a cualquiera un botón para dejar fuera al dueño escribiendo mal su contraseña.
 */
const REGLAS = [
  { prefijo: 'par', tope: 5, minutos: 15 },
  { prefijo: 'ip', tope: 20, minutos: 60 },
] as const

const huella = (texto: string) => createHash('sha256').update(texto).digest('hex')

function reglasDe(email: string, ip: string) {
  const correo = email.trim().toLowerCase()
  return REGLAS.map((r) => ({
    ...r,
    clave: huella(r.prefijo === 'par' ? `par:${ip}:${correo}` : `ip:${ip}`),
  }))
}

export async function intentoFrenado(db: Db, email: string, ip: string): Promise<boolean> {
  const claves = reglasDe(email, ip).map((r) => r.clave)
  const frenado = await db.withSystem((sql) =>
    sql.maybeOne(
      `select 1 from login_intentos where clave = any($1::text[]) and bloqueado_hasta > now()`,
      [claves],
    ),
  )
  return frenado !== null
}

export async function anotarFallo(db: Db, email: string, ip: string): Promise<void> {
  await db.withSystem(async (sql) => {
    for (const r of reglasDe(email, ip)) {
      await sql.query(
        `insert into login_intentos as i (clave, fallos) values ($1, 1)
         on conflict (clave) do update set
           fallos = case when i.desde < now() - make_interval(mins => $3::int) then 1 else i.fallos + 1 end,
           desde = case when i.desde < now() - make_interval(mins => $3::int) then now() else i.desde end,
           bloqueado_hasta = case
             when i.desde >= now() - make_interval(mins => $3::int) and i.fallos + 1 >= $2::int
             then now() + make_interval(mins => $3::int)
             else i.bloqueado_hasta end`,
        [r.clave, r.tope, r.minutos],
      )
    }
    // Se limpia solo: una tabla de fallos no debe crecer con cada bot que pasa.
    await sql.query(`delete from login_intentos where desde < now() - interval '1 day'`)
  })
}

/** Quien acierta deja de contar como sospechoso desde esa IP. */
export async function olvidarFallos(db: Db, email: string, ip: string): Promise<void> {
  const claves = reglasDe(email, ip).map((r) => r.clave)
  await db.withSystem((sql) =>
    sql.query(`delete from login_intentos where clave = any($1::text[])`, [claves]),
  )
}
