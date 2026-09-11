'use client'

import { useState, type ChangeEvent } from 'react'

const MAX = 5

/**
 * Selector de capturas que las achica antes de subirlas.
 *
 * Una captura de móvil pesa 1-3 MB en PNG y Vercel corta las peticiones a
 * 4,5 MB: cinco capturas sin tocar no llegarían nunca. Pasadas a JPEG y a un
 * ancho razonable quedan en unos 200 KB y el texto se sigue leyendo.
 */
async function achicar(f: File): Promise<File> {
  const bmp = await createImageBitmap(f)
  const escala = Math.min(1, 1080 / bmp.width, 2200 / bmp.height)
  const lienzo = document.createElement('canvas')
  lienzo.width = Math.round(bmp.width * escala)
  lienzo.height = Math.round(bmp.height * escala)
  lienzo.getContext('2d')!.drawImage(bmp, 0, 0, lienzo.width, lienzo.height)
  bmp.close()
  const blob = await new Promise<Blob | null>((ok) => lienzo.toBlob(ok, 'image/jpeg', 0.8))
  if (!blob || blob.size >= f.size) return f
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
