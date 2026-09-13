/**
 * Cómo una conclusión medida cambia el plan. Sin modelo y sin base de datos.
 *
 * Aquí vive la única decisión delicada de todo el ciclo de aprendizaje: qué
 * hacer cuando el análisis dice «instagram rinde un 40% más que el resto».
 *
 * La respuesta NO es «pon todo en Instagram», y la razón no es prudencia
 * genérica:
 *
 * 1 · Una conclusión sacada de ocho publicaciones es una tendencia, no una ley.
 *     Apostar los veinte huecos que quedan a una señal con esa muestra es
 *     sobreajustar.
 * 2 · Y sobre todo: el análisis compara GRUPOS. Si el plan se colapsa sobre el
 *     ganador, el mes que viene habrá un solo grupo, `compararGrupos` exigirá
 *     dos y devolverá `null` para siempre. El sistema dejaría de aprender
 *     justo por haber aprendido una vez.
 *
 * Así que cada conclusión mueve LA MITAD de los huecos que no la cumplen,
 * empezando por los más lejanos —los cercanos ya se están cocinando— y deja la
 * otra mitad como grupo de comparación para la siguiente vuelta.
 */

import { FORMATOS, FORMATO_POR_CANAL, PLATAFORMAS, diaDeLaSemana, sumarDias } from './calendario'

export interface HuecoPendiente {
  id: string
  /** `YYYY-MM-DD`. */
  slotOn: string
  hour: number | null
  platform: string
  format: string
}

/** Una fila de `learnings` que todavía no se ha llevado al plan. */
export interface Conclusion {
  id: string
  kind: string
  statement: string
  /** La etiqueta ganadora: «instagram», «por la mañana», «martes», «short»… */
  mejor: string
}

export interface Cambio {
  slotId: string
  campo: 'platform' | 'format' | 'hour' | 'slotOn'
  de: string
  a: string
  /** El id de la conclusión que lo justifica. */
  porLearning: string
}

export interface Adaptacion {
  cambios: Cambio[]
  /** Conclusiones que el plan ya recoge, o que acaban de cambiarlo. */
  aplicadas: string[]
  /** Conclusiones sobre algo que un hueco no guarda (el gancho, la duración…). */
  inaplicables: string[]
}

export interface Rango {
  desde: string
  hasta: string
}

/**
 * La hora que representa cada franja.
 *
 * `franja()` convierte hora → franja y esto hace el camino de vuelta, que no es
 * una función inversa exacta —«por la tarde» son seis horas— sino un
 * representante. Se elige el centro de cada tramo. La prueba comprueba que
 * `franja(HORA_DE_FRANJA[f]) === f` para todas: si alguien mueve los cortes de
 * `franja`, el test se rompe aquí en vez de dejar el plan programando a una hora
 * que contradice la conclusión que lo cambió.
 */
export const HORA_DE_FRANJA: Record<string, number> = {
  'de madrugada': 3,
  'por la mañana': 9,
  'a mediodía': 13,
  'por la tarde': 17,
  'por la noche': 21,
}

/** 1 lunes … 7 domingo, como `diaDeLaSemana`. Los nombres son los de `analisis.ts`. */
export const DIA_POR_NOMBRE: Record<string, number> = {
  lunes: 1,
  martes: 2,
  miércoles: 3,
  jueves: 4,
  viernes: 5,
  sábado: 6,
  domingo: 7,
}

type CambioBase = Omit<Cambio, 'porLearning'>

interface Accion {
  /** ¿Este hueco contradice la conclusión? */
  disconforme(h: HuecoPendiente): boolean
  /** Cambia el hueco en sitio y devuelve lo que cambió. Vacío si no pudo. */
  aplicar(h: HuecoPendiente, rango: Rango): CambioBase[]
}

/**
 * Qué hacer con una conclusión, o nada si no habla de lo que un hueco guarda.
 *
 * Las conclusiones sobre el gancho o la duración son útiles —se leen en el
 * panel— pero un hueco del calendario no tiene gancho: decir que son
 * inaplicables es más honesto que fingir un cambio.
 */
function interpretar(c: Conclusion): Accion | null {
  const mejor = c.mejor.trim().toLowerCase()

  if (c.kind === 'plataforma' && PLATAFORMAS.includes(mejor)) {
    return {
      disconforme: (h) => h.platform !== mejor,
      aplicar: (h) => {
        const cambios: CambioBase[] = [
          { slotId: h.id, campo: 'platform', de: h.platform, a: mejor },
        ]
        // El formato sigue al canal: un vertical de treinta segundos en el canal
        // largo de YouTube es la misma pieza puesta donde no va.
        const formato = FORMATO_POR_CANAL[mejor]
        if (formato && formato !== h.format) {
          cambios.push({ slotId: h.id, campo: 'format', de: h.format, a: formato })
          h.format = formato
        }
        h.platform = mejor
        return cambios
      },
    }
  }

  if (c.kind === 'formato' && FORMATOS.includes(mejor)) {
    return {
      disconforme: (h) => h.format !== mejor,
      aplicar: (h) => {
        const cambio: CambioBase = { slotId: h.id, campo: 'format', de: h.format, a: mejor }
        h.format = mejor
        return [cambio]
      },
    }
  }

  if (c.kind === 'horario') {
    const hora = HORA_DE_FRANJA[mejor]
    if (hora !== undefined) {
      return {
        disconforme: (h) => h.hour !== hora,
        aplicar: (h) => {
          const cambio: CambioBase = {
            slotId: h.id,
            campo: 'hour',
            de: h.hour === null ? 'sin hora' : String(h.hour),
            a: String(hora),
          }
          h.hour = hora
          return [cambio]
        },
      }
    }

    const dia = DIA_POR_NOMBRE[mejor]
    if (dia !== undefined) {
      return {
        disconforme: (h) => diaDeLaSemana(h.slotOn) !== dia,
        aplicar: (h, rango) => {
          const destino = moverAlDia(h.slotOn, dia, rango)
          if (!destino) return []
          const cambio: CambioBase = { slotId: h.id, campo: 'slotOn', de: h.slotOn, a: destino }
          h.slotOn = destino
          return [cambio]
        },
      }
    }
  }

  return null
}

/**
 * El día de la semana pedido más cercano, sin salirse del rango.
 *
 * Hacia delante primero: adelantar una pieza es meterle prisa a algo que quizá
 * ya se está preparando. Si el salto hacia delante se pasa del final del plan,
 * se prueba el de la semana anterior; si tampoco cabe, el hueco se queda donde
 * está y la conclusión se aplica en los demás.
 */
export function moverAlDia(slotOn: string, dia: number, rango: Rango): string | null {
  const adelante = (dia - diaDeLaSemana(slotOn) + 7) % 7
  if (adelante === 0) return null
  for (const candidato of [sumarDias(slotOn, adelante), sumarDias(slotOn, adelante - 7)]) {
    if (candidato >= rango.desde && candidato <= rango.hasta) return candidato
  }
  return null
}

export function adaptar(
  pendientes: readonly HuecoPendiente[],
  conclusiones: readonly Conclusion[],
  rango: Rango,
): Adaptacion {
  // Copia mutable: las conclusiones se aplican en orden y cada una ve el plan
  // como lo dejó la anterior. Si no, dos conclusiones podrían reclamar el mismo
  // hueco y la segunda pisaría el cambio de la primera sin saberlo.
  const estado: HuecoPendiente[] = pendientes.map((h) => ({ ...h }))
  const cambios: Cambio[] = []
  const aplicadas: string[] = []
  const inaplicables: string[] = []

  for (const c of conclusiones) {
    const accion = interpretar(c)
    if (!accion) {
      inaplicables.push(c.id)
      continue
    }

    const candidatos = estado.filter((h) => accion.disconforme(h))
    // El plan ya hace lo que la conclusión pide. Está aplicada: dejarla
    // pendiente la traería de vuelta en cada ciclo para no cambiar nada.
    if (candidatos.length === 0) {
      aplicadas.push(c.id)
      continue
    }

    // Los más lejanos primero. Lo de esta semana ya está en marcha.
    const elegidos = [...candidatos]
      .sort((a, b) => (a.slotOn < b.slotOn ? 1 : a.slotOn > b.slotOn ? -1 : 0))
      .slice(0, Math.ceil(candidatos.length / 2))

    let tocados = 0
    for (const h of elegidos) {
      for (const cambio of accion.aplicar(h, rango)) {
        cambios.push({ ...cambio, porLearning: c.id })
        tocados++
      }
    }
    if (tocados > 0) aplicadas.push(c.id)
    else inaplicables.push(c.id)
  }

  return { cambios, aplicadas, inaplicables }
}
