import { describe, expect, it } from 'vitest'
import { parseEdl } from './edl'
import {
  chooseRenderer,
  requiredCapabilities,
  type Availability,
  type RenderCapabilities,
  type RenderRequest,
  type RenderResult,
  type VideoRenderer,
} from './ports'

class FakeRenderer implements VideoRenderer {
  constructor(
    readonly name: string,
    readonly capabilities: RenderCapabilities,
    private readonly disponible: Availability = { ok: true },
  ) {}
  async isAvailable(): Promise<Availability> {
    return this.disponible
  }
  async render(_req: RenderRequest): Promise<RenderResult> {
    throw new Error('no se usa en estas pruebas')
  }
}

const TODO: RenderCapabilities = {
  animatedText: true,
  highlightedCaptions: true,
  compositing: true,
  kenBurns: true,
  audioDucking: true,
  resumable: true,
}
const BASICO: RenderCapabilities = {
  animatedText: false,
  highlightedCaptions: false,
  compositing: true,
  kenBurns: true,
  audioDucking: true,
  resumable: false,
}

const edlCon = (layers: unknown[]) => parseEdl({ slug: 'x', durationMs: 5000, layers })

describe('capacidades exigidas', () => {
  it('un EDL de solo color no exige casi nada', () => {
    const req = requiredCapabilities(
      edlCon([
        {
          id: 'f',
          kind: 'solid',
          durationMs: 5000,
          animation: { in: 'none', out: 'none', inMs: 0, outMs: 0 },
        },
      ]),
    )
    expect(req.animatedText).toBeUndefined()
    expect(req.highlightedCaptions).toBeUndefined()
  })

  it('el texto exige tipografía animada', () => {
    expect(
      requiredCapabilities(edlCon([{ id: 't', kind: 'text', durationMs: 1000, text: 'x' }]))
        .animatedText,
    ).toBe(true)
  })

  it('los subtítulos con resaltado lo exigen; sin resaltado, no', () => {
    const con = requiredCapabilities(
      edlCon([
        {
          id: 's',
          kind: 'captions',
          durationMs: 1000,
          highlight: true,
          cues: [{ fromMs: 0, toMs: 500, text: 'a' }],
        },
      ]),
    )
    expect(con.highlightedCaptions).toBe(true)

    const sin = requiredCapabilities(
      edlCon([
        {
          id: 's',
          kind: 'captions',
          durationMs: 1000,
          highlight: false,
          cues: [{ fromMs: 0, toMs: 500, text: 'a' }],
        },
      ]),
    )
    expect(sin.highlightedCaptions).toBeUndefined()
  })

  it('Ken Burns solo cuenta si el zoom es mayor que cero', () => {
    expect(
      requiredCapabilities(edlCon([{ id: 'i', kind: 'image', durationMs: 1000, src: 'a.jpg' }]))
        .kenBurns,
    ).toBeUndefined()
    expect(
      requiredCapabilities(
        edlCon([{ id: 'i', kind: 'image', durationMs: 1000, src: 'a.jpg', kenBurns: 0.1 }]),
      ).kenBurns,
    ).toBe(true)
  })
})

describe('selección de motor', () => {
  const conTexto = edlCon([{ id: 't', kind: 'text', durationMs: 1000, text: 'x' }])

  it('elige el que cubre todo lo que el EDL pide', async () => {
    const c = await chooseRenderer(
      [new FakeRenderer('basico', BASICO), new FakeRenderer('completo', TODO)],
      conTexto,
    )
    expect(c?.renderer.name).toBe('completo')
    expect(c?.missing).toEqual([])
  })

  it('salta los que no están disponibles', async () => {
    const c = await chooseRenderer(
      [
        new FakeRenderer('caido', TODO, { ok: false, reason: 'no instalado' }),
        new FakeRenderer('basico', BASICO),
      ],
      edlCon([{ id: 'i', kind: 'image', durationMs: 1000, src: 'a.jpg', kenBurns: 0.1 }]),
    )
    expect(c?.renderer.name).toBe('basico')
  })

  /**
   * La decisión importante: si nadie cubre todo, se renderiza igual con el más
   * capaz y se declara qué falta. Un vídeo sin la palabra resaltada sigue
   * siendo un vídeo; no renderizar nada no le sirve a nadie.
   */
  it('degrada en vez de fallar, y dice qué se pierde', async () => {
    const c = await chooseRenderer([new FakeRenderer('basico', BASICO)], conTexto)
    expect(c).not.toBeNull()
    expect(c?.renderer.name).toBe('basico')
    expect(c?.missing).toContain('animatedText')
    expect(c?.reason).toMatch(/no cubre/)
  })

  it('devuelve null si no hay ningún motor disponible', async () => {
    const c = await chooseRenderer(
      [new FakeRenderer('a', TODO, { ok: false, reason: 'x' })],
      conTexto,
    )
    expect(c).toBeNull()
  })

  it('con varios incompletos, gana el que menos carencias tiene', async () => {
    const casiTodo: RenderCapabilities = { ...TODO, highlightedCaptions: false }
    const edl = edlCon([
      { id: 't', kind: 'text', durationMs: 1000, text: 'x' },
      {
        id: 's',
        kind: 'captions',
        durationMs: 1000,
        highlight: true,
        cues: [{ fromMs: 0, toMs: 500, text: 'a' }],
      },
    ])
    const c = await chooseRenderer(
      [new FakeRenderer('basico', BASICO), new FakeRenderer('casi', casiTodo)],
      edl,
    )
    expect(c?.renderer.name).toBe('casi')
    expect(c?.missing).toEqual(['highlightedCaptions'])
  })
})
