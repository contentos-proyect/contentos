import 'server-only'
import type { ProjectId } from '@contentos/core'
import { ErrorGraph, descubrirCuenta, graph, type DatosIG } from '@contentos/agents'
import { leerCredencial } from './oauth'

/**
 * Datos de una cuenta de Instagram por la vía oficial: Business Discovery.
 *
 * El cálculo vive en `@contentos/agents` (`competencia/instagram`), porque lo
 * usa también el vigilante de la competencia: una sola forma de medir, para que
 * la pantalla de Referencias y el informe semanal no den cifras distintas de la
 * misma cuenta. Aquí queda lo que es de la web: leer la credencial del
 * proyecto y traducir los errores de Meta a algo que se pueda hacer.
 */

export {
  calcularMetricas,
  materialDeInstagram,
  usuarioDeInstagram,
  type DatosIG,
  type PublicacionIG,
} from '@contentos/agents'

export type ResultadoIG =
  | { estado: 'sin-conexion' }
  | { estado: 'error'; motivo: string }
  | { estado: 'ok'; datos: DatosIG }

export async function perfilInstagram(projectId: ProjectId, usuario: string): Promise<ResultadoIG> {
  let token: string
  try {
    const cred = await leerCredencial(projectId, 'meta')
    if (!cred?.accessToken) return { estado: 'sin-conexion' }
    token = cred.accessToken
  } catch {
    return { estado: 'sin-conexion' }
  }

  try {
    // Business Discovery se pide DESDE una cuenta profesional propia: la que
    // esté vinculada a alguna de las páginas de Facebook del usuario.
    const paginas = await graph(
      '/me/accounts?fields=instagram_business_account{id,username}&limit=100',
      token,
    )
    const propia = ((paginas['data'] as { instagram_business_account?: { id?: string } }[]) ?? [])
      .map((p) => p.instagram_business_account?.id)
      .find(Boolean)
    if (!propia) {
      return {
        estado: 'error',
        motivo:
          'Meta está conectado, pero ninguna de tus páginas de Facebook tiene una cuenta de Instagram profesional vinculada.',
      }
    }
    return { estado: 'ok', datos: await descubrirCuenta(propia, usuario, token) }
  } catch (err) {
    if (err instanceof ErrorGraph && err.codigo === 190) {
      return {
        estado: 'error',
        motivo: 'La conexión con Meta caducó o se revocó. Vuelve a conectar Meta en Conexiones.',
      }
    }
    if (err instanceof ErrorGraph && err.codigo === 110) {
      return {
        estado: 'error',
        motivo: `Meta no da datos de @${usuario}: solo funciona con cuentas profesionales (empresa o creador) que existan.`,
      }
    }
    return {
      estado: 'error',
      motivo:
        `Meta respondió con un error: ${err instanceof Error ? err.message : String(err)}`.slice(
          0,
          300,
        ),
    }
  }
}
