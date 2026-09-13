import { describe, expect, it } from 'vitest'
import { agrupar, cupos, trabajosListos, type Registro } from './agrupar'

/**
 * La regresión que estas pruebas impiden tiene fecha: hasta el 12/09/2026 la
 * pantalla de Configuración enseñaba el proveedor de Google cuatro veces y
 * contaba cuatro proveedores conectados donde hay una sola cuenta.
 */

const reg = (nombre: string, que: string, extra: Partial<Registro> = {}): Registro => ({
  nombre,
  que,
  disponible: true,
  gratis: true,
  bolsa: nombre,
  usadoHoy: 0,
  limiteDiario: null,
  ...extra,
})

describe('agrupar proveedores', () => {
  it('los cuatro nombres de Google son un solo proveedor', () => {
    const r = agrupar([
      reg('google-ai-studio', 'escribir y clasificar'),
      reg('gemini', 'entender vídeo e imágenes'),
      reg('gemini-ocr', 'leer texto de imágenes'),
      reg('Gemini', 'leer capturas de pantalla'),
    ])
    expect(r).toHaveLength(1)
    expect(r[0]!.id).toBe('gemini')
    expect(r[0]!.nombre).toBe('Google AI Studio (Gemini)')
    expect(r[0]!.trabajos).toHaveLength(4)
  })

  it('cuenta proveedores, no registros', () => {
    const r = agrupar([
      reg('google-ai-studio', 'escribir'),
      reg('gemini', 'entender imágenes'),
      reg('cloudflare-whisper', 'transcribir'),
      reg('cloudflare-flux', 'generar imágenes'),
      reg('Cloudflare', 'leer capturas'),
      reg('groq', 'escribir'),
    ])
    expect(r.map((p) => p.id)).toEqual(['gemini', 'cloudflare', 'groq'])
  })

  it('una bolsa compartida se cuenta una vez, no una por trabajo', () => {
    const [cf] = agrupar([
      reg('cloudflare-whisper', 'transcribir', {
        bolsa: 'cloudflare',
        usadoHoy: 200,
        limiteDiario: 300,
      }),
      reg('cloudflare-flux', 'generar imágenes', {
        bolsa: 'cloudflare',
        usadoHoy: 200,
        limiteDiario: 40,
      }),
    ])
    expect(cf!.usadoHoy).toBe(200)
  })

  it('bolsas distintas del mismo proveedor sí se suman', () => {
    const [g] = agrupar([
      reg('google-ai-studio', 'escribir', { bolsa: 'google-ai-studio', usadoHoy: 7 }),
      reg('gemini', 'entender imágenes', { bolsa: 'gemini', usadoHoy: 12 }),
      reg('gemini-ocr', 'leer texto', { bolsa: 'gemini', usadoHoy: 12 }),
    ])
    expect(g!.usadoHoy).toBe(19)
  })

  it('los dos topes de Cloudflare se enseñan aparte, no sumados', () => {
    const [cf] = agrupar([
      reg('cloudflare-whisper', 'transcribir', {
        bolsa: 'cloudflare',
        usadoHoy: 200,
        limiteDiario: 300,
      }),
      reg('cloudflare-flux', 'generar imágenes', {
        bolsa: 'cloudflare',
        usadoHoy: 200,
        limiteDiario: 40,
      }),
    ])
    expect(cupos(cf!).map((c) => c.limiteDiario)).toEqual([300, 40])
  })

  it('un tope compartido por dos trabajos sale una vez', () => {
    const [g] = agrupar([
      reg('gemini', 'entender imágenes', { bolsa: 'gemini', usadoHoy: 12, limiteDiario: 1400 }),
      reg('gemini-ocr', 'leer texto', { bolsa: 'gemini', usadoHoy: 12, limiteDiario: 1400 }),
    ])
    expect(cupos(g!)).toHaveLength(1)
    expect(cupos(g!)[0]!.trabajos).toEqual(['entender imágenes', 'leer texto'])
  })

  it('sin tope no hay cupo que enseñar', () => {
    const [o] = agrupar([reg('ollama', 'escribir')])
    expect(cupos(o!)).toEqual([])
  })

  it('sigue conectado aunque uno de sus trabajos no pueda', () => {
    const [cf] = agrupar([
      reg('cloudflare-whisper', 'transcribir'),
      reg('cloudflare-flux', 'generar imágenes', {
        disponible: false,
        motivo: 'cuota diaria agotada',
      }),
    ])
    expect(cf!.disponible).toBe(true)
    expect(cf!.motivo).toBeUndefined()
    expect(trabajosListos(cf!)).toEqual(['transcribir'])
  })

  /** Y al revés: el orden de registro no puede decidir si se enseña el motivo. */
  it('si ninguno puede, conserva el primer motivo aunque llegue el último', () => {
    const [m] = agrupar([
      reg('mistral', 'escribir', { disponible: false }),
      reg('Mistral', 'leer capturas', { disponible: false, motivo: 'falta la clave' }),
    ])
    expect(m!.disponible).toBe(false)
    expect(m!.motivo).toBe('falta la clave')
  })

  it('de pago si alguno de sus caminos cuesta dinero', () => {
    const [d] = agrupar([
      reg('deepseek', 'escribir', { gratis: false }),
      reg('DeepSeek', 'leer capturas', { gratis: true }),
    ])
    expect(d!.gratis).toBe(false)
  })

  it('un proveedor sin ficha no desaparece: se queda con su nombre crudo', () => {
    const r = agrupar([reg('invento-nuevo', 'algo')])
    expect(r[0]).toMatchObject({ id: 'invento-nuevo', nombre: 'invento-nuevo' })
  })

  it('las instrucciones se piden por identificador, no por cada alias', () => {
    const [g] = agrupar([reg('Gemini', 'leer capturas')], { gemini: 'Clave en aistudio' })
    expect(g!.comoActivar).toBe('Clave en aistudio')
  })
})
