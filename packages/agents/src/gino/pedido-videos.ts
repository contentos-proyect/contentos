/** Reconoce encargos explícitos, no preguntas ni negaciones. No ejecuta nada. */
export function temasDePedidoVideo(texto: string): string[] | null {
  const singular =
    /^(?:crea|prepara|genera|haz)(?:me)?\s+(?:un\s+)?v[ií]deo\s+(?:sobre|de)\s+([^?]+)$/i.exec(
      texto.trim(),
    )
  const lote = /^(?:crea|prepara|genera|haz)(?:me)?\s+(?:estos\s+)?v[ií]deos\s*:\s*([^?]+)$/i.exec(
    texto.trim(),
  )
  const temas = singular
    ? [singular[1]!.trim()]
    : lote
      ? lote[1]!
          .split(/[;\n]/)
          .map((s) => s.trim())
          .filter(Boolean)
      : null
  if (
    !temas ||
    !temas.length ||
    temas.length > 5 ||
    temas.some((s) => s.length > 4000) ||
    new Set(temas).size !== temas.length
  )
    return null
  return temas
}
