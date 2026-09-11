/**
 * Paso de build ignorado de Vercel (ADR-0023). Salir con 0 = NO construir.
 *
 * Cada despliegue guarda otra vez todas las funciones, y Vercel retiene como
 * mínimo los 20 últimos de producción. Un commit que solo toca documentación,
 * la CI o el corredor del carril pesado no cambia nada de lo que sirve la web:
 * no debe dejar un despliegue más guardado.
 *
 * Ante la duda, se construye. Un build de más cuesta almacén; uno de menos
 * deja producción desfasada sin que nadie lo note.
 */
import { execFileSync } from 'node:child_process'

// Todo lo que entra en el build de la web. Lo demás (docs, .github, scripts
// del worker) no cambia ni un byte de lo desplegado.
const AFECTAN = [
  'apps/web',
  'packages',
  'package.json',
  'package-lock.json',
  'turbo.json',
  'tsconfig.base.json',
  'vercel.json',
  'scripts/presupuesto-funciones.mjs',
  'scripts/vercel-ignorar.mjs',
]

const construir = (motivo) => {
  console.log(`Se construye: ${motivo}.`)
  process.exit(1)
}

const anterior = process.env.VERCEL_GIT_PREVIOUS_SHA
const actual = process.env.VERCEL_GIT_COMMIT_SHA || 'HEAD'

if (!anterior) construir('no hay un despliegue anterior con el que comparar')
// Redesplegar el mismo commit es deliberado: variables de entorno nuevas, por ejemplo.
if (anterior === actual) construir('es un redespliegue del mismo commit')

let cambios = ''
try {
  const raiz = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
  cambios = execFileSync('git', ['diff', '--name-only', anterior, actual, '--', ...AFECTAN], {
    cwd: raiz,
    encoding: 'utf8',
  }).trim()
} catch {
  construir(`no se pudo comparar con ${anterior.slice(0, 7)} (el clon de Vercel es superficial)`)
}
if (cambios) construir(`cambiaron ${cambios.split('\n').length} archivo(s) de la web`)

console.log(
  `Nada de la web cambió desde ${anterior.slice(0, 7)}: no se construye ni se guarda otro despliegue.`,
)
process.exit(0)
