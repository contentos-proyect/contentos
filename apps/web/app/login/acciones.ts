'use server'

import { redirect } from 'next/navigation'
import { headers } from 'next/headers'
import { crearUsuario, hayUsuarios, iniciarSesion, cerrarSesion } from '../../lib/auth'

/**
 * Entrar.
 *
 * Devuelve el mensaje de error en vez de lanzarlo: un fallo de contraseña no
 * es una excepción del sistema, es la respuesta esperada de un formulario.
 */
export async function entrar(_previo: string | null, formData: FormData): Promise<string | null> {
  const email = String(formData.get('email') ?? '')
  const contrasena = String(formData.get('contrasena') ?? '')
  if (!email || !contrasena) return 'Rellena los dos campos.'

  const cabeceras = await headers()
  const usuario = await iniciarSesion(email, contrasena, cabeceras.get('user-agent') ?? undefined)

  // Un solo mensaje para «ese correo no existe» y «esa contraseña no es».
  // Distinguirlos convertiría esta pantalla en una forma de averiguar quién
  // tiene cuenta aquí.
  if (!usuario) return 'Correo o contraseña incorrectos.'

  redirect('/')
}

/**
 * Crear la primera cuenta.
 *
 * Solo funciona mientras no exista ninguna, y la comprobación se hace AQUÍ, en
 * el servidor, no ocultando el formulario. Ocultarlo esconde el botón; esto
 * cierra la puerta. En cuanto hay un usuario, esta acción no vuelve a crear
 * nada aunque alguien reenvíe el formulario a mano.
 */
export async function crearPrimeraCuenta(
  _previo: string | null,
  formData: FormData,
): Promise<string | null> {
  if (await hayUsuarios()) return 'Ya existe una cuenta. Inicia sesión.'

  const email = String(formData.get('email') ?? '')
  const contrasena = String(formData.get('contrasena') ?? '')
  const repetida = String(formData.get('repetida') ?? '')

  if (!email.includes('@')) return 'Ese correo no parece válido.'
  if (contrasena !== repetida) return 'Las dos contraseñas no coinciden.'
  if (contrasena.length < 12) return 'La contraseña debe tener al menos 12 caracteres.'

  try {
    await crearUsuario(email, contrasena)
  } catch (err) {
    return err instanceof Error ? err.message : 'No se pudo crear la cuenta.'
  }

  const cabeceras = await headers()
  await iniciarSesion(email, contrasena, cabeceras.get('user-agent') ?? undefined)
  redirect('/')
}

export async function salir(): Promise<void> {
  await cerrarSesion()
  redirect('/login')
}
