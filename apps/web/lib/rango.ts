/**
 * Cómo se resuelve una cabecera `Range` de un solo tramo de bytes.
 *
 * Vive separado de la ruta que la usa (`api/media/[...ruta]`) porque es pura
 * aritmética sobre texto y números: no necesita Postgres, ni Next, ni una
 * firma, para poder probarse. Y hace falta probarla bien, porque un offset
 * corrido un byte no rompe con un error, rompe con un fotograma corrupto que
 * el reproductor a veces ni avisa que ve.
 */

/** Nunca más de esto por respuesta: el límite de 4,5 MB de Vercel, con margen. */
export const TOPE_RANGO_BYTES = 4 * 1024 * 1024

export interface RangoResuelto {
  /** 0-based, inclusive. */
  inicio: number
  /** 0-based, inclusive. */
  fin: number
}

/**
 * `null` — no había `Range`: se sirve todo, como antes de esto.
 * `'invalido'` — hay `Range` pero no se puede cumplir: responde 416.
 * `RangoResuelto` — el tramo a servir, ya recortado a `TOPE_RANGO_BYTES`.
 */
export function resolverRango(
  header: string | null,
  total: number,
): RangoResuelto | 'invalido' | null {
  if (!header) return null
  // Solo se admite un tramo: 'bytes=a-b', 'bytes=a-' o el sufijo 'bytes=-n'.
  // Varios tramos ('bytes=0-10,20-30') existen en el estándar pero ningún
  // <video> los pide; tratarlos como inválidos es más simple que fingir que
  // se sirven y mandar solo el primero.
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m || total <= 0) return 'invalido'
  const [, desdeTxt, hastaTxt] = m
  if (desdeTxt === '' && hastaTxt === '') return 'invalido'

  let inicio: number
  let fin: number
  if (desdeTxt === '') {
    // Sufijo: los últimos N bytes.
    const n = Number(hastaTxt)
    if (!Number.isFinite(n) || n <= 0) return 'invalido'
    inicio = Math.max(0, total - n)
    fin = total - 1
  } else {
    inicio = Number(desdeTxt)
    if (!Number.isInteger(inicio) || inicio < 0 || inicio >= total) return 'invalido'
    if (hastaTxt === '') {
      fin = total - 1
    } else {
      fin = Number(hastaTxt)
      if (!Number.isInteger(fin) || fin < inicio) return 'invalido'
      fin = Math.min(fin, total - 1)
    }
  }

  // El tope de 4 MB manda aunque hayan pedido más: mejor un vídeo que se pide
  // en varios rangos que una función que tarda o revienta la respuesta.
  fin = Math.min(fin, inicio + TOPE_RANGO_BYTES - 1)
  return { inicio, fin }
}
