/**
 * El reparto del calendario, sin modelo y sin base de datos.
 *
 * Decidir QUÉ DÍA va cada pieza es aritmética: repartir N piezas entre los días
 * que valen, rotar canales y horas, y no poner dos cosas del mismo canal pegadas
 * si se puede evitar. Pedirle eso a un modelo cuesta dinero, tarda, y da un
 * resultado distinto cada vez que se le pregunta lo mismo — que es justo lo que
 * no se quiere de un calendario.
 *
 * El modelo se usa para lo único que no es aritmética: de qué va cada hueco y
 * por qué. Ese reparto entre código y modelo es el de siempre (ADR-0003).
 */

export interface Cadencia {
  /** Piezas por semana. El total del rango se calcula con esto. */
  piecesPerWeek: number
  /** Canales entre los que rotar. El orden es la preferencia. */
  platforms: string[]
  /** Días de la semana que valen: 1 lunes … 7 domingo. Vacío = todos. */
  days: number[]
  /** Horas preferidas en la zona del proyecto. Vacío = sin hora. */
  hours: number[]
}

export interface HuecoCalendario {
  /** `YYYY-MM-DD`. */
  slotOn: string
  hour: number | null
  platform: string
  format: string
}

export const CADENCIA_POR_DEFECTO: Cadencia = {
  piecesPerWeek: 3,
  platforms: ['instagram', 'youtube', 'tiktok'],
  days: [],
  hours: [],
}

/**
 * El formato que cada sitio pide.
 *
 * No es una opinión estética: un vídeo de diez minutos en TikTok y un vertical
 * de treinta segundos en el canal largo de YouTube son la misma pieza puesta
 * donde no va. Se puede forzar otro formato por hueco después; esto es el punto
 * de partida.
 */
export const FORMATO_POR_CANAL: Record<string, string> = {
  youtube: 'long',
  // Carrusel y no reel como formato POR DEFECTO del hueco: sigue siendo lo que
  // el sistema puede hacer de punta a punta sin el carril de vídeo —diseños
  // sobre las fotos de la marca— y lo que más se guarda y se comparte en el
  // muro. Ya hay publicador para el Reel (`InstagramPublisher.publishReel`):
  // cuando el guion trae un vídeo renderizado, `elegirArchivo` (`publish/
  // handlers.ts`) lo elige igual y sale como Reel sin que este formato por
  // defecto tenga que cambiar.
  instagram: 'carousel',
  tiktok: 'short',
  facebook: 'post',
  x: 'post',
  blog: 'post',
}

/**
 * El vocabulario que acepta la base.
 *
 * Son exactamente los `check` de `content_plan_slots` (migración 0015). Están
 * aquí para poder filtrar antes de insertar: un canal que no esté en la lista
 * reventaría la inserción de los treinta huecos por culpa de uno, y el plan
 * entero se perdería por una errata en la cadencia.
 */
export const PLATAFORMAS = Object.keys(FORMATO_POR_CANAL)
export const FORMATOS = ['short', 'long', 'carousel', 'post']

const DIA_MS = 86_400_000

const aFecha = (iso: string) => new Date(`${iso}T00:00:00.000Z`)
const aIso = (d: Date) => d.toISOString().slice(0, 10)

/** 1 lunes … 7 domingo. `getUTCDay()` pone el domingo en 0, que nadie espera. */
export const diaDeLaSemana = (iso: string) => ((aFecha(iso).getUTCDay() + 6) % 7) + 1

/** Suma días a una fecha ISO sin pasar por la zona horaria local. */
export const sumarDias = (iso: string, dias: number) =>
  aIso(new Date(aFecha(iso).getTime() + dias * DIA_MS))

export function normalizarCadencia(bruto: unknown): Cadencia {
  const c = (bruto ?? {}) as Record<string, unknown>
  const lista = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0) : []
  const numeros = (v: unknown, min: number, max: number) =>
    Array.isArray(v)
      ? [
          ...new Set(
            v.filter(
              (x): x is number =>
                typeof x === 'number' && Number.isInteger(x) && x >= min && x <= max,
            ),
          ),
        ]
      : []

  const porSemana =
    typeof c['piecesPerWeek'] === 'number' && c['piecesPerWeek'] > 0
      ? Math.min(Math.round(c['piecesPerWeek']), 21)
      : CADENCIA_POR_DEFECTO.piecesPerWeek
  const canales = lista(c['platforms'])

  return {
    piecesPerWeek: porSemana,
    platforms: canales.length > 0 ? canales : [...CADENCIA_POR_DEFECTO.platforms],
    days: numeros(c['days'], 1, 7).sort((a, b) => a - b),
    hours: numeros(c['hours'], 0, 23).sort((a, b) => a - b),
  }
}

/**
 * Los huecos de un rango, repartidos.
 *
 * Reparto por posición y no «cada X días»: con 3 piezas por semana en 30 días
 * salen 13, y 30/13 no es un número entero de días. Redondear el paso acumula
 * error y deja la última semana vacía; repartir por posición deja los huecos
 * igual de separados de punta a punta.
 */
export function calendario(desde: string, dias: number, cad: Cadencia): HuecoCalendario[] {
  if (dias <= 0 || cad.platforms.length === 0) return []

  const fechas: string[] = []
  for (let i = 0; i < dias; i++) {
    const iso = sumarDias(desde, i)
    if (cad.days.length === 0 || cad.days.includes(diaDeLaSemana(iso))) fechas.push(iso)
  }
  if (fechas.length === 0) return []

  const total = Math.max(1, Math.round((cad.piecesPerWeek * dias) / 7))

  const huecos: HuecoCalendario[] = []
  for (let i = 0; i < total; i++) {
    // Con más piezas que días válidos, la segunda vuelta cae en los mismos días:
    // es lo que se pidió, dos publicaciones ese día, y no una semana comprimida.
    const fecha = fechas[Math.floor((i * fechas.length) / total) % fechas.length]!
    const platform = cad.platforms[i % cad.platforms.length]!
    huecos.push({
      slotOn: fecha,
      hour: cad.hours.length > 0 ? cad.hours[i % cad.hours.length]! : null,
      platform,
      format: FORMATO_POR_CANAL[platform] ?? 'short',
    })
  }
  return huecos
}
