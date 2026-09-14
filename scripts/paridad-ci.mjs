/**
 * La CI no puede comprobar nada que `npm run verify` no compruebe.
 *
 * Esto no es una manía de simetría: es la causa raíz de las dos únicas veces
 * que la CI se ha puesto roja en este repositorio.
 *
 * La CI corría cinco puertas —formato, lint, tipos, pruebas y build— y el ritual
 * de local corría tres. Prettier vivía solo en la CI. Así que un fichero mal
 * formateado pasaba `npm run verify` en verde, se empujaba con la conciencia
 * tranquila, y la CI lo tumbaba media hora después en un correo que nadie mira a
 * las cuatro de la mañana. Pasó el 13 de septiembre y volvió a pasar el 14.
 *
 * El arreglo no es acordarse de correr prettier: es que no haya dos listas. La
 * CI ejecuta `npm run verify` y nada más, y este guion lo vigila. Si alguien
 * añade una puerta al fichero de la CI, la puerta tiene que entrar por `verify`,
 * donde la ve quien trabaja aquí antes de empujar.
 *
 *   node scripts/paridad-ci.mjs
 *
 * Corre como primer paso del propio `verify`, o sea también dentro de la CI:
 * el vigilante se vigila.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..')
const FICHERO_CI = '.github/workflows/ci.yml'

/**
 * Lo único que la CI puede ejecutar por su cuenta.
 *
 * `npm ci` no es una puerta: es lo que hace falta para que existan las puertas,
 * y en local ya está instalado. `npm run verify` es la lista de verdad.
 */
const PERMITIDO = new Set(['npm ci', 'npm run verify'])

const ci = readFileSync(join(raiz, FICHERO_CI), 'utf8')

/**
 * Las órdenes de un workflow. Se aceptan las de una línea (`run: npm ci`) y se
 * marcan las de bloque (`run: |`) sin intentar entenderlas: un bloque de shell
 * dentro de la CI es exactamente lo que este guion existe para impedir.
 */
const ordenes = [...ci.matchAll(/^\s*(?:-\s+)?run:[ \t]*(.*)$/gm)].map((m) => m[1].trim())

const intrusas = ordenes.filter((orden) => !PERMITIDO.has(orden))

if (intrusas.length > 0) {
  const lista = intrusas.map((o) => `    ${o === '' || o === '|' ? '(bloque de shell)' : o}`)
  console.error(
    [
      `paridad-ci: ${FICHERO_CI} ejecuta cosas que "npm run verify" no ejecuta:`,
      ...lista,
      '',
      'Una puerta que solo existe en la CI es una puerta que descubres cuando ya has',
      'empujado. Mueve la comprobación al script "verify" de package.json y deja que',
      'la CI llame a "npm run verify"; así lo que te para aquí es lo mismo que te',
      'para allí.',
    ].join('\n'),
  )
  process.exit(1)
}

/**
 * Y al revés: que `verify` no se quede corto. Estas son las puertas que la CI
 * daba por supuestas y que el ritual de local no tenía; se nombran una a una
 * para que quitar cualquiera de ellas sea un acto deliberado y no un descuido.
 */
const { scripts } = JSON.parse(readFileSync(join(raiz, 'package.json'), 'utf8'))
const verify = scripts.verify ?? ''
const IMPRESCINDIBLES = ['format:check', 'lint', 'typecheck', 'test', 'build']
const faltan = IMPRESCINDIBLES.filter((puerta) => !verify.includes(puerta))

if (faltan.length > 0) {
  console.error(
    `paridad-ci: el script "verify" ya no comprueba: ${faltan.join(', ')}.\n` +
      'Esas puertas son las que la CI daba por hechas. Si sobra alguna, quítala también\n' +
      `de ${FICHERO_CI} y de la lista de este guion, en el mismo commit.`,
  )
  process.exit(1)
}

console.log(`paridad-ci: ${FICHERO_CI} no comprueba nada que no compruebe "npm run verify".`)
