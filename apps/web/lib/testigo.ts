import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * La cookie de sesión, firmada.
 *
 * El proxy corre antes de cada petición y no puede consultar la base —arrastraría
 * el cableado entero del motor—, así que hasta ahora solo miraba si HABÍA cookie.
 * Eso dejaba entrar a cualquiera que se inventara una: el layout sí comprobaba
 * la sesión, pero sin usuario seguía pintando la página, y las acciones de
 * servidor no comprobaban nada. Medido en producción el 26/09/2026: con
 * `contentos_sesion=xxxxxxxx` el panel contestaba 200 con los proyectos dentro.
 *
 * Con la firma, el proxy distingue una cookie emitida por este servidor de una
 * inventada sin tocar la base: el valor es `testigo.firma`, y sin la clave no
 * se puede fabricar la segunda mitad. Si la sesión sigue viva o se cerró lo
 * sigue decidiendo `sesionActual()` contra la base; la firma solo garantiza que
 * la cookie salió de aquí.
 *
 * La clave se DERIVA de `CONTENTOS_KEK`, igual que la de las URLs de medios
 * (`packages/core/src/medios.ts`), con otra etiqueta: quien consiguiera la de
 * sesiones no tendría la que descifra los tokens de las cuentas.
 *
 * Este fichero solo importa `node:crypto` a propósito: lo carga el proxy, que
 * debe seguir siendo diminuto.
 */

const ETIQUETA = 'contentos:firma-de-sesion:v1'

/**
 * Clave de desarrollo, SOLO fuera de producción y SOLO si no hay clave maestra.
 * En este equipo no existe `.env.local` y el login tiene que seguir funcionando
 * en local; en producción, sin clave maestra, no se firma nada y no se entra.
 */
const CLAVE_DE_DESARROLLO = 'contentos:solo-desarrollo:no-sirve-en-produccion'

function claveDeSesion(env: Record<string, string | undefined>): Buffer | null {
  const bruto = env['CONTENTOS_KEK']?.trim()
  if (bruto && /^[0-9a-f]{64}$/i.test(bruto)) {
    return createHmac('sha256', Buffer.from(bruto, 'hex')).update(ETIQUETA).digest()
  }
  if (env['NODE_ENV'] === 'production') return null
  return createHmac('sha256', CLAVE_DE_DESARROLLO).update(ETIQUETA).digest()
}

function firma(clave: Buffer, testigo: string): string {
  return createHmac('sha256', clave).update(testigo).digest('base64url')
}

/**
 * El valor que va en la cookie. Lanza si no hay con qué firmar: mejor un login
 * que falla diciendo por qué que una sesión que el proxy rechazará en silencio.
 */
export function firmarTestigo(
  testigo: string,
  env: Record<string, string | undefined> = process.env,
): string {
  const clave = claveDeSesion(env)
  if (!clave) {
    throw new Error('Falta CONTENTOS_KEK: sin ella no se puede firmar la sesión')
  }
  return `${testigo}.${firma(clave, testigo)}`
}

/**
 * El testigo de dentro si la firma es buena, o `null`. Comparación en tiempo
 * constante. No dice nada de si la sesión sigue abierta: eso es de la base.
 */
export function testigoFirmado(
  valor: string | undefined,
  env: Record<string, string | undefined> = process.env,
): string | null {
  if (!valor) return null
  const punto = valor.lastIndexOf('.')
  if (punto <= 0 || punto === valor.length - 1) return null
  const clave = claveDeSesion(env)
  if (!clave) return null

  const testigo = valor.slice(0, punto)
  const esperada = Buffer.from(firma(clave, testigo))
  const recibida = Buffer.from(valor.slice(punto + 1))
  if (esperada.length !== recibida.length || !timingSafeEqual(esperada, recibida)) return null
  return testigo
}
