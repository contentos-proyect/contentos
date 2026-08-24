import { z } from 'zod'
import type { JsonObject, JsonValue } from './json'

/**
 * Los workflows son DATOS, no código (WORKFLOW_ENGINE.md §2). Añadir uno nuevo,
 * o cambiar el de un proyecto, no requiere desplegar. Y el paralelismo se deduce
 * del grafo: si dos pasos no dependen entre sí, corren a la vez sin pedirlo.
 */

/**
 * Carriles de ejecución.
 *
 * `heavy` sustituye al antiguo `container`: el nombre describe la NATURALEZA
 * del trabajo (largo, con CPU real) y no dónde acaba corriendo, que puede ser
 * GitHub Actions, un contenedor o una máquina propia según lo configurado.
 *
 * `local` es explícitamente la máquina del usuario. Existe por privacidad —
 * material que no debe salir— y es **opt-in**, nunca el camino por defecto:
 * ContentOS trabaja con ese ordenador apagado.
 */
export const LANES = ['inline', 'heavy', 'local'] as const
export type Lane = (typeof LANES)[number]

export const STEP_STATUSES = [
  'pending',
  'ready',
  'running',
  'succeeded',
  'failed',
  'skipped',
  'awaiting_approval',
  'cancelled',
] as const
export type StepStatus = (typeof STEP_STATUSES)[number]

export const RUN_STATUSES = [
  'pending',
  'running',
  'succeeded',
  'failed',
  'cancelled',
  'awaiting_approval',
] as const
export type RunStatus = (typeof RUN_STATUSES)[number]

const StepSpecSchema = z.object({
  key: z
    .string()
    .min(1)
    .regex(/^[a-z0-9_]+$/, 'La clave del paso va en minúsculas, dígitos y guión bajo'),
  uses: z.string().min(1),
  needs: z.array(z.string()).default([]),
  lane: z.enum(['inline', 'heavy', 'local']).default('inline'),
  timeoutS: z.number().int().positive().max(86_400).default(300),
  retries: z.number().int().min(0).max(10).default(3),
  priority: z.number().int().min(0).max(9).default(5),
  capability: z.enum(['READ', 'WRITE', 'PUBLISH', 'DELETE', 'FINANCIAL', 'ADMIN']).optional(),
  with: z.record(z.string(), z.unknown()).optional(),
  costEstimateCents: z.number().nonnegative().default(0),
})

export const WorkflowSpecSchema = z
  .object({
    key: z.string().min(1),
    version: z.number().int().positive(),
    description: z.string().optional(),
    concurrency: z
      .object({ key: z.literal('project'), limit: z.number().int().positive().max(64) })
      .default({ key: 'project', limit: 2 }),
    steps: z.array(StepSpecSchema).min(1),
  })
  .superRefine((spec, ctx) => {
    const keys = new Set<string>()
    for (const s of spec.steps) {
      if (keys.has(s.key)) {
        ctx.addIssue({ code: 'custom', message: `Paso duplicado: "${s.key}"` })
      }
      keys.add(s.key)
    }
    for (const s of spec.steps) {
      for (const dep of s.needs) {
        if (!keys.has(dep)) {
          ctx.addIssue({ code: 'custom', message: `"${s.key}" depende de "${dep}", que no existe` })
        }
      }
    }
    const cycle = findCycle(spec.steps)
    if (cycle) {
      ctx.addIssue({ code: 'custom', message: `Ciclo en el grafo: ${cycle.join(' → ')}` })
    }
  })

export type StepSpec = z.output<typeof StepSpecSchema>
export type WorkflowSpec = z.output<typeof WorkflowSpecSchema>

export function parseWorkflowSpec(input: unknown): WorkflowSpec {
  return WorkflowSpecSchema.parse(input)
}

interface DagNode {
  key: string
  needs: readonly string[]
}

/** DFS con tres colores. Devuelve el ciclo si lo hay, para poder nombrarlo en el error. */
function findCycle(steps: readonly DagNode[]): string[] | null {
  const byKey = new Map(steps.map((s) => [s.key, s]))
  const state = new Map<string, 'visiting' | 'done'>()
  const stack: string[] = []

  const visit = (key: string): string[] | null => {
    const st = state.get(key)
    if (st === 'done') return null
    if (st === 'visiting') return [...stack.slice(stack.indexOf(key)), key]
    state.set(key, 'visiting')
    stack.push(key)
    for (const dep of byKey.get(key)?.needs ?? []) {
      const found = visit(dep)
      if (found) return found
    }
    stack.pop()
    state.set(key, 'done')
    return null
  }

  for (const s of steps) {
    const found = visit(s.key)
    if (found) return found
  }
  return null
}

/** Orden topológico estable: mismo spec, mismo orden, siempre. */
export function topoOrder(spec: WorkflowSpec): string[] {
  const indegree = new Map<string, number>()
  const dependents = new Map<string, string[]>()
  for (const s of spec.steps) {
    indegree.set(s.key, s.needs.length)
    for (const dep of s.needs) {
      dependents.set(dep, [...(dependents.get(dep) ?? []), s.key])
    }
  }
  const queue = spec.steps.filter((s) => s.needs.length === 0).map((s) => s.key)
  const out: string[] = []
  while (queue.length > 0) {
    queue.sort()
    const key = queue.shift() as string
    out.push(key)
    for (const dep of dependents.get(key) ?? []) {
      const n = (indegree.get(dep) ?? 0) - 1
      indegree.set(dep, n)
      if (n === 0) queue.push(dep)
    }
  }
  return out
}

const SATISFIED: readonly StepStatus[] = ['succeeded', 'skipped']

/**
 * Pasos que pueden arrancar ahora: pendientes cuyas dependencias están todas
 * satisfechas. Puros: reciben el estado y devuelven claves, sin tocar nada.
 */
export function computeReady(
  spec: WorkflowSpec,
  statuses: Readonly<Record<string, StepStatus>>,
): string[] {
  return spec.steps
    .filter((s) => (statuses[s.key] ?? 'pending') === 'pending')
    .filter((s) => s.needs.every((d) => SATISFIED.includes(statuses[d] ?? 'pending')))
    .map((s) => s.key)
}

/**
 * Estado del run a partir del de sus pasos. El orden importa: cancelado gana
 * sobre fallido, y fallido gana sobre "esperando aprobación" — si algo se rompió
 * quiero verlo como roto, no como pendiente de mí.
 */
export function deriveRunStatus(
  spec: WorkflowSpec,
  statuses: Readonly<Record<string, StepStatus>>,
): RunStatus {
  const all = spec.steps.map((s) => statuses[s.key] ?? 'pending')
  if (all.some((s) => s === 'cancelled')) return 'cancelled'
  if (all.some((s) => s === 'failed')) return 'failed'
  if (all.every((s) => SATISFIED.includes(s))) return 'succeeded'
  if (all.some((s) => s === 'awaiting_approval')) return 'awaiting_approval'
  if (all.some((s) => s === 'running' || s === 'ready')) return 'running'
  return 'pending'
}

/**
 * Pasos que ya no pueden ejecutarse porque una dependencia falló o se canceló.
 * Se marcan `skipped` para que el run termine en vez de quedarse colgado.
 */
export function computeUnreachable(
  spec: WorkflowSpec,
  statuses: Readonly<Record<string, StepStatus>>,
): string[] {
  const dead = new Set(
    spec.steps
      .filter((s) => ['failed', 'cancelled'].includes(statuses[s.key] ?? ''))
      .map((s) => s.key),
  )
  if (dead.size === 0) return []
  let changed = true
  while (changed) {
    changed = false
    for (const s of spec.steps) {
      if (dead.has(s.key)) continue
      if (s.needs.some((d) => dead.has(d))) {
        dead.add(s.key)
        changed = true
      }
    }
  }
  return spec.steps
    .filter((s) => dead.has(s.key) && (statuses[s.key] ?? 'pending') === 'pending')
    .map((s) => s.key)
}

export interface RunTrigger extends JsonObject {
  type: 'schedule' | 'event' | 'manual' | 'webhook'
  detail: JsonValue
}
