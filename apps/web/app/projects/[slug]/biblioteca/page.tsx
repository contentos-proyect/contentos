import { BotonEnviar } from '../../../ui/boton-enviar'
import { Cabecera, hace } from '../../../ui/piezas'
import { cargarProyecto, type ParamsProyecto } from '../../../../lib/proyecto'
import { bibliotecaProyecto } from '../../../../lib/queries'
import { generarImagenAction, ingerirVideoAction } from '../../../acciones'

export const dynamic = 'force-dynamic'

function tam(bytes: string | null): string {
  const n = Number(bytes ?? 0)
  if (!n) return '—'
  if (n < 1e6) return `${Math.round(n / 1024)} KB`
  return `${(n / 1e6).toFixed(1)} MB`
}

/**
 * URL del archivo dentro del proyecto.
 *
 * Lleva el slug porque la ruta resuelve el objeto DENTRO de ese proyecto: la
 * clave sola no abre nada, ni siquiera sabiéndola.
 */
function urlObjeto(slug: string, key: string): string {
  return `/api/proyectos/${encodeURIComponent(slug)}/objetos/${key
    .split('/')
    .map((t) => encodeURIComponent(t))
    .join('/')}`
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

      {/* Generar va primero porque es lo único que se puede hacer aquí sin
          tener ya un archivo a mano. */}
      <form action={generarImagenAction} className="card" style={{ marginBottom: 22 }}>
        <input type="hidden" name="projectId" value={proyecto.id} />
        <input type="hidden" name="slug" value={slug} />
        <h2 style={{ fontSize: 15, margin: '0 0 6px' }}>Generar una imagen</h2>
        <p className="muted" style={{ margin: '0 0 14px', fontSize: 13.5 }}>
          Describe lo que quieres ver. El estilo visual de la ficha del proyecto se añade solo, así
          que no hace falta repetirlo cada vez. Es gratis —capa gratuita de Cloudflare— y el tope
          diario lo comparte con la transcripción.
        </p>
        <div className="campo">
          <label htmlFor="prompt">Qué quieres ver</label>
          <textarea
            id="prompt"
            name="prompt"
            rows={3}
            placeholder="Un plato de pasta recién servido sobre una mesa de madera, luz de ventana"
          />
        </div>
        <div className="campo" style={{ maxWidth: 200 }}>
          <label htmlFor="n">Cuántas</label>
          <select id="n" name="n" defaultValue="1">
            <option value="1">1 imagen</option>
            <option value="2">2 variantes</option>
            <option value="3">3 variantes</option>
            <option value="4">4 variantes</option>
          </select>
          <p className="ayuda">Cada variante gasta una petición del tope diario.</p>
        </div>
        <div className="pie-form">
          <span className="spacer" />
          <BotonEnviar className="principal">Generar imagen</BotonEnviar>
        </div>
      </form>

      <div className="aviso">
        <b>Las imágenes se guardan aquí; los vídeos todavía no se suben.</b>
        <p>
          Lo que se genera vive en la base de datos, identificado por su contenido, así que repetir
          la misma petición no duplica nada. Un vídeo no cabe en ese almacén: para procesarlo hay
          que indicar la ruta de un archivo que ya esté en la máquina que ejecuta el trabajo, y el
          sistema hace el resto —lo sonda, extrae el audio, lo transcribe, lo entiende y contrasta
          lo que dices contra lo que este proyecto ha investigado.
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
              {/* La miniatura sustituye a la etiqueta del tipo cuando se puede
                  ver: «image» dice menos que la propia imagen. Sin next/image a
                  propósito: el optimizador busca la URL desde el servidor y sin
                  cookie, y esta ruta pide sesión. */}
              {a.kind === 'image' && a.storage_key ? (
                <a href={urlObjeto(slug, a.storage_key)} target="_blank" rel="noreferrer">
                  <img
                    src={urlObjeto(slug, a.storage_key)}
                    alt={a.prompt ?? a.filename ?? 'imagen generada'}
                    width={56}
                    height={56}
                    style={{
                      width: 56,
                      height: 56,
                      objectFit: 'cover',
                      borderRadius: 6,
                      display: 'block',
                    }}
                  />
                </a>
              ) : (
                <span className="tag">{a.kind}</span>
              )}
              <div className="cuerpo">
                <b>{a.filename ?? 'sin nombre'}</b>
                <p className="mono">
                  {tam(a.bytes)}
                  {a.duration_ms ? ` · ${duracion(a.duration_ms)}` : ''}
                  {a.width ? ` · ${a.width}×${a.height}` : ''}
                  {a.storage_key ? ' · en el almacén' : ''}
                </p>
              </div>
              {/* «sin transcribir» en una imagen no es información, es ruido:
                  una imagen no se transcribe nunca. */}
              {a.kind === 'image' ? (
                <span className={`tag ${a.prompt ? 'ok' : ''}`}>
                  {a.prompt ? 'generada' : 'imagen'}
                </span>
              ) : (
                <>
                  <span className={`tag ${a.transcrito ? 'ok' : ''}`}>
                    {a.transcrito ? 'transcrito' : 'sin transcribir'}
                  </span>
                  <span className={`tag ${a.analizado ? 'ok' : ''}`}>
                    {a.analizado ? 'entendido' : 'sin analizar'}
                  </span>
                </>
              )}
              <span className="cuando">{hace(a.created_at)}</span>
            </div>
          ))}
        </div>
      )}
    </main>
  )
}
