import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { AVISO_HORA, horaDelHueco } from './formato'

/**
 * La hora del plan, dicha sin prometer nada.
 *
 * `content_plan_slots.hour` se escribe, se ordena por ella y se enseña, pero
 * NADIE la convierte en un instante: no hay columna con la zona horaria del
 * proyecto y nadie rellena el `scheduledFor` del envío. La pantalla decía
 * «09:00» y el motor publicaba cuando llegaba la aprobación.
 *
 * No publicaba a destiempo —eso nunca pasó—, pero la pantalla prometía algo que
 * el motor no hace, que para quien mira es lo mismo. Desde el 26/09/2026 la hora
 * SÍ se honra (`publications.scheduled_for` en la zona del proyecto), así que ya
 * puede decirse como hora de salida; lo que sigue fijado es que nunca vaya a
 * secas, que el aviso recuerde que la aprobación también cuenta, y que los dos
 * sitios que la enseñan pasen por aquí en vez de formatearla a mano otra vez.
 */

const AQUI = dirname(fileURLToPath(import.meta.url))

describe('la hora de un hueco', () => {
  it('se dice como la hora de salida que ya es', () => {
    expect(horaDelHueco(9)).toBe('sale a las 09:00')
  })

  it('rellena con cero y aguanta los dos extremos del día', () => {
    expect(horaDelHueco(0)).toBe('sale a las 00:00')
    expect(horaDelHueco(23)).toBe('sale a las 23:00')
  })

  it('un hueco sin hora lo dice, en vez de enseñar un hueco vacío', () => {
    expect(horaDelHueco(null)).toBe('sin hora')
  })

  /**
   * Lo que de verdad falló: un «09:00» solo. Cualquier forma futura de esta
   * función vale mientras la hora venga acompañada de la palabra que la
   * explica qué significa.
   */
  it('nunca devuelve una hora a secas', () => {
    for (const h of [0, 7, 12, 23]) {
      expect(horaDelHueco(h)).not.toMatch(/^\d{2}:\d{2}$/)
      expect(horaDelHueco(h)).toContain('sale a las')
    }
  })

  it('el aviso dice quién ejecuta de verdad', () => {
    expect(AVISO_HORA).toContain('apruebas')
  })
})

/**
 * Guardarraíl: el formato vive en un solo sitio.
 *
 * Los dos únicos sitios que enseñan la hora de un hueco. Si mañana alguien
 * vuelve a escribir `String(h.hour).padStart(...)` en una pantalla, la promesa
 * vuelve sin que nadie se entere: el resto de la pantalla seguiría correcto.
 */
const ENSENAN_LA_HORA = [
  join(AQUI, '..', 'app', 'projects', '[slug]', 'calendario', 'page.tsx'),
  join(AQUI, 'gino.ts'),
]

describe('nadie formatea la hora por su cuenta', () => {
  it.each(ENSENAN_LA_HORA)('%s pasa por horaDelHueco', (fichero) => {
    const texto = readFileSync(fichero, 'utf8')
    expect(texto).toContain('horaDelHueco')
    expect(texto).not.toContain(`padStart(2, '0')}:00`)
  })
})
