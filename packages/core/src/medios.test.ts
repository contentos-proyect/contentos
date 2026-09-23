import { describe, expect, it } from 'vitest'
import { medioValido, rutaDeMedio, urlDeMedio } from './medios'

const KEK = Buffer.alloc(32, 7)
const OTRA = Buffer.alloc(32, 8)
const AHORA = Date.UTC(2026, 8, 23, 6, 0, 0)

function leer(ruta: string) {
  const u = new URL(ruta, 'https://x.test')
  const [, , , projectId, ...resto] = u.pathname.split('/')
  return {
    projectId: decodeURIComponent(projectId!),
    key: resto.map(decodeURIComponent).join('/'),
    expira: Number(u.searchParams.get('e')),
    firma: String(u.searchParams.get('s')),
  }
}

describe('URLs firmadas de medios', () => {
  it('una ruta recién firmada es válida y conserva la clave con sus barras', () => {
    const m = leer(rutaDeMedio(KEK, 'p1', 'imagenes/ab/cd.jpg', 3600, AHORA))
    expect(m.key).toBe('imagenes/ab/cd.jpg')
    expect(medioValido(KEK, m, AHORA)).toBe(true)
  })

  it('caduca', () => {
    const m = leer(rutaDeMedio(KEK, 'p1', 'imagenes/a.jpg', 600, AHORA))
    expect(medioValido(KEK, m, AHORA + 601_000)).toBe(false)
  })

  it('no sirve para otro archivo, otro proyecto, otro plazo ni otra clave maestra', () => {
    const m = leer(rutaDeMedio(KEK, 'p1', 'imagenes/a.jpg', 600, AHORA))
    expect(medioValido(KEK, { ...m, key: 'imagenes/b.jpg' }, AHORA)).toBe(false)
    expect(medioValido(KEK, { ...m, projectId: 'p2' }, AHORA)).toBe(false)
    expect(medioValido(KEK, { ...m, expira: m.expira + 3600 }, AHORA)).toBe(false)
    expect(medioValido(OTRA, m, AHORA)).toBe(false)
  })

  it('la URL completa lleva el dominio sin barra doble', () => {
    expect(urlDeMedio('https://contentos.test/', KEK, 'p1', 'a.jpg', 60, AHORA)).toMatch(
      /^https:\/\/contentos\.test\/api\/media\/p1\/a\.jpg\?e=\d+&s=[\w-]+$/,
    )
  })
})
