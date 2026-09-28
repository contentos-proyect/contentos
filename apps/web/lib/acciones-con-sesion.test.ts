import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Cada acción de servidor empieza preguntando quién llama.
 *
 * Una acción de servidor es un POST público: su identificador viaja en el
 * JavaScript que se descarga cualquiera, y ni el layout ni la página llegan a
 * ejecutarse cuando se invoca. Hasta el 26/09/2026 ninguna comprobaba la sesión
 * y el proxy solo miraba que hubiera cookie, así que una inventada bastaba para
 * pausar, publicar o desconectar cuentas.
 *
 * Esta prueba recorre todos los ficheros `'use server'` de `app/` y exige que
 * cada función exportada abra con `await exigirSesion()`. La única excepción
 * es la puerta misma: entrar y crear la primera cuenta no pueden pedir sesión.
 */

const APP = join(__dirname, '..', 'app')
const SIN_SESION = new Set(['login/acciones.ts'])

function ficherosDeServidor(dir: string, base = ''): string[] {
  const salida: string[] = []
  for (const nombre of readdirSync(dir)) {
    const ruta = join(dir, nombre)
    const relativa = base ? `${base}/${nombre}` : nombre
    if (statSync(ruta).isDirectory()) salida.push(...ficherosDeServidor(ruta, relativa))
    else if (/\.tsx?$/.test(nombre) && !/\.test\./.test(nombre)) {
      const texto = readFileSync(ruta, 'utf8')
      if (/^['"]use server['"]/.test(texto.trimStart())) salida.push(relativa)
    }
  }
  return salida
}

function accionesSinPuerta(texto: string): string[] {
  const lineas = texto.split('\n')
  const culpables: string[] = []
  for (let i = 0; i < lineas.length; i++) {
    // Letras Unicode y bandera `u`: con `\w` a secas, `añadirCarpetaAction` no
    // casaba —la «ñ» no es `\w`— y se quedó sin puerta sin que esto lo viera.
    const m = /^export async function ([\p{L}\p{N}_$]+)\(/u.exec(lineas[i]!)
    if (!m) continue
    let j = i
    while (j < lineas.length && !/\{\s*$/.test(lineas[j]!)) j++
    const primera = lineas.slice(j + 1).find((l) => l.trim() !== '')
    if (primera?.trim() !== 'await exigirSesion()') culpables.push(m[1]!)
  }
  return culpables
}

describe('acciones de servidor', () => {
  const ficheros = ficherosDeServidor(APP).filter((f) => !SIN_SESION.has(f))

  it('encuentra los ficheros de acciones', () => {
    expect(ficheros.length).toBeGreaterThanOrEqual(3)
  })

  it.each(ficheros)('%s: cada acción exportada empieza con exigirSesion()', (f) => {
    expect(accionesSinPuerta(readFileSync(join(APP, f), 'utf8'))).toEqual([])
  })
})
