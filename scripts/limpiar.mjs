#!/usr/bin/env node
/**
 * Limpieza de caché regenerable.
 *
 * Turborepo guarda un artefacto comprimido por tarea y por hash, y no tiene
 * techo: el 14/09/2026 `.turbo` pesaba 4,63 GB de los 6,74 GB que ocupaba el
 * repo entero —el 69 %— después de unas semanas de `turbo run test build`.
 * Nada de eso es información: se reconstruye entero a la siguiente orden.
 *
 * Qué borra y qué NO, que es lo que importa:
 *   - BORRA  `.turbo`  (caché de tareas) y `.next` (build de la web).
 *   - RESPETA `.data`  — es la base local, con los proyectos y sus hallazgos.
 *   - RESPETA `node_modules` — reinstalar cuesta minutos y red; y dentro vive
 *     `packages/video/node_modules/.cache`, donde se descarga el binario de
 *     FFmpeg. Borrarlo obliga a bajarlo otra vez.
 *   - `dist` solo con `--dist`: son los paquetes compilados que importa la web
 *     en local, y rehacerlos es un `turbo run build` completo.
 */
import { readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const raiz = fileURLToPath(new URL('..', import.meta.url))
const conDist = process.argv.includes('--dist')
const objetivos = new Set(['.turbo', '.next', ...(conDist ? ['dist'] : [])])
// Nunca se entra aquí: ni a buscar ni a borrar.
const vetados = new Set(['node_modules', '.git', '.data'])

/** Bytes de un árbol, sin seguir enlaces. */
function pesar(ruta) {
  let total = 0
  for (const entrada of readdirSync(ruta, { withFileTypes: true })) {
    const hijo = join(ruta, entrada.name)
    try {
      if (entrada.isDirectory()) total += pesar(hijo)
      else if (entrada.isFile()) total += statSync(hijo).size
    } catch {
      // Un fichero que desaparece a mitad del recuento no es un error: se salta.
    }
  }
  return total
}

/** Recorre el árbol sin entrar en lo vetado y devuelve las rutas a borrar. */
function buscar(ruta, encontrados = []) {
  for (const entrada of readdirSync(ruta, { withFileTypes: true })) {
    if (!entrada.isDirectory() || vetados.has(entrada.name)) continue
    const hijo = join(ruta, entrada.name)
    // No se desciende dentro de un objetivo: se borra entero.
    if (objetivos.has(entrada.name)) encontrados.push(hijo)
    else buscar(hijo, encontrados)
  }
  return encontrados
}

const mb = (bytes) => (bytes / 1024 / 1024).toFixed(1)
let liberado = 0

for (const ruta of buscar(raiz)) {
  const peso = pesar(ruta)
  rmSync(ruta, { recursive: true, force: true })
  liberado += peso
  console.log(`  borrado  ${mb(peso).padStart(9)} MB  ${ruta.replace(raiz, '')}`)
}

console.log(
  liberado === 0
    ? 'Nada que limpiar.'
    : `\nLiberados ${mb(liberado)} MB.${conDist ? '' : '  (añade --dist para incluir los paquetes compilados)'}`,
)
