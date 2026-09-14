/**
 * Leer un identificador de lo que dejó el paso anterior.
 *
 * Un paso recibe dos cosas: los parámetros que le escribió el workflow (`with`)
 * y las salidas de los pasos de los que depende. Casi todos los handlers
 * encadenados necesitan la misma pregunta —«¿de qué guion / de qué timeline /
 * de qué activo hablamos?»— y la respuesta puede venir por cualquiera de las
 * dos vías:
 *
 * - **Por parámetro**, cuando alguien lanza el paso a mano contra una pieza
 *   concreta desde la pantalla.
 * - **Por la salida de otro paso**, que es el caso normal del ciclo automático.
 *
 * Se busca en TODAS las salidas y no en una clave fija a propósito. Atarlo al
 * nombre del paso anterior —`outputs['plan']`— parece más explícito y es más
 * frágil: el mismo handler se reutiliza desde varios workflows donde el paso de
 * arriba se llama distinto, y el síntoma de ese acoplamiento no es un error sino
 * un «sin nada que hacer» silencioso.
 */
export function leerId(
  directo: unknown,
  outputs: Readonly<Record<string, unknown>>,
  clave: string,
): string | null {
  if (typeof directo === 'string' && directo) return directo
  for (const salida of Object.values(outputs)) {
    const v = (salida as Record<string, unknown> | null)?.[clave]
    if (typeof v === 'string' && v) return v
  }
  return null
}
