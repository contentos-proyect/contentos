import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { MODULOS_GLOBALES, MODULOS_PROYECTO } from './modules'

/**
 * Que no haya un solo enlace roto en todo el producto.
 *
 * Esto no es una prueba de cortesía: GINO salió enlazando a `/plan` y a
 * `/aprendizajes` —las pantallas se llaman `calendario` y `aprendizaje`— y nada
 * lo detectó, porque el resto de la respuesta era correcta y el fallo solo
 * aparece al hacer clic. Un 404 dentro de una pantalla que funciona es de los
 * errores más difíciles de ver leyendo código.
 *
 * Lo mismo con `modules.ts`, que se presenta como «la ÚNICA fuente de verdad
 * sobre qué existe»: hasta ahora eso era una promesa escrita en un comentario.
 * Aquí se comprueba contra las carpetas.
 *
 * Mira literales, no expresiones: un `href` armado a base de variables no se
 * puede seguir desde fuera. A cambio, cada segmento interpolado cuenta como
 * comodín, que es lo que de verdad es —`/projects/${slug}` vale para cualquier
 * proyecto—.
 */

const AQUI = dirname(fileURLToPath(import.meta.url))
const APP = join(AQUI, '..', 'app')

/** Los segmentos de cada ruta que Next sirve de verdad, en orden. */
function rutasDe(dir: string, prefijo: string[] = [], acc: string[][] = []): string[][] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name.startsWith('_') || e.name.startsWith('.')) continue
    // Los grupos de rutas —`(auth)`— organizan carpetas y no salen en la URL.
    const sub = e.name.startsWith('(') ? prefijo : [...prefijo, e.name]
    const carpeta = join(dir, e.name)
    const sirve = ['page.tsx', 'page.ts', 'route.ts', 'route.tsx'].some((f) =>
      existsSync(join(carpeta, f)),
    )
    if (sirve) acc.push(sub)
    rutasDe(carpeta, sub, acc)
  }
  return acc
}

const TODAS = rutasDe(APP)
if (existsSync(join(APP, 'page.tsx'))) TODAS.push([])

function partesDe(href: string): string[] {
  const limpio = href.split('?')[0]!.split('#')[0]!
  return limpio.split('/').filter((s) => s.length > 0)
}

/** Un segmento interpolado vale por cualquiera: es una variable, no un destino. */
function comodin(parte: string): boolean {
  return parte.includes('${')
}

function encaja(ruta: string[], partes: string[]): boolean {
  let i = 0
  for (; i < ruta.length; i++) {
    const r = ruta[i]!
    // `[...clave]` se queda con todo lo que venga detrás, y necesita al menos uno.
    if (r.startsWith('[...')) return partes.length > i
    const p = partes[i]
    if (p === undefined) return false
    if (comodin(p) || r.startsWith('[')) continue
    if (r !== p) return false
  }
  return partes.length === i
}

function existeRuta(href: string): boolean {
  const partes = partesDe(href)
  return TODAS.some((r) => encaja(r, partes))
}

function ficheros(dir: string, acc: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const ruta = join(dir, e.name)
    if (e.isDirectory()) {
      ficheros(ruta, acc)
      continue
    }
    if (!/\.tsx?$/.test(e.name) || /\.test\.tsx?$/.test(e.name)) continue
    acc.push(ruta)
  }
  return acc
}

/** `href="..."`, `href={'...'}` y `href: '...'`, que es como se escriben aquí. */
const HREF = /href[=:]\s*\{?\s*[`'"]([^`'"]+)[`'"]/g

interface Enlace {
  href: string
  donde: string
}

function enlaces(): Enlace[] {
  const fuera: Enlace[] = []
  for (const fichero of [...ficheros(APP), ...ficheros(join(AQUI))]) {
    const texto = readFileSync(fichero, 'utf8')
    const lineas = texto.split('\n')
    for (const [i, linea] of lineas.entries()) {
      for (const m of linea.matchAll(HREF)) {
        const href = m[1]!
        // Fuera lo que no es una ruta de esta aplicación.
        if (!href.startsWith('/') || href.startsWith('//')) continue
        fuera.push({ href, donde: `${relative(join(AQUI, '..'), fichero)}:${i + 1}` })
      }
    }
  }
  return fuera
}

describe('ningún enlace lleva a una pantalla que no existe', () => {
  it('hay rutas que leer, o la prueba no está comprobando nada', () => {
    expect(TODAS.length).toBeGreaterThan(15)
    expect(statSync(APP).isDirectory()).toBe(true)
  })

  it('todos los enlaces escritos a mano resuelven', () => {
    const rotos = enlaces()
      .filter((e) => !existeRuta(e.href))
      .map((e) => `${e.donde} → ${e.href}`)
    expect(rotos).toEqual([])
  })

  it('encuentra enlaces que mirar', () => {
    expect(enlaces().length).toBeGreaterThan(10)
  })

  /**
   * Una prueba de enlaces que no sepa rechazar ninguno pasa siempre. Estos cuatro
   * son los que hubo que arreglar de verdad, más uno con segmentos de sobra.
   */
  it('sabe decir que no: los destinos inventados no cuelan', () => {
    expect(existeRuta('/projects/x/plan')).toBe(false)
    expect(existeRuta('/projects/x/aprendizajes')).toBe(false)
    expect(existeRuta('/costes')).toBe(false)
    expect(existeRuta('/estado')).toBe(false)
    expect(existeRuta('/projects/x/biblioteca/de/mas')).toBe(false)
  })
})

describe('el catálogo de módulos contra las carpetas', () => {
  it.each(MODULOS_PROYECTO.map((m) => [m.nombre, m.slug] as const))(
    '«%s» tiene su pantalla',
    (_nombre, slug) => {
      expect(existeRuta(`/projects/x/${slug}`)).toBe(true)
    },
  )

  it.each(MODULOS_GLOBALES.map((m) => [m.nombre, m.slug] as const))(
    '«%s» tiene su pantalla',
    (_nombre, slug) => {
      expect(existeRuta(slug)).toBe(true)
    },
  )

  /**
   * Y al revés: una pantalla de proyecto que exista y no esté en el catálogo no
   * aparece en la barra lateral, así que solo se llega a ella de memoria.
   */
  it('ninguna pantalla de proyecto se queda fuera del catálogo', () => {
    const enElCatalogo = new Set(MODULOS_PROYECTO.map((m) => m.slug))
    const sueltas = TODAS.filter(
      (r) => r[0] === 'projects' && r[1] === '[slug]' && r.length === 3 && !r[2]!.startsWith('['),
    )
      .map((r) => r[2]!)
      .filter((seg) => !enElCatalogo.has(seg))
    expect(sueltas).toEqual([])
  })
})
