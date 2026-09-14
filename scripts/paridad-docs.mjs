/**
 * Que la documentacion no se pudra en silencio.
 *
 * Dos cosas se estropean solas y no las ve nadie hasta que hacen falta:
 *
 *   1. Un enlace relativo que apunta a un fichero renombrado o borrado. En
 *      RETOMAR.md hay cuarenta. Cada uno es una promesa de "esto esta explicado
 *      alli", y la sesion que lo lea despues de una compactacion no tiene forma
 *      de saber que la promesa ya no vale.
 *
 *   2. RETOMAR.md perdiendo una de sus veinte secciones. Existe para que una
 *      sesion cortada se pueda retomar sin volver a deducirlo todo; una version
 *      a la que le falta "bloqueadores" o "errores conocidos" parece completa y
 *      no lo es.
 *
 * Corre dentro de `npm run verify`, o sea tambien dentro de la CI.
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..')

/** Las veinte secciones que RETOMAR.md tiene que tener siempre. */
const SECCIONES = [
  'Estado actual',
  'Arquitectura',
  'Objetivos',
  'Hecho',
  'Pendiente',
  'Bloqueadores',
  'Credenciales pendientes',
  'Integraciones externas pendientes',
  'Tests',
  'Estado de CI',
  'Estado de despliegue',
  'Ultimos commits',
  'Migraciones',
  'Errores conocidos',
  'ADRs',
  'Cosas que no tocar',
  'Proximas acciones prioritarias',
  'Instrucciones para retomar tras compactacion',
  'Hechos externos',
  'Ultima actualizacion',
]

const sinTildes = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '')

/** Todos los .md del repositorio menos los de dependencias y los generados. */
function documentos(dir, salida = []) {
  for (const entrada of readdirSync(dir)) {
    if (entrada === 'node_modules' || entrada === '.git' || entrada === '.next') continue
    if (entrada === '.turbo' || entrada === '.data' || entrada === 'dist') continue
    const ruta = join(dir, entrada)
    if (statSync(ruta).isDirectory()) documentos(ruta, salida)
    else if (entrada.endsWith('.md')) salida.push(ruta)
  }
  return salida
}

const fallos = []

// 1 · Los enlaces relativos apuntan a algo que existe.
//
// Solo se miran los relativos: comprobar los http seria salir a la red en cada
// verificacion, y una web caida no es un error de este repositorio.
for (const fichero of documentos(raiz)) {
  const texto = readFileSync(fichero, 'utf8')
  for (const m of texto.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
    const destino = m[1]
    if (/^(https?:|mailto:|#)/.test(destino)) continue
    const [ruta] = destino.split('#')
    if (!ruta) continue
    if (!existsSync(resolve(dirname(fichero), decodeURIComponent(ruta)))) {
      const relativo = fichero.slice(raiz.length + 1).replace(/\\/g, '/')
      fallos.push(`${relativo} enlaza a "${destino}", que no existe`)
    }
  }
}

// 2 · RETOMAR.md conserva sus veinte secciones.
const retomar = sinTildes(readFileSync(join(raiz, 'RETOMAR.md'), 'utf8'))
for (const seccion of SECCIONES) {
  if (!new RegExp(`^##\\s*\\d+\\.\\s*${seccion}\\s*$`, 'mi').test(retomar)) {
    fallos.push(`RETOMAR.md ha perdido la seccion "${seccion}"`)
  }
}

if (fallos.length) {
  console.error('\n  La documentacion no cuadra:\n')
  for (const f of fallos) console.error(`    · ${f}`)
  console.error('')
  process.exit(1)
}
