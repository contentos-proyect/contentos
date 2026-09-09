import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

/**
 * Contraseñas, y nada más.
 *
 * Separado de `auth.ts` a propósito: aquí no se importa `server-only`, ni
 * `next/headers`, ni la base de datos. Eso es lo que permite probarlo de
 * verdad —sin levantar un servidor ni simular una petición—, y la criptografía
 * es justo la parte que no puedes permitirte no probar.
 */

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
) => Promise<Buffer>

/**
 * scrypt, del núcleo de Node. Sin dependencias: bcrypt y argon2 son binarios
 * nativos, y un binario nativo es justo lo que no quieres tener que compilar
 * en la máquina de despliegue.
 *
 * El coste por defecto de Node (N=16384) tarda del orden de 100 ms. Es lento a
 * propósito: esa lentitud es toda la defensa que hay contra probar millones de
 * contraseñas contra un volcado de la tabla.
 */
export async function hashearContrasena(contrasena: string): Promise<string> {
  const salt = randomBytes(16)
  const hash = await scryptAsync(contrasena, salt, 64)
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`
}

/**
 * La comparación va con `timingSafeEqual` y no con `===`.
 *
 * Comparar cadenas se detiene en el primer byte distinto, y ese tiempo es
 * medible desde fuera. Aquí lo que se compara ya es la salida de scrypt, así
 * que el riesgo es pequeño; pero el gesto correcto cuesta lo mismo que el
 * incorrecto, y quien copie este fichero mañana copiará el correcto.
 */
export async function verificarContrasena(contrasena: string, guardado: string): Promise<boolean> {
  const [algoritmo, saltHex, hashHex] = guardado.split('$')
  if (algoritmo !== 'scrypt' || !saltHex || !hashHex) return false

  let esperado: Buffer
  try {
    esperado = Buffer.from(hashHex, 'hex')
  } catch {
    return false
  }
  if (esperado.length === 0) return false

  const calculado = await scryptAsync(contrasena, Buffer.from(saltHex, 'hex'), esperado.length)
  return timingSafeEqual(esperado, calculado)
}

export function normalizarEmail(email: string): string {
  return email.trim().toLowerCase()
}
