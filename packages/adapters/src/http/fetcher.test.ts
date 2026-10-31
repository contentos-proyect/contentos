import { describe, expect, it, vi } from 'vitest'
import { assertUrlPermitida, FetchAdapter } from './fetcher'

describe('protección de la salida a internet', () => {
  it('acepta http y https públicos', () => {
    expect(assertUrlPermitida('https://example.com/feed').hostname).toBe('example.com')
    expect(assertUrlPermitida('http://example.com').protocol).toBe('http:')
  })

  it.each([
    'file:///etc/passwd',
    'ftp://example.com',
    'gopher://example.com',
    'data:text/html,hola',
  ])('rechaza el protocolo de %s', (url) => {
    expect(() => assertUrlPermitida(url)).toThrow(/Protocolo no permitido|URL inválida/)
  })

  /**
   * SSRF. En un sistema que rastrea URLs venidas de fuentes externas esto no
   * es hipotético: basta con que alguien meta una URL apuntando a la red
   * interna o al servicio de metadatos de la nube.
   */
  it.each([
    'http://localhost:3100/api/worker/tick',
    'http://127.0.0.1/',
    'http://10.0.0.5/',
    'http://192.168.1.1/',
    'http://172.16.0.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://0.0.0.0/',
    'http://100.64.0.1/',
    'http://[::ffff:127.0.0.1]/',
    'http://[fd12:3456::1]/',
    'http://metadata.google.internal/computeMetadata/v1/',
  ])('bloquea el destino privado %s', (url) => {
    expect(() => assertUrlPermitida(url)).toThrow(/red privada/)
  })

  it('una redirección hacia la red interna se corta antes de salir', async () => {
    const pedidas: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        pedidas.push(url)
        return new Response(null, {
          status: 302,
          headers: { location: 'http://169.254.169.254/latest/meta-data/' },
        })
      }),
    )
    await expect(new FetchAdapter().fetch('https://203.0.113.7/noticia')).rejects.toThrow(
      /red privada/,
    )
    expect(pedidas).toEqual(['https://203.0.113.7/noticia'])
    vi.unstubAllGlobals()
  })

  it('sigue las redirecciones públicas y corta los bucles', async () => {
    let saltos = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        saltos++
        return saltos === 2
          ? new Response('hola', { status: 200 })
          : new Response(null, { status: 301, headers: { location: 'https://203.0.113.8/nueva' } })
      }),
    )
    const r = await new FetchAdapter().fetch('https://203.0.113.7/vieja')
    expect(r.body).toBe('hola')

    saltos = 100
    await expect(new FetchAdapter().fetch('https://203.0.113.7/bucle')).rejects.toThrow(
      /Demasiadas redirecciones/,
    )
    vi.unstubAllGlobals()
  })

  it('respeta la lista de dominios permitidos', () => {
    const permitidos = ['example.com', 'noticias.es']
    expect(assertUrlPermitida('https://example.com/x', permitidos).hostname).toBe('example.com')
    expect(assertUrlPermitida('https://blog.example.com/x', permitidos).hostname).toBe(
      'blog.example.com',
    )
    expect(() => assertUrlPermitida('https://evil.example/x', permitidos)).toThrow(
      /fuera de la lista/,
    )
  })

  it('un subdominio falso no cuela', () => {
    // "example.com.evil.net" NO debe pasar por terminar en algo parecido.
    expect(() => assertUrlPermitida('https://example.com.evil.net/x', ['example.com'])).toThrow(
      /fuera de la lista/,
    )
  })

  it('sin lista configurada, cualquier dominio público vale', () => {
    expect(assertUrlPermitida('https://cualquiera.org').hostname).toBe('cualquiera.org')
  })
})
