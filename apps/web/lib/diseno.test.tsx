import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { GinoMascota, PerroGino, type AnimoGino } from '../app/ui/gino-mascota'
import { Marca } from '../app/ui/marca'
import { Cabecera, Bloqueado } from '../app/ui/piezas'

const animos: AnimoGino[] = ['bien', 'trabajando', 'dormido', 'alerta', 'celebrando']

describe('Identidad y componentes del rediseño', () => {
  it.each(animos)('GINO conserva un estado accesible: %s', (animo) => {
    const html = renderToStaticMarkup(<GinoMascota animo={animo} motivo="Motivo real del motor" />)
    expect(html).toContain('aria-label="GINO: Motivo real del motor"')
    expect(html).toContain('type="button"')
    expect(html).toContain(`animo-${animo}`)
    expect(html).not.toContain('<img')
  })
  it('varias mascotas no comparten identificadores de degradados', () => {
    const html = renderToStaticMarkup(
      <>
        {animos.map((animo) => (
          <PerroGino key={animo} animo={animo} />
        ))}
      </>,
    )
    const ids = [...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1])
    expect(ids.length).toBe(20)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) expect(html).toContain(`url(#${id})`)
  })
  it('la mascota decorativa no introduce botones en la navegación', () => {
    const html = renderToStaticMarkup(<GinoMascota animo="bien" interactivo={false} />)
    expect(html).not.toContain('<button')
    expect(html).toContain('role="img"')
  })
  it('la marca no agrega imágenes remotas ni una segunda etiqueta de lectura', () => {
    const html = renderToStaticMarkup(<Marca />)
    expect(html).toContain('aria-hidden="true"')
    expect(html).not.toContain('http')
  })
  it('la cabecera conserva título, descripción y acciones', () => {
    const html = renderToStaticMarkup(
      <Cabecera
        titulo="Contenido"
        migas="Mi proyecto"
        lede="Descripción real"
        acciones={<button>Preparar</button>}
      />,
    )
    expect(html).toContain('<h1>Contenido</h1>')
    expect(html).toContain('Mi proyecto')
    expect(html).toContain('Descripción real')
    expect(html).toContain('Preparar')
  })
  it('el estado bloqueado sigue explicando qué falta, sin simular una conexión', () => {
    const html = renderToStaticMarkup(
      <Bloqueado
        modulo={{
          slug: 'analitica',
          nombre: 'Analítica',
          descripcion: 'Datos reales',
          pendiente: 'Conecta una cuenta',
          estado: 'requiere-conexion',
          icono: 'grafico',
        }}
        pasos={['Autoriza tu cuenta']}
      />,
    )
    expect(html).toContain('Conecta una cuenta')
    expect(html).toContain('Autoriza tu cuenta')
    expect(html).not.toContain('conectada')
  })
})

function luminancia(hex: string) {
  const canales = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return canales[0]! * 0.2126 + canales[1]! * 0.7152 + canales[2]! * 0.0722
}
function contraste(a: string, b: string) {
  const valores = [luminancia(a), luminancia(b)].sort((x, y) => y - x)
  return (valores[0]! + 0.05) / (valores[1]! + 0.05)
}

describe('Paleta accesible', () => {
  const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8')
  const temas = [...css.matchAll(/:root\s*\{([^}]+)\}/g)].map(
    (m) =>
      Object.fromEntries(
        [...m[1]!.matchAll(/--([\w-]+):\s*(#[\da-f]{6})/gi)].map((v) => [v[1], v[2]!]),
      ) as Record<string, string>,
  )
  it('incluye modo claro y oscuro', () => expect(temas).toHaveLength(2))
  it.each(['text', 'muted', 'accent'])(
    'el texto %s tiene contraste AA sobre la superficie',
    (token) => {
      for (const tema of temas)
        expect(contraste(tema[token]!, tema['surface']!)).toBeGreaterThanOrEqual(4.5)
    },
  )
  it.each(['ok', 'warn', 'err'])('los avisos %s conservan contraste AA', (token) => {
    for (const tema of temas)
      expect(contraste(tema[token]!, tema[`${token}-soft`]!)).toBeGreaterThanOrEqual(4.5)
  })
  it('los botones principales son legibles en ambos modos', () => {
    for (const tema of temas)
      expect(contraste(tema['on-accent']!, tema['accent']!)).toBeGreaterThanOrEqual(4.5)
  })
  it('respeta el movimiento reducido y mantiene el foco visible', () => {
    expect(css).toContain('prefers-reduced-motion: reduce')
    expect(css).toContain(':focus-visible')
  })
})
