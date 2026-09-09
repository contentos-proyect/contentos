import 'server-only'
import { createHash, randomBytes } from 'node:crypto'
import { cookies } from 'next/headers'
import { db } from './engine'
import { COOKIE } from './cookie'
import { hashearContrasena, normalizarEmail, verificarContrasena } from './contrasenas'

export { COOKIE, hashearContrasena, normalizarEmail, verificarContrasena }

/**
 * Treinta días. Un panel de trabajo diario que te echa cada semana no es más
 * seguro: es más molesto, y lo que consigue es que apuntes la contraseña.
 */
const DURACION_DIAS = 30

export interface Usuario {
  id: string
  email: string
}

// ---------------------------------------------------------------------------
// Usuarios
// ---------------------------------------------------------------------------

export async function crearUsuario(email: string, contrasena: string): Promise<Usuario> {
  if (contrasena.length < 12) {
    throw new Error('La contraseña debe tener al menos 12 caracteres')
  }
  const database = await db()
  return database.withSystem(async (sql) =>
    sql.one<Usuario>(
      'insert into users (email, password_hash) values ($1, $2) returning id, email',
      [normalizarEmail(email), await hashearContrasena(contrasena)],
    ),
  )
}

/** Cuántos usuarios hay. Cero significa instalación recién estrenada. */
export async function hayUsuarios(): Promise<boolean> {
  const database = await db()
  const fila = await database.withSystem((sql) =>
    sql.one<{ n: string }>('select count(*)::text as n from users'),
  )
  return Number(fila.n) > 0
}

// ---------------------------------------------------------------------------
// Sesiones
// ---------------------------------------------------------------------------

const hashTestigo = (testigo: string) => createHash('sha256').update(testigo).digest('hex')

/**
 * Comprueba las credenciales y, si cuadran, abre sesión y planta la cookie.
 * Devuelve `null` si no cuadran —sin decir cuál de las dos falló, porque
 * distinguirlo convierte el formulario en un buscador de correos válidos.
 */
export async function iniciarSesion(
  email: string,
  contrasena: string,
  userAgent?: string,
): Promise<Usuario | null> {
  const database = await db()
  const fila = await database.withSystem((sql) =>
    sql.maybeOne<{ id: string; email: string; password_hash: string }>(
      'select id, email, password_hash from users where email = $1',
      [normalizarEmail(email)],
    ),
  )

  // Se calcula un hash aunque el usuario no exista. Sin esto, un correo
  // inexistente respondería en un milisegundo y uno real en cien: el propio
  // tiempo de respuesta sería la lista de quién tiene cuenta.
  const referencia = fila?.password_hash ?? (await hashearContrasena('inexistente'))
  const correcta = await verificarContrasena(contrasena, referencia)
  if (!fila || !correcta) return null

  const testigo = randomBytes(32).toString('base64url')
  const caduca = new Date(Date.now() + DURACION_DIAS * 24 * 60 * 60 * 1000)

  await database.withSystem(async (sql) => {
    await sql.query(
      'insert into sessions (user_id, token_hash, expires_at, user_agent) values ($1, $2, $3, $4)',
      [fila.id, hashTestigo(testigo), caduca, userAgent ?? null],
    )
    await sql.query('update users set last_login_at = now() where id = $1', [fila.id])
  })

  const tarro = await cookies()
  tarro.set(COOKIE, testigo, {
    httpOnly: true,
    // En producción siempre HTTPS. En local no, o el navegador descarta la
    // cookie en `http://localhost` y el login parecería no funcionar.
    secure: process.env.NODE_ENV === 'production',
    // `lax` y no `strict`: con `strict` la cookie no viaja cuando vuelves de
    // una redirección externa, y todo el circuito de OAuth es exactamente eso.
    sameSite: 'lax',
    path: '/',
    expires: caduca,
  })

  return { id: fila.id, email: fila.email }
}

/**
 * Quién está pidiendo esto, o `null`.
 *
 * Consulta la base en cada llamada a propósito. Es la diferencia entre una
 * sesión que se puede cerrar de verdad y una que sigue viva en el navegador
 * de quien te la robó hasta que caduque.
 */
export async function sesionActual(): Promise<Usuario | null> {
  const tarro = await cookies()
  const testigo = tarro.get(COOKIE)?.value
  if (!testigo) return null

  const database = await db()
  const fila = await database.withSystem((sql) =>
    sql.maybeOne<Usuario>(
      `select u.id, u.email
         from sessions s
         join users u on u.id = s.user_id
        where s.token_hash = $1 and s.expires_at > now()`,
      [hashTestigo(testigo)],
    ),
  )
  return fila
}

export async function cerrarSesion(): Promise<void> {
  const tarro = await cookies()
  const testigo = tarro.get(COOKIE)?.value
  if (testigo) {
    const database = await db()
    await database.withSystem((sql) =>
      sql.query('delete from sessions where token_hash = $1', [hashTestigo(testigo)]),
    )
  }
  tarro.delete(COOKIE)
}

/** Barrido de sesiones caducadas. Barato, y evita que la tabla crezca sin fin. */
export async function limpiarSesionesCaducadas(): Promise<number> {
  const database = await db()
  const filas = await database.withSystem((sql) =>
    sql.query<{ id: string }>('delete from sessions where expires_at < now() returning id'),
  )
  return filas.length
}
