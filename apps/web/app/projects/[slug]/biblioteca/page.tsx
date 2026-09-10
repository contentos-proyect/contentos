import { BotonEnviar } from '../../../ui/boton-enviar'
import { Cabecera, hace } from '../../../ui/piezas'
import { cargarProyecto, type ParamsProyecto } from '../../../../lib/proyecto'
import { bibliotecaProyecto } from '../../../../lib/queries'
import { ingerirVideoAction } from '../../../acciones'

export const dynamic = 'force-dynamic'

function tam(bytes: string | null): string {
  const n = Number(bytes ?? 0)
  if (!n) return '—'
  if (n < 1e6) return `${Math.round(n / 1024)} KB`
  return `${(n / 1e6).toFixed(1)} MB`
}

function duracion(ms: number | null): string {
  if (!ms) return ''
  const s = Math.round(ms / 1000)
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/**
 * La biblioteca del proyecto.
 *
 * De cada archivo se enseña qué sabe el sistema sobre él: si está transcrito y
 * si está entendido. Esas dos columnas son lo que separa «tengo un vídeo
 * guardado» de «puedo hacer algo con él».
 */
export default async function Biblioteca({ params }: ParamsProyecto) {
  const { slug } = await params
  const { proyecto } = await cargarProyecto(slug)
  const activos = await bibliotecaProyecto(proyecto.id)

  return (
    <main>
      <Cabecera
        titulo="Biblioteca"
        migas={proyecto.name}
        lede="Los vídeos, audios e imágenes de este proyecto, y qué ha entendido el sistema de cada uno."
      />

      <div className="aviso warn">
        <b>Todavía no se puede subir desde el navegador.</b>
        <p>
          Falta almacenamiento de objetos, que es la siguiente pieza. De momento se indica la ruta
          de un archivo que ya esté en la máquina que ejecuta el trabajo, y el sistema hace el
          resto: lo sonda, extrae el audio, lo transcribe, lo entiende y contrasta lo que dices
          contra lo que este proyecto ha investigado.
        </p>
      </div>

      <form action={ingerirVideoAction} className="card" style={{ marginBottom: 22 }}>
        <input type="hidden" name="projectId" value={proyecto.id} />
        <input type="hidden" name="slug" value={slug} />
        <div className="campo" style={{ marginBottom: 10 }}>
          <label htmlFor="filePath">Ruta del vídeo</label>
          <input
            id="filePath"
            name="filePath"
            type="text"
            placeholder="C:\\Users\\...\\mi-video.mp4"
          />
          <p className="ayuda">
            El vídeo no sale de la máquina: lo que viaja a los modelos es su transcripción y unos
            ocho fotogramas.
          </p>
        </div>
        <BotonEnviar className="principal">Procesar vídeo</BotonEnviar>
      </form>

      {activos.length === 0 ? (
        <p className="empty">Todavía no hay nada en la biblioteca de este proyecto.</p>
      ) : (
        <div className="lista">
          {activos.map((a) => (
            <div className="fila" key={a.id}>
              <span className="tag">{a.kind}</span>
              <div className="cuerpo">
                <b>{a.filename ?? 'sin nombre'}</b>
                <p className="mono">
                  {tam(a.bytes)}
                  {a.duration_ms ? ` · ${duracion(a.duration_ms)}` : ''}
                  {a.width ? ` · ${a.width}×${a.height}` : ''}
                </p>
              </div>
              <span className={`tag ${a.transcrito ? 'ok' : ''}`}>
                {a.transcrito ? 'transcrito' : 'sin transcribir'}
              </span>
              <span className={`tag ${a.analizado ? 'ok' : ''}`}>
                {a.analizado ? 'entendido' : 'sin analizar'}
              </span>
              <span className="cuando">{hace(a.created_at)}</span>
            </div>
          ))}
        </div>
      )}
    </main>
  )
}
