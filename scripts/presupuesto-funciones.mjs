/**
 * Freno de mano del almacén de funciones de Vercel (ADR-0023).
 *
 * Vercel guarda cada función de cada despliegue con su tamaño en bruto, lo
 * cobra en GB-mes y retiene como mínimo los 20 últimos despliegues de
 * producción. Un import que arrastra un binario se multiplica por cada función
 * y por cada despliegue sin que nada avise: aquí llegaron a ser 174 MB por
 * función, y tras excluir lo que no se ejecuta en Vercel quedaron en 2,9 MB.
 *
 * Corre detrás de `next build` y lo tumba si alguna función pasa del tope. Un
 * build fallido no guarda funciones; uno inflado, sí, y durante semanas. El
 * tope es unas cuatro veces lo medido: cualquiera de los paquetes que se
 * colaban (PGlite 21 MB, TypeScript 20, Remotion 12) lo rompe él solo.
 *
 *   node scripts/presupuesto-funciones.mjs apps/web/.next
 *   TOPE_FUNCION_MB=20 node scripts/presupuesto-funciones.mjs apps/web/.next
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const TOPE_MB = Number(process.env.TOPE_FUNCION_MB ?? 12)
const raiz = resolve(process.argv[2] ?? '.next')
const servidor = join(raiz, 'server')

if (!existsSync(servidor)) {
  console.warn(`presupuesto-funciones: no hay build en ${raiz}; nada que medir.`)
  process.exit(0)
}

const trazas = []
const recorrer = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const ruta = join(dir, e.name)
    if (e.isDirectory()) recorrer(ruta)
    else if (e.name.endsWith('.nft.json')) trazas.push(ruta)
  }
}
recorrer(servidor)

const tamanos = new Map()
const tamano = (archivo) => {
  if (!tamanos.has(archivo)) {
    let bytes = 0
    try {
      bytes = statSync(archivo).size
    } catch {
      // La traza puede nombrar dependencias opcionales que no están instaladas.
    }
    tamanos.set(archivo, bytes)
  }
  return tamanos.get(archivo)
}

const funciones = trazas
  .map((traza) => {
    const { files = [] } = JSON.parse(readFileSync(traza, 'utf8'))
    const porPaquete = new Map()
    let total = 0
    for (const f of files) {
      const abs = resolve(dirname(traza), f)
      const bytes = tamano(abs)
      total += bytes
      const m = abs.replace(/\\/g, '/').match(/node_modules\/((?:@[^/]+\/)?[^/]+)/)
      const paquete = m ? m[1] : '(código propio)'
      porPaquete.set(paquete, (porPaquete.get(paquete) ?? 0) + bytes)
    }
    const nombre = traza
      .slice(servidor.length + 1)
      .replace(/\\/g, '/')
      .replace(/\.nft\.json$/, '')
    return { nombre, mb: total / 1e6, porPaquete }
  })
  .sort((a, b) => b.mb - a.mb)

const mb = (n) => `${n.toFixed(1)} MB`
const mayor = funciones[0]
console.log(
  `presupuesto-funciones: ${funciones.length} funciones · la mayor ${mayor ? mb(mayor.mb) : '—'} · tope ${TOPE_MB} MB`,
)

const pasadas = funciones.filter((f) => f.mb > TOPE_MB)
if (mayor && pasadas.length > 0) {
  const culpables = [...mayor.porPaquete]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([p, bytes]) => `${p} ${mb(bytes / 1e6)}`)
    .join(', ')
  console.error(
    `\n${pasadas.length} función(es) pasan de ${TOPE_MB} MB. La mayor, ${mayor.nombre} ` +
      `(${mb(mayor.mb)}), arrastra: ${culpables}.\n` +
      'Cada MB de más se guarda por función y por despliegue. Excluye lo que no se ejecuta ' +
      'en Vercel en outputFileTracingExcludes (apps/web/next.config.ts), o sube el tope a ' +
      'conciencia con TOPE_FUNCION_MB.',
  )
  process.exit(1)
}
