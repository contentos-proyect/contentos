'use client'

import { useState, type ChangeEvent } from 'react'

const MAX = 5

/**
 * Selector de capturas que las achica antes de subirlas.
 *
 * Una captura de móvil pesa 1-3 MB en PNG y Vercel corta las peticiones a
 * 4,5 MB: cinco capturas sin tocar no llegarían nunca. Pasadas a JPEG, cada
 * una queda por debajo de TOPE.
 *
 * Lo que cabe en 1920 × 2400 no se reduce. Reducirlas a 1080 px dejaba la
 * letra de una captura de escritorio en unos 8 px, y con esa letra los modelos
 * leyeron «Barranquilla» por Barinas, «426» por 424 y «6 seguidos» por 0.
 */
const TOPE = 750 * 1024
// Primero se baja la calidad, que apenas afecta a la letra; después, el tamaño.
const INTENTOS: [escala: number, calidad: number][] = [
  [1, 0.9],
  [1, 0.8],
  [0.85, 0.8],
  [0.7, 0.75],
]

async function achicar(f: File): Promise<File> {
  const bmp = await createImageBitmap(f)
  const base = Math.min(1, 1920 / bmp.width, 2400 / bmp.height)
  const lienzo = document.createElement('canvas')
  const ctx = lienzo.getContext('2d')!
  let blob: Blob | null = null
  for (const [escala, calidad] of INTENTOS) {
    lienzo.width = Math.round(bmp.width * base * escala)
    lienzo.height = Math.round(bmp.height * base * escala)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bmp, 0, 0, lienzo.width, lienzo.height)
    blob = await new Promise<Blob | null>((ok) => lienzo.toBlob(ok, 'image/jpeg', calidad))
    if (!blob || blob.size <= TOPE) break
  }
  bmp.close()
  // El original se queda si ya es ligero y no hacía falta reducirlo.
  if (!blob || (base === 1 && f.size <= Math.min(TOPE, blob.size))) return f
  return new File([blob], f.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' })
}

export function CampoCapturas({ name }: { name: string }) {
  const [info, setInfo] = useState('')

  async function alCambiar(e: ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget
    const todas = Array.from(input.files ?? []).filter((f) => f.type.startsWith('image/'))
    if (todas.length === 0) {
      setInfo('')
      return
    }
    setInfo('Preparando capturas…')
    // Mientras se achican, el formulario no se deja enviar: el navegador
    // bloquea el envío de un campo con mensaje de validez.
    input.setCustomValidity('Espera un momento: se están preparando las capturas.')
    const dt = new DataTransfer()
    for (const f of todas.slice(0, MAX)) {
      try {
        dt.items.add(await achicar(f))
      } catch {
        dt.items.add(f)
      }
    }
    input.files = dt.files
    input.setCustomValidity('')
    const kb = Math.round(Array.from(dt.files).reduce((s, f) => s + f.size, 0) / 1024)
    setInfo(
      `${dt.files.length} captura(s) listas · ${kb} KB` +
        (todas.length > MAX ? ` · solo se usan las ${MAX} primeras` : ''),
    )
  }

  return (
    <div>
      <input
        id={name}
        name={name}
        type="file"
        accept="image/*"
        multiple
        onChange={alCambiar}
        style={{ width: '100%' }}
      />
      {info && (
        <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
          {info}
        </div>
      )}
    </div>
  )
}
