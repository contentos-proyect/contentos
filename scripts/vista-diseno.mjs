/** Sirve sólo una vista de prueba en loopback; nunca recibe datos ni publica. */
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'

const archivo = new URL('../.local/redisenyo-2026-10-11/idea-ejemplo.html', import.meta.url)
const html = readFileSync(archivo)
const servidor = createServer((req, res) => {
  if (req.method !== 'GET' || req.url !== '/') {
    res.writeHead(404)
    res.end()
    return
  }
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy':
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'",
  })
  res.end(html)
})
servidor.listen(3111, '127.0.0.1', () =>
  process.stdout.write('Vista de diseño local: http://127.0.0.1:3111\n'),
)
process.on('SIGINT', () => servidor.close())
process.on('SIGTERM', () => servidor.close())
