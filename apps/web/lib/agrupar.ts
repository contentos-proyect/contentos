import { fichaDe } from '@contentos/core'

/**
 * Juntar lo que registran las tres capas que hablan con proveedores.
 *
 * El router de modelos, la pila multimedia y el lector de capturas registran
 * cada uno lo suyo y con su propio nombre: «google-ai-studio», «gemini»,
 * «gemini-ocr» y «Gemini» son **la misma cuenta y la misma clave** haciendo
 * cuatro trabajos. Enseñarlos como cuatro filas no solo afeaba la pantalla: el
 * contador decía que había cuatro proveedores conectados cuando hay uno, que es
 * la clase de mentira que esta pantalla no se puede permitir.
 *
 * Quién es «el mismo proveedor» lo decide el catálogo de @contentos/core, no
 * esta función.
 */

export interface Trabajo {
  /** Para qué sirve aquí: «leer capturas de pantalla». */
  que: string
  disponible: boolean
  motivo?: string
  /**
   * La bolsa de la que descuenta. Varios trabajos pueden compartirla: las
   * neuronas de Cloudflare son las mismas para transcribir y para dibujar.
   */
  bolsa: string
  /** Peticiones que lleva hoy esa bolsa. */
  usadoHoy: number
  /** Tope diario de este trabajo, si lo tiene. */
  limiteDiario: number | null
}

/** Lo que registra cada capa, antes de agrupar. */
export interface Registro extends Trabajo {
  /** El nombre con el que se registró, sea cual sea su caja. */
  nombre: string
  gratis: boolean
}

export interface Proveedor {
  /** El identificador del catálogo; el nombre crudo si no tiene ficha. */
  id: string
  nombre: string
  trabajos: Trabajo[]
  /** Sirve para algo ahora mismo: al menos uno de sus trabajos está listo. */
  disponible: boolean
  motivo?: string
  gratis: boolean
  /** Peticiones de hoy, contando cada bolsa una sola vez. */
  usadoHoy: number
  comoActivar?: string
}

/** Un tope diario con lo que lleva gastado y a qué trabajos cubre. */
export interface Cupo {
  clave: string
  usadoHoy: number
  limiteDiario: number
  trabajos: string[]
}

export function agrupar(
  registros: Registro[],
  comoActivar: Record<string, string> = {},
): Proveedor[] {
  const porId = new Map<string, Proveedor>()
  /** Bolsas ya contadas de cada proveedor: sumar dos veces la misma infla el gasto. */
  const contadas = new Map<string, Set<string>>()

  for (const { nombre, gratis, ...trabajo } of registros) {
    const ficha = fichaDe(nombre)
    const id = ficha?.id ?? nombre

    let p = porId.get(id)
    if (!p) {
      p = {
        id,
        nombre: ficha?.nombre ?? nombre,
        trabajos: [],
        disponible: false,
        gratis: true,
        usadoHoy: 0,
        ...(comoActivar[id] ? { comoActivar: comoActivar[id]! } : {}),
      }
      porId.set(id, p)
      contadas.set(id, new Set())
    }

    p.trabajos.push(trabajo)
    // Cuenta como conectado si algo de lo suyo funciona: que Cloudflare se
    // quede sin neuronas para imágenes no significa que Cloudflare no esté.
    p.disponible ||= trabajo.disponible
    // De pago si alguno de sus caminos cuesta dinero: por ahí se gasta.
    p.gratis &&= gratis

    const bolsas = contadas.get(id)!
    if (!bolsas.has(trabajo.bolsa)) {
      bolsas.add(trabajo.bolsa)
      p.usadoHoy += trabajo.usadoHoy
    }
  }

  // El motivo se pone al final: mientras queda un trabajo por leer no se sabe
  // si el proveedor entero está caído o solo una de sus patas.
  for (const p of porId.values()) {
    if (p.disponible) continue
    const conMotivo = p.trabajos.find((t) => t.motivo)
    if (conMotivo?.motivo) p.motivo = conMotivo.motivo
  }

  return [...porId.values()]
}

/** Los trabajos que sí puede hacer ahora mismo. */
export const trabajosListos = (p: Proveedor) =>
  p.trabajos.filter((t) => t.disponible).map((t) => t.que)

/**
 * Los topes diarios del proveedor, uno por bolsa y tope.
 *
 * No se suman ni se promedian: Cloudflare declara 300 peticiones para
 * transcribir y 40 para dibujar **de la misma bolsa**, porque una imagen
 * consume muchas más neuronas. Mezclar esos dos números daría un tercero que no
 * significa nada.
 */
export function cupos(p: Proveedor): Cupo[] {
  const por = new Map<string, Cupo>()
  for (const t of p.trabajos) {
    if (t.limiteDiario === null) continue
    const clave = `${t.bolsa}|${t.limiteDiario}`
    const previo = por.get(clave)
    if (previo) previo.trabajos.push(t.que)
    else
      por.set(clave, {
        clave,
        usadoHoy: t.usadoHoy,
        limiteDiario: t.limiteDiario,
        trabajos: [t.que],
      })
  }
  return [...por.values()]
}
