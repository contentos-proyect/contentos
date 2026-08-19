import { describe, expect, it } from 'vitest'
import {
  computeReady,
  computeUnreachable,
  deriveRunStatus,
  parseWorkflowSpec,
  topoOrder,
  type StepStatus,
} from './workflow'

const spec = parseWorkflowSpec({
  key: 'demo',
  version: 1,
  steps: [
    { key: 'import', uses: 'a' },
    { key: 'transcribe', uses: 'b', needs: ['import'] },
    { key: 'render_9x16', uses: 'c', needs: ['transcribe'] },
    { key: 'render_16x9', uses: 'c', needs: ['transcribe'] },
    { key: 'publish', uses: 'd', needs: ['render_9x16', 'render_16x9'] },
  ],
})

const statuses = (o: Record<string, StepStatus>) => o

describe('validación del spec', () => {
  it('rechaza dependencias inexistentes', () => {
    expect(() =>
      parseWorkflowSpec({
        key: 'k',
        version: 1,
        steps: [{ key: 'a', uses: 'x', needs: ['fantasma'] }],
      }),
    ).toThrow(/fantasma/)
  })

  it('rechaza ciclos y los nombra', () => {
    expect(() =>
      parseWorkflowSpec({
        key: 'k',
        version: 1,
        steps: [
          { key: 'a', uses: 'x', needs: ['b'] },
          { key: 'b', uses: 'x', needs: ['a'] },
        ],
      }),
    ).toThrow(/Ciclo/)
  })

  it('rechaza claves duplicadas', () => {
    expect(() =>
      parseWorkflowSpec({
        key: 'k',
        version: 1,
        steps: [
          { key: 'a', uses: 'x' },
          { key: 'a', uses: 'y' },
        ],
      }),
    ).toThrow(/duplicado/)
  })

  it('aplica valores por defecto', () => {
    const s = parseWorkflowSpec({ key: 'k', version: 1, steps: [{ key: 'a', uses: 'x' }] })
    expect(s.steps[0]?.lane).toBe('inline')
    expect(s.steps[0]?.retries).toBe(3)
    expect(s.concurrency.limit).toBe(2)
  })
})

describe('orden y disponibilidad', () => {
  it('el orden topológico respeta las dependencias', () => {
    const order = topoOrder(spec)
    expect(order.indexOf('import')).toBeLessThan(order.indexOf('transcribe'))
    expect(order.indexOf('transcribe')).toBeLessThan(order.indexOf('render_9x16'))
    expect(order.indexOf('render_16x9')).toBeLessThan(order.indexOf('publish'))
  })

  it('es estable: mismo spec, mismo orden', () => {
    expect(topoOrder(spec)).toEqual(topoOrder(spec))
  })

  it('al principio solo el paso sin dependencias está listo', () => {
    expect(computeReady(spec, {})).toEqual(['import'])
  })

  // El paralelismo se deduce del grafo, no se programa.
  it('los dos renders quedan listos a la vez sin pedirlo', () => {
    const ready = computeReady(spec, statuses({ import: 'succeeded', transcribe: 'succeeded' }))
    expect(ready.sort()).toEqual(['render_16x9', 'render_9x16'])
  })

  it('un paso saltado cuenta como satisfecho', () => {
    const ready = computeReady(spec, statuses({ import: 'skipped' }))
    expect(ready).toEqual(['transcribe'])
  })

  it('no hay nada listo mientras una dependencia corre', () => {
    expect(computeReady(spec, statuses({ import: 'running' }))).toEqual([])
  })
})

describe('estado del run', () => {
  it('todo satisfecho → succeeded', () => {
    const all = Object.fromEntries(spec.steps.map((s) => [s.key, 'succeeded' as StepStatus]))
    expect(deriveRunStatus(spec, all)).toBe('succeeded')
  })

  it('un fallo tiñe el run de failed aunque haya pasos esperando aprobación', () => {
    expect(
      deriveRunStatus(spec, statuses({ import: 'failed', transcribe: 'awaiting_approval' })),
    ).toBe('failed')
  })

  it('cancelado gana sobre fallido', () => {
    expect(deriveRunStatus(spec, statuses({ import: 'failed', transcribe: 'cancelled' }))).toBe(
      'cancelled',
    )
  })
})

describe('pasos inalcanzables', () => {
  // Sin esto, un fallo temprano deja el run colgado para siempre.
  it('un fallo temprano marca como inalcanzable todo lo que colgaba de él', () => {
    const unreachable = computeUnreachable(spec, statuses({ import: 'failed' }))
    expect(unreachable.sort()).toEqual(['publish', 'render_16x9', 'render_9x16', 'transcribe'])
  })

  it('sin fallos no hay inalcanzables', () => {
    expect(computeUnreachable(spec, statuses({ import: 'succeeded' }))).toEqual([])
  })

  it('un fallo en una rama no arrastra a la otra', () => {
    const unreachable = computeUnreachable(
      spec,
      statuses({ import: 'succeeded', transcribe: 'succeeded', render_9x16: 'failed' }),
    )
    expect(unreachable).toEqual(['publish'])
  })
})
