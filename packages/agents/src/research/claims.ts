/**
 * Extracción de afirmaciones y detección de contradicciones.
 *
 * El documento maestro pedía distinguir HECHO, OPINIÓN, INFERENCIA y
 * PREDICCIÓN, y detectar información contradictoria. Esto último se quedó
 * pendiente porque parecía necesitar un modelo de lenguaje.
 *
 * No lo necesita para el caso que más daño hace: **las cifras que no cuadran**.
 * "Una vaca produce 1.400 litros al año" contra "una vaca produce 2.100 litros
 * al año" es la contradicción típica de la investigación, la más fácil de
 * publicar sin darse cuenta y la más barata de detectar — con expresiones
 * regulares y cero tokens.
 *
 * El extractor por modelo llegará cuando haya proveedor; este funciona hoy.
 */

export interface NumericClaim {
  /** Términos significativos del contexto, normalizados y ordenados. */
  subject: string
  /** Relación encontrada ("produce", "cuesta"…) o `valor` si no hay verbo. */
  predicate: string
  value: number
  /** Unidad normalizada en singular y sin acentos. */
  unit: string
  /** Fragmento original, para poder mostrar de dónde salió. */
  raw: string
}

const VACIAS = new Set([
  'para',
  'como',
  'este',
  'esta',
  'estos',
  'estas',
  'pero',
  'porque',
  'cuando',
  'donde',
  'desde',
  'hasta',
  'entre',
  'sobre',
  'tras',
  'ante',
  'bajo',
  'cada',
  'todo',
  'toda',
  'todos',
  'todas',
  'otro',
  'otra',
  'otros',
  'otras',
  'mismo',
  'misma',
  'muy',
  'mas',
  'menos',
  'solo',
  'solo',
  'tambien',
  'segun',
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'have',
  'has',
  'are',
  'was',
  'were',
  'will',
  'can',
  'could',
  'would',
  'their',
  'they',
  'than',
  'then',
  'been',
  'into',
  'more',
  'most',
  'some',
  'such',
  'only',
  'other',
  'about',
  'after',
  'over',
  'new',
  'study',
  'estudio',
  'articulo',
  'noticia',
])

export function normalizar(texto: string): string {
  return texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s%]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Normaliza una unidad a su forma canónica.
 *
 * Sin esto, "litros" y "litro" serían unidades distintas y dos cifras
 * contradictorias no se detectarían por una simple `s` final.
 */
export function normalizarUnidad(u: string): string {
  const base = normalizar(u).replace(/s$/, '')
  const equivalencias: Record<string, string> = {
    litro: 'litro',
    l: 'litro',
    lt: 'litro',
    kilo: 'kg',
    kilogramo: 'kg',
    kg: 'kg',
    gramo: 'g',
    g: 'g',
    tonelada: 't',
    t: 't',
    metro: 'm',
    m: 'm',
    km: 'km',
    kilometro: 'km',
    ano: 'año',
    year: 'año',
    years: 'año',
    dia: 'dia',
    day: 'dia',
    hora: 'hora',
    hour: 'hora',
    h: 'hora',
    euro: 'eur',
    dolar: 'usd',
    dollar: 'usd',
    '%': 'pct',
    porciento: 'pct',
    percent: 'pct',
    grado: 'grado',
    degree: 'grado',
    especie: 'especie',
    species: 'especie',
    millon: 'millon',
    million: 'millon',
    liter: 'litro',
    liters: 'litro',
    litre: 'litro',
    litres: 'litro',
    foot: 'pie',
    feet: 'pie',
    pie: 'pie',
    meter: 'm',
    meters: 'm',
    metre: 'm',
    metres: 'm',
  }
  return equivalencias[base] ?? base
}

/**
 * Interpreta un número escrito en formato español o inglés.
 *
 * "1.400" son mil cuatrocientos en español y uno coma cuatro en inglés. La
 * heurística: si el separador deja exactamente 3 dígitos detrás, es de
 * millares; si no, es decimal.
 */
export function parseNumero(texto: string): number | null {
  const limpio = texto.replace(/\s/g, '')
  const m = /^(\d{1,3}(?:[.,]\d{3})+|\d+)(?:[.,](\d+))?$/.exec(limpio)
  if (!m) return null

  const entero = m[1]!
  const decimal = m[2]

  // Con varios separadores solo pueden ser millares.
  const separadores = (entero.match(/[.,]/g) ?? []).length
  if (separadores > 0) {
    const sinSeparadores = entero.replace(/[.,]/g, '')
    const valor = Number(sinSeparadores + (decimal ? '.' + decimal : ''))
    return Number.isFinite(valor) ? valor : null
  }
  const valor = Number(entero + (decimal ? '.' + decimal : ''))
  return Number.isFinite(valor) ? valor : null
}

const VERBOS = [
  'produce',
  'producen',
  'genera',
  'generan',
  'cuesta',
  'cuestan',
  'alcanza',
  'alcanzan',
  'mide',
  'miden',
  'pesa',
  'pesan',
  'dura',
  'duran',
  'consume',
  'consumen',
  'emite',
  'emiten',
  'sube',
  'baja',
  'crece',
  'aumenta',
  'reduce',
  'representa',
  'supera',
  'tiene',
  'tienen',
  'contiene',
  'contienen',
  'produces',
  'costs',
  'measures',
  'weighs',
  'lasts',
  'consumes',
  'emits',
  'reaches',
  'contains',
  'has',
]

// El guion entre cifra y unidad es habitual en inglés ("23-foot"), así que
// cuenta como separador igual que el espacio.
const NUM_UNIDAD =
  /(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)[\s-]*(%|[a-záéíóúñ]{1,12})?/gi

/**
 * Extrae afirmaciones numéricas de un texto.
 *
 * Deliberadamente conservador: prefiere no extraer a extraer mal. Una
 * contradicción falsa cuesta más credibilidad que una contradicción no
 * detectada, porque obliga a revisar a mano algo que estaba bien.
 */
export function extractNumericClaims(title: string, body?: string | null): NumericClaim[] {
  const texto = [title, body ?? ''].join('. ')
  const claims: NumericClaim[] = []
  const vistos = new Set<string>()

  // El separador de frases NO puede partir por cualquier punto: "1.400" se
  // rompería en "1" y "400", y la cifra saldría mal. Solo se corta cuando la
  // puntuación va seguida de espacio o de salto de línea.
  for (const frase of texto.split(/(?<=[.!?;])\s+|\n+/)) {
    if (frase.trim().length < 10) continue
    const normalizada = normalizar(frase)

    const palabras = normalizada
      .split(' ')
      .filter((p) => p.length > 3 && !VACIAS.has(p) && !/^\d/.test(p))
    if (palabras.length === 0) continue

    const verbo = palabras.find((p) => VERBOS.includes(p)) ?? 'valor'
    // Sujeto = términos significativos, ordenados para que el orden de las
    // palabras no genere sujetos distintos para la misma idea.
    const subject = [...new Set(palabras.filter((p) => p !== verbo))].sort().slice(0, 6).join(' ')
    if (subject.length === 0) continue

    NUM_UNIDAD.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = NUM_UNIDAD.exec(frase)) !== null) {
      const value = parseNumero(m[1]!)
      if (value === null) continue
      // Los números sueltos y pequeños son ruido (años, numeraciones, "2 de 3").
      if (!m[2] && value < 1000) continue

      const unit = m[2] ? normalizarUnidad(m[2]) : 'sin_unidad'
      if (unit.length > 0 && VACIAS.has(unit)) continue

      const clave = `${subject}|${unit}|${value}`
      if (vistos.has(clave)) continue
      vistos.add(clave)

      claims.push({
        subject,
        predicate: verbo,
        value,
        unit,
        raw: frase.trim().slice(0, 200),
      })
    }
  }

  return claims
}

export interface Conflicto {
  nuevo: NumericClaim
  existente: NumericClaim
  /** Diferencia relativa entre ambos valores, 0..1+. */
  divergencia: number
}

/** Cuánto se solapan dos sujetos, por palabras compartidas. */
function solapamientoSujeto(a: string, b: string): number {
  const sa = new Set(a.split(' ').filter(Boolean))
  const sb = new Set(b.split(' ').filter(Boolean))
  if (sa.size === 0 || sb.size === 0) return 0
  let comunes = 0
  for (const w of sa) if (sb.has(w)) comunes++
  return comunes / Math.min(sa.size, sb.size)
}

export const UMBRAL_SUJETO = 0.6
/** Por debajo de esto son redondeos o mediciones distintas, no contradicciones. */
export const UMBRAL_DIVERGENCIA = 0.15

/**
 * Busca cifras incompatibles: mismo sujeto, misma unidad, valores distintos.
 *
 * El umbral de divergencia importa: "1.400 litros" y "1.450 litros" no son una
 * contradicción, son dos redondeos. Marcarlos generaría ruido que acabaría con
 * que nadie mire los avisos.
 */
export function findConflicts(
  nuevo: NumericClaim,
  existentes: readonly NumericClaim[],
): Conflicto[] {
  const conflictos: Conflicto[] = []
  for (const existente of existentes) {
    if (existente.unit !== nuevo.unit) continue
    if (nuevo.unit === 'sin_unidad') continue
    if (solapamientoSujeto(nuevo.subject, existente.subject) < UMBRAL_SUJETO) continue

    const mayor = Math.max(Math.abs(nuevo.value), Math.abs(existente.value))
    if (mayor === 0) continue
    const divergencia = Math.abs(nuevo.value - existente.value) / mayor
    if (divergencia < UMBRAL_DIVERGENCIA) continue

    conflictos.push({ nuevo, existente, divergencia })
  }
  return conflictos
}
