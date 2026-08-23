import type { StepHandler } from '@contentos/engine'
import { extractNumericClaims, findConflicts, type NumericClaim } from './claims'

/**
 * Extrae afirmaciones numéricas y detecta cifras que no cuadran.
 *
 * No gasta ni un token: expresiones regulares sobre lo que el agente ya
 * encontró. Cubre el caso que más daño hace de la §29 del documento maestro —
 * dos fuentes que dan cifras incompatibles sobre lo mismo — y que es el más
 * fácil de publicar sin darse cuenta.
 *
 * Cuando se detecta un choque **no se sobrescribe nada**: se registra la
 * contradicción y ambas afirmaciones siguen vigentes. El sistema no decide en
 * silencio qué versión de la realidad es la buena.
 */

/** `"1400 litro"` → `{ value, unit }`. Inverso de cómo se guarda el objeto. */
function parseObjeto(objeto: string): { value: number; unit: string } | null {
  const m = /^(-?\d+(?:\.\d+)?)\s+(.+)$/.exec(objeto)
  if (!m) return null
  const value = Number(m[1])
  return Number.isFinite(value) ? { value, unit: m[2]! } : null
}

const objetoDe = (c: NumericClaim): string => `${c.value} ${c.unit}`

export const researchClaims: StepHandler = async (ctx) => {
  const lote = Number(ctx.params['batchSize'] ?? 40)

  const pendientes = await ctx.db.run((sql) =>
    sql.query<{ id: string; title: string; summary: string | null }>(
      `select k.id, k.title, k.summary
         from knowledge_items k
    left join claims c on c.knowledge_item_id = k.id
        where c.id is null
        order by k.observed_at desc
        limit $1`,
      [lote],
    ),
  )
  if (pendientes.length === 0) return { extraidas: 0, contradicciones: 0, analizados: 0 }

  // Afirmaciones vigentes contra las que contrastar. Se cargan una vez: el
  // volumen es pequeño y evita una consulta por cada cifra nueva.
  const vigentes = await ctx.db.run((sql) =>
    sql.query<{ id: string; subject: string; predicate: string; object: string }>(
      `select id, subject, predicate, object from claims
        where valid_to is null
        order by valid_from desc limit 800`,
    ),
  )

  const existentes: (NumericClaim & { id: string })[] = []
  for (const v of vigentes) {
    const parsed = parseObjeto(v.object)
    if (!parsed) continue
    existentes.push({
      id: v.id,
      subject: v.subject,
      predicate: v.predicate,
      value: parsed.value,
      unit: parsed.unit,
      raw: v.object,
    })
  }

  let extraidas = 0
  let contradicciones = 0

  for (const item of pendientes) {
    if (ctx.signal.aborted) break
    const nuevas = extractNumericClaims(item.title, item.summary)

    for (const claim of nuevas) {
      const fila = await ctx.db.run((sql) =>
        sql.one<{ id: string }>(
          `insert into claims
             (project_id, knowledge_item_id, subject, predicate, object, claim_type, confidence)
           values ($1,$2,$3,$4,$5,'fact',0.6)
           returning id`,
          [ctx.scope.projectId, item.id, claim.subject, claim.predicate, objetoDe(claim)],
        ),
      )
      extraidas++

      for (const conflicto of findConflicts(claim, existentes)) {
        const previa = existentes.find(
          (e) => e.value === conflicto.existente.value && e.unit === conflicto.existente.unit,
        )
        if (!previa) continue

        const registrada = await ctx.db.run((sql) =>
          sql.maybeOne<{ id: string }>(
            `insert into contradictions (project_id, claim_a, claim_b)
             values ($1,$2,$3)
             on conflict (project_id, claim_a, claim_b) do nothing
             returning id`,
            [ctx.scope.projectId, previa.id, fila.id],
          ),
        )
        if (!registrada) continue

        contradicciones++
        await ctx.emit({
          kind: 'research.contradiction',
          severity: 'warn',
          summary:
            `Cifras que no cuadran sobre "${claim.subject.split(' ').slice(0, 3).join(' ')}": ` +
            `${conflicto.existente.value} frente a ${claim.value} ${claim.unit}`,
          data: {
            unidad: claim.unit,
            anterior: conflicto.existente.value,
            nueva: claim.value,
            divergencia: Number(conflicto.divergencia.toFixed(3)),
            fragmento: claim.raw,
          },
          subjectType: 'knowledge_item',
          subjectId: item.id,
        })
      }

      existentes.push({ ...claim, id: fila.id })
    }
  }

  if (extraidas > 0) {
    await ctx.emit({
      kind: 'research.claims',
      severity: contradicciones > 0 ? 'warn' : 'info',
      summary:
        `${extraidas} afirmaciones numéricas extraídas de ${pendientes.length} hallazgos` +
        (contradicciones > 0 ? ` · ${contradicciones} contradicción(es)` : ''),
      data: { extraidas, contradicciones, analizados: pendientes.length },
    })
  }

  return { extraidas, contradicciones, analizados: pendientes.length }
}
