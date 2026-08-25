/**
 * Aprender de resultados reales, sin inventar.
 *
 * Todo lo de este fichero es puro: entran muestras, salen conclusiones. Sin
 * base de datos, sin red y sin modelo. Que no haya modelo es deliberado —
 * pedirle a un LLM «¿qué has aprendido de estas publicaciones?» produce siempre
 * una respuesta convincente, incluso cuando los datos no sostienen ninguna. Un
 * sistema que cambia su estrategia por eso es peor que uno que no aprende.
 *
 * Así que la lógica es estadística y, sobre todo, **sabe decir que no sabe**.
 * Tres umbrales que hay que superar para que salga una conclusión:
 *
 * 1. **Muestra total mínima.** Con cinco publicaciones no hay nada que
 *    aprender por mucho que la diferencia parezca grande.
 * 2. **Mínimo por grupo.** Comparar «los martes» contra «el resto» cuando solo
 *    hay un martes es comparar una anécdota contra una media.
 * 3. **La diferencia tiene que superar al ruido.** Un 10% arriba con datos que
 *    varían un 80% entre sí no es una señal, es azar con buena prensa.
 */

export interface Muestra {
  publicationId: string
  plataforma: string
  /** Hora local de publicación, 0-23. */
  hora: number
  /** 0 = domingo. */
  diaSemana: number
  largoGancho: number
  duracionS: number | null
  temas: string[]
  etiquetas: string[]
  /** La métrica que se optimiza, en bruto. Se normaliza por plataforma. */
  bruto: number
}

export interface Grupo {
  etiqueta: string
  n: number
  media: number
}

export interface Hallazgo {
  kind: 'hook' | 'tema' | 'formato' | 'horario' | 'duracion' | 'plataforma' | 'etiquetas' | 'otro'
  statement: string
  grupos: Grupo[]
  mejor: string
  /** Cuánto mejor que el resto, en tanto por uno. */
  mejora: number
  muestra: number
  confianza: number
}

/** Con menos de esto no se dice nada, pase lo que pase. */
export const MIN_MUESTRA = 8
/** Un grupo con menos de esto no cuenta como grupo. */
export const MIN_POR_GRUPO = 3
/** Por debajo de esta mejora relativa, no merece la pena cambiar nada. */
export const MIN_MEJORA = 0.25

export function mediana(xs: readonly number[]): number {
  if (xs.length === 0) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 === 0 ? ((s[m - 1] ?? 0) + (s[m] ?? 0)) / 2 : (s[m] ?? 0)
}

export function media(xs: readonly number[]): number {
  return xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length
}

export function desviacion(xs: readonly number[]): number {
  if (xs.length < 2) return 0
  const m = media(xs)
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1))
}

/**
 * Normaliza el rendimiento DENTRO de cada plataforma.
 *
 * Mil visitas en TikTok y mil en YouTube no significan lo mismo. Sin
 * normalizar, cualquier análisis acabaría descubriendo que «la plataforma con
 * más alcance funciona mejor», que no es un aprendizaje: es la definición de
 * alcance.
 */
export function normalizarPorPlataforma(muestras: readonly Muestra[]): Map<string, number> {
  const porPlataforma = new Map<string, number[]>()
  for (const m of muestras) {
    porPlataforma.set(m.plataforma, [...(porPlataforma.get(m.plataforma) ?? []), m.bruto])
  }
  const medianas = new Map<string, number>()
  for (const [p, xs] of porPlataforma) medianas.set(p, mediana(xs))

  const salida = new Map<string, number>()
  for (const m of muestras) {
    const base = medianas.get(m.plataforma) ?? 0
    // Mediana cero significa que esa plataforma no tiene datos utilizables.
    // Se deja en 1 (neutro) en vez de dividir por cero o descartar la fila.
    salida.set(m.publicationId, base > 0 ? m.bruto / base : 1)
  }
  return salida
}

/**
 * Compara grupos y devuelve un hallazgo solo si de verdad hay uno.
 *
 * `agrupar` devuelve las etiquetas de una muestra; puede devolver varias (una
 * publicación tiene varios temas) o ninguna (esa muestra no participa).
 */
export function compararGrupos(
  muestras: readonly Muestra[],
  kind: Hallazgo['kind'],
  agrupar: (m: Muestra) => string[],
  frase: (mejor: string, mejora: number) => string,
): Hallazgo | null {
  if (muestras.length < MIN_MUESTRA) return null

  const rendimiento = normalizarPorPlataforma(muestras)
  const porEtiqueta = new Map<string, number[]>()
  for (const m of muestras) {
    const r = rendimiento.get(m.publicationId) ?? 1
    for (const et of agrupar(m)) {
      porEtiqueta.set(et, [...(porEtiqueta.get(et) ?? []), r])
    }
  }

  const grupos: Grupo[] = [...porEtiqueta.entries()]
    .filter(([, xs]) => xs.length >= MIN_POR_GRUPO)
    .map(([etiqueta, xs]) => ({ etiqueta, n: xs.length, media: media(xs) }))
    .sort((a, b) => b.media - a.media)

  // Hace falta ALGO contra lo que comparar. Un solo grupo válido no dice si es
  // bueno, solo que existe.
  if (grupos.length < 2) return null

  const mejor = grupos[0]!
  const resto = grupos.slice(1)
  const mediaResto = media(resto.flatMap((g) => Array<number>(g.n).fill(g.media)))
  if (mediaResto <= 0) return null

  const mejora = mejor.media / mediaResto - 1
  if (mejora < MIN_MEJORA) return null

  // El ruido: si la diferencia cabe dentro de lo que varían los propios datos,
  // no es una señal. Se usa el error estándar del grupo ganador porque es el
  // que tiene menos muestra y por tanto el más fácil de que salga alto por azar.
  //
  // El listón son DOS errores estándar, no uno. Uno solo es ~68% de confianza,
  // y eso es demasiado poco para justificar que un proyecto cambie cómo
  // trabaja: de cada tres conclusiones, una sería casualidad. Dos errores
  // ronda el 95%, que es el listón habitual para afirmar algo.
  const valoresMejor = porEtiqueta.get(mejor.etiqueta) ?? []
  const error = desviacion(valoresMejor) / Math.sqrt(Math.max(1, valoresMejor.length))
  if (mejor.media - 2 * error <= mediaResto) return null

  // La confianza sube con la muestra y con lo separada que esté la diferencia
  // del ruido. Se acota a 0,9: esto no es un experimento controlado y decir
  // 0,99 sería fingir un rigor que no hay.
  const holgura = error > 0 ? (mejor.media - mediaResto) / error : 3
  const confianza = Math.min(
    0.9,
    0.3 + Math.min(0.3, muestras.length / 100) + Math.min(0.3, holgura / 10),
  )

  return {
    kind,
    statement: frase(mejor.etiqueta, mejora),
    grupos,
    mejor: mejor.etiqueta,
    mejora: Number(mejora.toFixed(3)),
    muestra: muestras.length,
    confianza: Number(confianza.toFixed(2)),
  }
}

const pct = (x: number) => `${Math.round(x * 100)}%`

/** Tramos de longitud de gancho, en palabras humanas. */
export function tramoGancho(largo: number): string {
  if (largo <= 40) return 'ganchos muy cortos (menos de 40 caracteres)'
  if (largo <= 70) return 'ganchos cortos (40-70)'
  if (largo <= 110) return 'ganchos medios (70-110)'
  return 'ganchos largos (más de 110)'
}

export function tramoDuracion(s: number): string {
  if (s <= 20) return 'piezas de menos de 20 segundos'
  if (s <= 45) return 'piezas de 20 a 45 segundos'
  if (s <= 90) return 'piezas de 45 a 90 segundos'
  return 'piezas de más de 90 segundos'
}

export function franja(hora: number): string {
  if (hora < 6) return 'de madrugada'
  if (hora < 12) return 'por la mañana'
  if (hora < 15) return 'a mediodía'
  if (hora < 20) return 'por la tarde'
  return 'por la noche'
}

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']

/**
 * Todos los análisis, de una pasada.
 *
 * El orden importa poco; lo que importa es que cada uno puede devolver `null`
 * sin que eso rompa nada. Lo normal al principio es que devuelvan todos `null`,
 * y eso es la respuesta correcta: todavía no hay nada que aprender.
 */
export function analizar(muestras: readonly Muestra[]): Hallazgo[] {
  const hallazgos: (Hallazgo | null)[] = [
    compararGrupos(
      muestras,
      'plataforma',
      (m) => [m.plataforma],
      (mejor, mejora) => `${mejor} rinde un ${pct(mejora)} más que el resto de plataformas`,
    ),
    compararGrupos(
      muestras,
      'hook',
      (m) => [tramoGancho(m.largoGancho)],
      (mejor, mejora) => `Los ${mejor} funcionan un ${pct(mejora)} mejor`,
    ),
    compararGrupos(
      muestras,
      'duracion',
      (m) => (m.duracionS ? [tramoDuracion(m.duracionS)] : []),
      (mejor, mejora) => `Las ${mejor} rinden un ${pct(mejora)} más`,
    ),
    compararGrupos(
      muestras,
      'horario',
      (m) => [franja(m.hora)],
      (mejor, mejora) => `Publicar ${mejor} da un ${pct(mejora)} más de alcance`,
    ),
    compararGrupos(
      muestras,
      'horario',
      (m) => [DIAS[m.diaSemana] ?? 'otro'],
      (mejor, mejora) => `Los ${mejor} rinden un ${pct(mejora)} más que los demás días`,
    ),
    compararGrupos(
      muestras,
      'tema',
      (m) => m.temas.slice(0, 5),
      (mejor, mejora) => `El tema "${mejor}" rinde un ${pct(mejora)} más que la media`,
    ),
    compararGrupos(
      muestras,
      'etiquetas',
      (m) => m.etiquetas.slice(0, 6),
      (mejor, mejora) => `La etiqueta ${mejor} acompaña a piezas que rinden un ${pct(mejora)} más`,
    ),
  ]

  return hallazgos.filter((h): h is Hallazgo => h !== null)
}

/** Por qué todavía no se puede aprender nada, dicho para un humano. */
export function porQueNoAun(muestras: readonly Muestra[]): string | null {
  if (muestras.length === 0) {
    return 'Todavía no hay ninguna publicación con métricas recogidas.'
  }
  if (muestras.length < MIN_MUESTRA) {
    const faltan = MIN_MUESTRA - muestras.length
    return (
      `Hay ${muestras.length} ${muestras.length === 1 ? 'publicación medida' : 'publicaciones medidas'}. ` +
      `Con menos de ${MIN_MUESTRA} cualquier conclusión sería azar: faltan ${faltan}.`
    )
  }
  return null
}
