import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import DetalleIdea from '../app/projects/[slug]/contenido/idea/[id]/page'
import { Marca } from '../app/ui/marca'

const datos = vi.hoisted(() => ({
  idea: {
    id: 'idea-visual',
    title: 'Cómo cuidar tus prendas favoritas',
    angle: 'Una idea de ejemplo para revisar el diseño, no una publicación real.',
    status: 'proposed',
    format: 'short',
    score: 0.87,
    created_at: '2026-10-11T12:00:00Z',
    rationale: 'Explicar cuidados sencillos con imágenes propias y un guion claro.',
    respaldo: [
      {
        id: 'fuente-visual',
        title: 'Guía de cuidados de la marca',
        summary: 'Información de ejemplo para comprobar la lectura de las fuentes.',
        url: null,
      },
    ],
    guiones: [
      { id: 'guion-visual', hook: 'Dale una segunda vida a tu prenda favorita.', status: 'draft' },
    ],
  },
}))
vi.mock('./proyecto', () => ({
  cargarProyecto: async () => ({ proyecto: { id: 'proyecto-visual', name: 'Ejemplo visual' } }),
}))
vi.mock('./queries', () => ({ ideaDetalle: async () => datos.idea }))
vi.mock('../app/acciones', () => ({
  decidirIdeaAction: async () => {},
  escribirDesdeIdeaAction: async () => {},
}))

describe('Detalle visual de una idea', () => {
  it('renderiza fuentes, estados en español y acciones sin ejecutar ninguna', async () => {
    const pagina = await DetalleIdea({
      params: Promise.resolve({ slug: 'ejemplo-visual', id: 'idea-visual' }),
    })
    const html = renderToStaticMarkup(pagina)
    expect(html).toContain('Cómo cuidar tus prendas favoritas')
    expect(html).toContain('Propuesta')
    expect(html).toContain('Borrador')
    expect(html).toContain('Guía de cuidados de la marca')
    expect(html).toContain('Escribir otro guion')
    const carpeta = new URL('../../../.local/redisenyo-2026-10-11/', import.meta.url)
    mkdirSync(carpeta, { recursive: true })
    const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8')
    const marca = renderToStaticMarkup(<Marca />)
    writeFileSync(
      new URL('idea-ejemplo.html', carpeta),
      `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Idea: prueba visual local</title><style>${css}</style></head><body><div class="app"><aside class="side"><div class="marca">${marca}<span>ContentOS</span></div><p class="side-estado">Vista de prueba con datos simulados. No envía ni modifica nada.</p></aside><div class="espacio"><header class="contexto">Ejemplo visual / Contenido</header><div class="lienzo">${html}</div></div></div></body></html>`,
    )
    expect(fileURLToPath(carpeta)).toContain('redisenyo-2026-10-11')
  })
})
