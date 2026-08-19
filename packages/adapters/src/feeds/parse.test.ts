import { describe, expect, it } from 'vitest'
import { pareceFeed, parseFeed, stripHtml } from './parse'

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Noticias de vacas</title>
    <item>
      <title>Una vaca produce 1.400 litros al año</title>
      <link>https://ejemplo.es/vacas-litros</link>
      <description>&lt;p&gt;Un estudio &amp;amp; sus datos&lt;/p&gt;</description>
      <pubDate>Tue, 12 Aug 2026 09:00:00 GMT</pubDate>
      <guid>https://ejemplo.es/vacas-litros</guid>
      <dc:creator>Redacción</dc:creator>
    </item>
    <item>
      <title>Segunda noticia</title>
      <link>https://ejemplo.es/dos</link>
      <pubDate>fecha ilegible</pubDate>
    </item>
  </channel>
</rss>`

const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Blog ganadero</title>
  <entry>
    <title>Pastoreo rotacional</title>
    <link rel="edit" href="https://ejemplo.es/editar"/>
    <link rel="alternate" href="https://ejemplo.es/pastoreo"/>
    <id>tag:ejemplo.es,2026:1</id>
    <published>2026-08-01T10:00:00Z</published>
    <summary>Resumen del artículo</summary>
    <author><name>Ana</name></author>
  </entry>
</feed>`

describe('RSS 2.0', () => {
  it('extrae los elementos', () => {
    const feed = parseFeed(RSS)
    expect(feed.title).toBe('Noticias de vacas')
    expect(feed.items).toHaveLength(2)
  })

  it('conserva título, enlace y autor', () => {
    const [item] = parseFeed(RSS).items
    expect(item?.title).toBe('Una vaca produce 1.400 litros al año')
    expect(item?.link).toBe('https://ejemplo.es/vacas-litros')
    expect(item?.author).toBe('Redacción')
  })

  it('limpia el HTML y las entidades del resumen', () => {
    const [item] = parseFeed(RSS).items
    expect(item?.summary).toBe('Un estudio & sus datos')
  })

  it('parsea la fecha de publicación de la fuente', () => {
    const [item] = parseFeed(RSS).items
    expect(item?.publishedAt?.toISOString()).toBe('2026-08-12T09:00:00.000Z')
  })

  // Una fecha ilegible no puede tumbar la ingesta entera.
  it('una fecha ilegible queda en null en vez de romper', () => {
    const segundo = parseFeed(RSS).items[1]
    expect(segundo?.publishedAt).toBeNull()
    expect(segundo?.title).toBe('Segunda noticia')
  })
})

describe('Atom', () => {
  it('extrae las entradas', () => {
    const feed = parseFeed(ATOM)
    expect(feed.title).toBe('Blog ganadero')
    expect(feed.items).toHaveLength(1)
  })

  it('elige el enlace alternate y no el de edición', () => {
    const [item] = parseFeed(ATOM).items
    expect(item?.link).toBe('https://ejemplo.es/pastoreo')
  })

  it('lee autor y fecha', () => {
    const [item] = parseFeed(ATOM).items
    expect(item?.author).toBe('Ana')
    expect(item?.publishedAt?.toISOString()).toBe('2026-08-01T10:00:00.000Z')
  })
})

describe('robustez', () => {
  it('un XML que no es feed devuelve lista vacía en vez de lanzar', () => {
    expect(parseFeed('<html><body>hola</body></html>').items).toEqual([])
  })

  it('detecta si algo parece un feed', () => {
    expect(pareceFeed(RSS)).toBe(true)
    expect(pareceFeed(ATOM)).toBe(true)
    expect(pareceFeed('<html><body>no</body></html>')).toBe(false)
  })

  it('stripHtml quita scripts y estilos enteros', () => {
    expect(stripHtml('<p>hola</p><script>robar()</script><style>x{}</style>')).toBe('hola')
  })
})
