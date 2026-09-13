'use client'

import { useActionState, useEffect, useRef, useState, type ChangeEvent } from 'react'
import { subirArchivoAction } from '../../../acciones'
import { ACCEPT, revisar, tamano, TOPE_BYTES, type ResultadoSubida } from '../../../../lib/subida'

/**
 * Subir un archivo a la biblioteca.
 *
 * Es cliente por dos motivos, y ninguno es estético:
 *
 * 1 · **Avisa antes de mandar.** Ocho megas tardan, y enterarse de que el tipo
 *     no entra DESPUÉS de esperar la subida es la peor manera de saberlo. La
 *     comprobación es exactamente la misma que hace el servidor —`revisar`, el
 *     mismo módulo— así que el aviso de aquí no puede contradecir a la decisión
 *     de allá.
 *
 * 2 · **Enseña el resultado sin recargar.** Una subida puede acabar en «ya
 *     estaba» o en un error, y eso no es una pantalla de error de Next: es una
 *     frase al lado del botón.
 *
 * El botón es de los pocos que no usa `BotonEnviar`: ese celebra con un «✓
 * Hecho» al terminar, y aquí terminar no significa haber ido bien.
 */
export function Subir({ projectId, slug }: { projectId: string; slug: string }) {
  const [resultado, accion, enviando] = useActionState<ResultadoSubida | null, FormData>(
    subirArchivoAction,
    null,
  )
  const [rechazo, setRechazo] = useState<string | null>(null)
  const [elegido, setElegido] = useState<string | null>(null)
  const [dicho, setDicho] = useState<ResultadoSubida | null>(null)
  const campo = useRef<HTMLInputElement>(null)

  // Lo que contestó el servidor se copia a un estado propio para poder BORRARLO
  // al elegir otro archivo: un error de la subida anterior junto al nombre del
  // archivo nuevo se lee como si el nuevo fuera el que falla.
  useEffect(() => {
    if (!resultado) return
    setDicho(resultado)
    // Y si fue bien, se vacía el campo: si no, el nombre sigue ahí y el botón
    // invita a mandarlo otra vez.
    if (resultado.ok) {
      if (campo.current) campo.current.value = ''
      setElegido(null)
    }
  }, [resultado])

  function elegir(e: ChangeEvent<HTMLInputElement>) {
    setDicho(null)
    const archivo = e.target.files?.[0]
    if (!archivo) {
      setElegido(null)
      setRechazo(null)
      return
    }
    const veredicto = revisar(archivo.name, archivo.type, archivo.size)
    setElegido(veredicto.ok ? `${veredicto.nombre} · ${tamano(archivo.size)}` : null)
    setRechazo(veredicto.ok ? null : veredicto.motivo)
  }

  const mensaje = rechazo ?? dicho?.mensaje ?? null
  const malo = rechazo !== null || dicho?.ok === false

  return (
    <form action={accion} className="card" style={{ marginBottom: 22 }}>
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="slug" value={slug} />
      <h2 style={{ fontSize: 15, margin: '0 0 6px' }}>Subir un archivo</h2>
      <p className="muted" style={{ margin: '0 0 14px', fontSize: 13.5 }}>
        Imágenes, audio, documentos y vídeos cortos. Lo que subas se guarda identificado por su
        contenido, así que subir dos veces lo mismo no ocupa el doble. Si es audio o vídeo, además
        se sonda y se transcribe solo.
      </p>

      <div className="campo">
        <label htmlFor="archivo">El archivo</label>
        <input
          ref={campo}
          id="archivo"
          name="archivo"
          type="file"
          accept={ACCEPT}
          onChange={elegir}
        />
        <p className="ayuda">
          Hasta {tamano(TOPE_BYTES)} por archivo. Un vídeo largo no cabe: para eso está el campo de
          abajo, que lo procesa donde está sin moverlo.
        </p>
      </div>

      {mensaje && (
        <p className={malo ? 'aviso err' : 'aviso'} role={malo ? 'alert' : 'status'}>
          {mensaje}
        </p>
      )}

      <div className="pie-form">
        <span className="spacer" />
        <button type="submit" className="principal" disabled={enviando || !elegido}>
          {enviando ? 'Subiendo…' : elegido ? `Subir ${elegido}` : 'Subir'}
        </button>
      </div>
    </form>
  )
}
