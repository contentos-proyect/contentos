import { XMLParser } from 'fast-xml-parser'

/**
 * Lector de RSS 2.0 y Atom.
 *
 * RSS es la vía de investigación más barata que existe y la más ignorada:
 * es gratis, viene estructurado, trae fecha de publicación fiable y soporta
 * ETag / Last-Modified — o sea, encaja exacto con el planificador adaptativo.
 * Muchas fuentes que la gente rastrea con esfuerzo tienen un feed que nadie miró.
 */

export interface FeedItem {
  title: string
  link: string | null
  summary: string | null
  content: string | null
  publishedAt: Date | null
  guid: string | null
  author: string | null
}

export interface ParsedFeed {
  title: string | null
  items: FeedItem[]
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  trimValues: true,
  parseTagValue: false,
  // Los feeds vienen llenos de entidades HTML mal escapadas; procesarlas evita
  // guardar "&amp;amp;" en la base de datos.
  processEntities: true,
})

function texto(v: unknown): string | null {
  if (v == null) return null
  if (typeof v === 'string') return v.trim() || null
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (Array.isArray(v)) return texto(v[0])
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    return texto(o['#text'] ?? o['@href'] ?? null)
  }
  return null
}

function enlace(v: unknown): string | null {
  if (typeof v === 'string') return v.trim() || null
  if (Array.isArray(v)) {
    // Atom trae varios <link>; el que interesa es rel="alternate" (o sin rel).
    const alt = v.find((l) => {
      const o = l as Record<string, unknown>
      const rel = o['@rel']
      return rel === undefined || rel === 'alternate'
    })
    return enlace(alt ?? v[0])
  }
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    return texto(o['@href'] ?? o['#text'] ?? null)
  }
  return null
}

function fecha(v: unknown): Date | null {
  const s = texto(v)
  if (!s) return null
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? null : d
}

function comoArray(v: unknown): unknown[] {
  if (v == null) return []
  return Array.isArray(v) ? v : [v]
}

/** Quita etiquetas para quedarse con texto legible. Sin dependencias. */
export function stripHtml(html: string | null): string | null {
  if (!html) return null
  const limpio = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
  return limpio || null
}

export function parseFeed(xml: string): ParsedFeed {
  const doc = parser.parse(xml) as Record<string, unknown>

  // --- RSS 2.0 ---
  const rss = doc['rss'] as Record<string, unknown> | undefined
  const channel = rss?.['channel'] as Record<string, unknown> | undefined
  if (channel) {
    return {
      title: texto(channel['title']),
      items: comoArray(channel['item']).map((raw) => {
        const it = raw as Record<string, unknown>
        const desc = texto(it['description'])
        const full = texto(it['content:encoded'])
        return {
          title: texto(it['title']) ?? '(sin título)',
          link: enlace(it['link']),
          summary: stripHtml(desc),
          content: stripHtml(full ?? desc),
          publishedAt: fecha(it['pubDate'] ?? it['dc:date']),
          guid: texto(it['guid']) ?? enlace(it['link']),
          author: texto(it['author'] ?? it['dc:creator']),
        }
      }),
    }
  }

  // --- Atom ---
  const feed = doc['feed'] as Record<string, unknown> | undefined
  if (feed) {
    return {
      title: texto(feed['title']),
      items: comoArray(feed['entry']).map((raw) => {
        const e = raw as Record<string, unknown>
        const summary = texto(e['summary'])
        const content = texto(e['content'])
        const author = e['author'] as Record<string, unknown> | undefined
        return {
          title: texto(e['title']) ?? '(sin título)',
          link: enlace(e['link']),
          summary: stripHtml(summary),
          content: stripHtml(content ?? summary),
          publishedAt: fecha(e['published'] ?? e['updated']),
          guid: texto(e['id']),
          author: author ? texto(author['name']) : null,
        }
      }),
    }
  }

  return { title: null, items: [] }
}

/** ¿Parece un feed? Se usa para decidir cómo tratar una URL sin conocerla. */
export function pareceFeed(xml: string): boolean {
  const cabeza = xml.slice(0, 1500).toLowerCase()
  return cabeza.includes('<rss') || cabeza.includes('<feed') || cabeza.includes('<rdf:rdf')
}
