/**
 * Planificador adaptativo por fuente (ADR-0007).
 *
 * "Cada 10 minutos" no significa ejecutar todo cada 10 minutos. Cada fuente
 * lleva su propia cadencia y un backoff que crece cuando no trae nada nuevo.
 * Una fuente muerta se apaga sola, sin que nadie la revise.
 */

export interface SourceSchedulingState {
  baseIntervalS: number
  backoffLevel: number
  trustTier: number
  consecutiveEmpty: number
}

export interface NextFetchPlan {
  backoffLevel: number
  consecutiveEmpty: number
  nextRunAt: Date
  intervalS: number
}

/**
 * Techo de backoff según confianza en la fuente.
 *
 * Una fuente de alta confianza no se deja de mirar por muchos silencios
 * seguidos: si el boletín oficial no publica en tres días, sigue mereciendo
 * una consulta cada media hora. Una fuente dudosa que además calla, no.
 */
export function maxBackoffLevel(trustTier: number): number {
  if (trustTier <= 1) return 2 // ×4 como mucho
  if (trustTier === 2) return 3 // ×8
  if (trustTier === 3) return 4 // ×16
  if (trustTier === 4) return 5 // ×32
  return 6 // ×64
}

export function planNextFetch(
  state: SourceSchedulingState,
  hadNewContent: boolean,
  now: Date = new Date(),
  random: () => number = Math.random,
): NextFetchPlan {
  const cap = maxBackoffLevel(state.trustTier)
  const backoffLevel = hadNewContent ? 0 : Math.min(state.backoffLevel + 1, cap)
  const consecutiveEmpty = hadNewContent ? 0 : state.consecutiveEmpty + 1

  const intervalS = state.baseIntervalS * 2 ** backoffLevel
  // Jitter del 10%: evita que todas las fuentes se consulten en el mismo
  // segundo y que un fallo común las sincronice en manada.
  const jitterS = Math.round((random() - 0.5) * 0.2 * intervalS)

  return {
    backoffLevel,
    consecutiveEmpty,
    intervalS,
    nextRunAt: new Date(now.getTime() + Math.max(30, intervalS + jitterS) * 1000),
  }
}

/**
 * Tasa de acierto de una fuente: de cada consulta, cuántas trajeron algo nuevo.
 *
 * Es la métrica objetiva para podar fuentes inútiles. Sin ella, la decisión de
 * quitar una fuente se toma por intuición o no se toma nunca.
 */
export function yieldRate(fetchCount: number, yieldCount: number): number {
  if (fetchCount === 0) return 0.5 // sin historial, ni buena ni mala
  return yieldCount / fetchCount
}

/** Fuentes candidatas a desactivar: mucho historial y prácticamente sin acierto. */
export function shouldSuggestDisable(
  fetchCount: number,
  yieldCount: number,
  consecutiveEmpty: number,
): boolean {
  return fetchCount >= 50 && yieldRate(fetchCount, yieldCount) < 0.02 && consecutiveEmpty >= 30
}

/** Normaliza un título para detectar la misma noticia contada por dos sitios. */
export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function palabrasSignificativas(title: string): Set<string> {
  return new Set(
    normalizeTitle(title)
      .split(' ')
      .filter((w) => w.length > 3),
  )
}

/** Similitud de Jaccard sobre palabras significativas. */
export function titleSimilarity(a: string, b: string): number {
  const sa = palabrasSignificativas(a)
  const sb = palabrasSignificativas(b)
  if (sa.size === 0 || sb.size === 0) return 0
  let comunes = 0
  for (const w of sa) if (sb.has(w)) comunes++
  return comunes / (sa.size + sb.size - comunes)
}

/**
 * Coeficiente de solapamiento: cuánto del titular MÁS CORTO está contenido en
 * el otro.
 *
 * Jaccard solo se queda corto en el caso más común de la vida real: dos medios
 * cuentan lo mismo y uno añade coletillas ("Estudio:", "según un informe").
 * Esas palabras extra castigan a Jaccard aunque la noticia sea idéntica.
 */
export function titleContainment(a: string, b: string): number {
  const sa = palabrasSignificativas(a)
  const sb = palabrasSignificativas(b)
  if (sa.size === 0 || sb.size === 0) return 0
  let comunes = 0
  for (const w of sa) if (sb.has(w)) comunes++
  return comunes / Math.min(sa.size, sb.size)
}

/**
 * ¿Son la misma noticia?
 *
 * Dos criterios en OR. Los umbrales están calibrados con un margen amplio: en
 * pruebas con la misma noticia contada por dos medios, Jaccard ronda 0,71 y el
 * solapamiento 0,83; entre noticias distintas ambos caen por debajo de 0,1.
 * Ese hueco es tan grande que el punto exacto de corte no es delicado.
 *
 * Ante la duda se prefiere NO fusionar: un duplicado es ruido, pero una fusión
 * equivocada pierde un hallazgo distinto, y eso no se recupera.
 */
export const UMBRAL_JACCARD = 0.6
export const UMBRAL_SOLAPAMIENTO = 0.8

/** Cifras que aparecen en un titular, normalizadas (1.400 y 1,400 son la misma). */
export function cifrasDe(title: string): Set<string> {
  const encontradas = title.match(/\d[\d.,]*/g) ?? []
  return new Set(
    encontradas
      .map((n) => n.replace(/[.,](?=\d{3}\b)/g, '').replace(/[.,]$/, ''))
      .filter((n) => n.length > 0),
  )
}

export function sameStory(a: string, b: string): boolean {
  // Si ambos titulares llevan cifras y NO son las mismas, no son la misma
  // noticia por muy parecido que suene el resto.
  //
  // Sin esta comprobación, "produce 1.400 litros" y "produce 2.100 litros"
  // se fusionaban como duplicados y una de las dos desaparecía en silencio —
  // borrando precisamente la contradicción que el paso siguiente debe
  // detectar. El texto alrededor de una cifra suele ser idéntico; lo que
  // cambia, y lo que importa, es el número.
  const ca = cifrasDe(a)
  const cb = cifrasDe(b)
  if (ca.size > 0 && cb.size > 0) {
    const compartida = [...ca].some((n) => cb.has(n))
    if (!compartida) return false
  }

  return titleSimilarity(a, b) >= UMBRAL_JACCARD || titleContainment(a, b) >= UMBRAL_SOLAPAMIENTO
}
