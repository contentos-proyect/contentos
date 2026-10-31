'use server'

import { redirect } from 'next/navigation'
import { headers } from 'next/headers'
import { crearUsuario, hayUsuarios, iniciarSesion, cerrarSesion } from '../../lib/auth'
import { db } from '../../lib/engine'
import { anotarFallo, intentoFrenado, olvidarFallos } from '../../lib/freno-login'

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
  // Vercel escribe esta cabecera él mismo; x-forwarded-for la podría traer el cliente.
  const ip =
    cabeceras.get('x-vercel-forwarded-for') ??
    cabeceras.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    'desconocida'
  const database = await db()
  if (await intentoFrenado(database, email, ip)) {
    return 'Demasiados intentos. Espera unos minutos y vuelve a probar.'
  }

  const usuario = await iniciarSesion(email, contrasena, cabeceras.get('user-agent') ?? undefined)

  // Un solo mensaje para «ese correo no existe» y «esa contraseña no es».
  // Distinguirlos convertiría esta pantalla en una forma de averiguar quién
  // tiene cuenta aquí.
  if (!usuario) {
    await anotarFallo(database, email, ip)
    return 'Correo o contraseña incorrectos.'
  }

  await olvidarFallos(database, email, ip)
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
    // Al registro, no a la pantalla. Lo que llega aquí es lo que diga la base en
    // crudo —«duplicate key value violates unique constraint…»—, que no ayuda a
    // quien lo lee y sí cuenta cosas de dentro a quien todavía no ha entrado.
    // Lo que puede fallar de forma esperable ya está comprobado ahí arriba.
    console.error('[login] no se pudo crear la primera cuenta', err)
    return 'No se pudo crear la cuenta. El motivo está en los registros del servidor.'
  }

  const cabeceras = await headers()
  await iniciarSesion(email, contrasena, cabeceras.get('user-agent') ?? undefined)
  redirect('/')
}

export async function salir(): Promise<void> {
  await cerrarSesion()
  redirect('/login')
}
