import { expect, it } from 'vitest'
import { config } from '../proxy'

it('deja público sólo el icono exacto sin abrir las pantallas del proyecto', () => {
  const protegido = new RegExp(`^${config.matcher[0]}$`)
  expect(protegido.test('/icon.svg')).toBe(false)
  expect(protegido.test('/icon.svg/privado')).toBe(true)
  expect(protegido.test('/projects/ropa-infantil')).toBe(true)
})
