import { nombreDeLienzo, TODOS_LOS_LIENZOS } from '@contentos/agents'
import { BotonEnviar } from '../../../ui/boton-enviar'
import { Cabecera, hace } from '../../../ui/piezas'
import { cargarProyecto, type ParamsProyecto } from '../../../../lib/proyecto'
import { bibliotecaProyecto, videosDelProyecto } from '../../../../lib/queries'
import { tamano, TOPE_BYTES } from '../../../../lib/subida'
import {
  adaptarImagenAction,
  generarImagenAction,
  ingerirVideoAction,
  rotularImagenAction,
} from '../../../acciones'
import { Subir } from './subir'

export const dynamic = 'force-dynamic'

function tam(bytes: string | null): string {
  return tamano(Number(bytes ?? 0))
}

/**
 * Los cuatro lienzos, con el nombre que tienen para quien publica.
 *
 * «9:16» es lo que entiende FFmpeg; «Historia» es lo que se está pidiendo de
 * verdad. La pantalla dice las dos cosas porque la segunda es la que se elige y
 * la primera es la que aparece luego en la ficha del archivo.
 *
 * El catálogo y los nombres salen de GINO —los mismos que entiende cuando le
 * dices «adapta la última imagen a historia»— para que el desplegable y la frase
 * hablen el mismo idioma. Dos tablas acaban diciendo cosas distintas.
 */
const LIENZOS = TODOS_LOS_LIENZOS.map((key) => ({ key, etiqueta: nombreDeLienzo(key) }))

/** De `'9:16:difuminar'` a `'9:16'`: el formato sin el ajuste con el que se hizo. */
function soloFormato(variante: string): string {
  return variante.split(':').slice(0, 2).join(':')
}

const ROTULO = 'rotulo:'

/** Un rótulo es otra cosa que un recorte: la misma foto, pero con texto encima. */
function esRotulo(variante: string): boolean {
  return variante.startsWith(ROTULO)
}

/**
 * Qué lienzos tiene ya hechos esta imagen.
 *
 * Los rótulos quedan fuera a propósito. Son derivadas de la misma imagen —el
 * fondo es esta— pero no son «la imagen en 9:16»: contarlos inflaría el
 * recuento de formatos y haría que el desplegable diera por hecho un lienzo que
 * nadie ha recortado.
 */
function formatosHechos(variantes: string | null): Set<string> {
  return new Set(
    (variantes ?? '')
      .split(',')
      .filter((v) => v.length > 0 && !esRotulo(v))
      .map(soloFormato),
  )
}

/** Lo que se lee en la etiqueta de una derivada. */
function etiquetaDeVariante(variante: string): string {
  return esRotulo(variante) ? `rótulo ${variante.slice(ROTULO.length)}` : soloFormato(variante)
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
  const videos = await videosDelProyecto(proyecto.id, 20)
  // Solo originales, y solo lo que esté en el almacén: rotular una derivada
  // sería componer sobre un recorte, y lo que vive en el disco de otra máquina
  // no se puede leer desde aquí. Es la misma condición del botón de adaptar.
  const rotulables = activos.filter((a) => a.kind === 'image' && !a.variant && a.storage_key)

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

      {/* Rotular va justo después de generar porque es el paso siguiente casi
          siempre: casi nada se publica desnudo, lleva un titular encima. */}
      <form action={rotularImagenAction} className="card" style={{ marginBottom: 22 }}>
        <input type="hidden" name="projectId" value={proyecto.id} />
        <input type="hidden" name="slug" value={slug} />
        <h2 style={{ fontSize: 15, margin: '0 0 6px' }}>Poner un titular encima</h2>
        <p className="muted" style={{ margin: '0 0 14px', fontSize: 13.5 }}>
          El texto se compone por el mismo camino que los subtítulos del vídeo, y la foto se encaja
          antes al lienzo que toca en vez de recortarse por el centro. Es FFmpeg y aritmética: no
          gasta cuota ni llama a nadie. Sin foto sale igual, sobre el color de la marca.
        </p>
        <div className="campo">
          <label htmlFor="titulo">Titular</label>
          <input
            id="titulo"
            name="titulo"
            placeholder="Las vacas dan más leche con música clásica"
            maxLength={240}
          />
        </div>
        <div className="campo">
          <label htmlFor="subtitulo">Segunda línea (opcional)</label>
          <input
            id="subtitulo"
            name="subtitulo"
            placeholder="Un estudio de la Universidad de Leicester, medido durante nueve semanas"
            maxLength={500}
          />
        </div>
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
          <div className="campo" style={{ minWidth: 240, flex: 1 }}>
            <label htmlFor="assetId">Sobre qué imagen</label>
            <select id="assetId" name="assetId" defaultValue={rotulables[0]?.id ?? ''}>
              <option value="">Sin foto, solo texto</option>
              {rotulables.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.filename ?? a.id.slice(0, 8)}
                </option>
              ))}
            </select>
          </div>
          <div className="campo" style={{ maxWidth: 220 }}>
            <label htmlFor="formato-rotulo">Lienzo</label>
            <select id="formato-rotulo" name="formato" defaultValue="9:16">
              {LIENZOS.map((l) => (
                <option key={l.key} value={l.key}>
                  {l.etiqueta}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="pie-form">
          <span className="spacer" />
          <BotonEnviar className="principal">Componer rótulo</BotonEnviar>
        </div>
      </form>

      <Subir projectId={proyecto.id} slug={slug} />

      <div className="aviso">
        <b>Lo que pesa más de {tamano(TOPE_BYTES)} se procesa donde está.</b>
        <p>
          El almacén guarda cada archivo identificado por su contenido, así que repetir una subida
          no ocupa el doble; el techo por archivo es de {tamano(TOPE_BYTES)} y un vídeo de verdad no
          cabe. Para esos está el campo de abajo: se indica la ruta de un archivo que ya esté en la
          máquina que ejecuta el trabajo y el sistema hace el resto —lo sonda, extrae el audio, lo
          transcribe, lo entiende y contrasta lo que dices contra lo que este proyecto ha
          investigado—. El vídeo no se mueve de su sitio: lo que viaja a los modelos es su
          transcripción y unos ocho fotogramas.
        </p>
      </div>

      <form action={ingerirVideoAction} className="card" style={{ marginBottom: 22 }}>
        <input type="hidden" name="projectId" value={proyecto.id} />
        <input type="hidden" name="slug" value={slug} />
        <div className="campo" style={{ marginBottom: 10 }}>
          <label htmlFor="filePath">Ruta de un vídeo grande</label>
          <input
            id="filePath"
            name="filePath"
            type="text"
            placeholder="C:\\Users\\...\\mi-video.mp4"
          />
          <p className="ayuda">
            La ruta tal y como la ve la máquina que ejecuta el trabajo, que no siempre es esta.
          </p>
        </div>
        <BotonEnviar className="principal">Procesar vídeo</BotonEnviar>
      </form>

      {/* Solo los renders que de verdad se pueden reproducir: los que están
          en el almacén (`object_key`), no los que solo dejaron un rastro en
          `output_path` de un disco que ya no existe (migración 0026). */}
      {videos.length > 0 ? (
        <section id="videos" style={{ marginBottom: 22 }}>
          <h2 style={{ fontSize: 15, margin: '0 0 10px' }}>Vídeos</h2>
          <div className="lista">
            {videos.map((v) => (
              <div
                className="fila"
                key={v.id}
                style={{ flexDirection: 'column', alignItems: 'stretch' }}
              >
                <video
                  controls
                  preload="metadata"
                  playsInline
                  src={urlObjeto(slug, v.object_key)}
                  style={{ width: '100%', maxWidth: 220, borderRadius: 6, display: 'block' }}
                />
                <p className="mono" style={{ marginTop: 8 }}>
                  {v.aspect}
                  {v.bytes ? ` · ${tam(v.bytes)}` : ''}
                  {v.duration_ms ? ` · ${duracion(v.duration_ms)}` : ''}
                  {' · '}
                  {hace(v.created_at)}
                </p>
                {v.hook ? <p style={{ margin: 0, fontSize: 13.5 }}>{v.hook}</p> : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}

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
                {/* Si está en el almacén se puede abrir, y da igual que sea un
                    PDF o un audio: el nombre es el sitio natural del enlace. */}
                {a.storage_key ? (
                  <b>
                    <a href={urlObjeto(slug, a.storage_key)} target="_blank" rel="noreferrer">
                      {a.filename ?? 'sin nombre'}
                    </a>
                  </b>
                ) : (
                  <b>{a.filename ?? 'sin nombre'}</b>
                )}
                <p className="mono">
                  {tam(a.bytes)}
                  {a.duration_ms ? ` · ${duracion(a.duration_ms)}` : ''}
                  {a.width ? ` · ${a.width}×${a.height}` : ''}
                  {/* Dónde están los bytes. Un activo sin enlace y sin nota
                      parece roto; «en Drive» explica por qué no se abre desde
                      aquí y a la vez que el sistema sí sabe alcanzarlo. */}
                  {a.storage_key ? ' · en el almacén' : a.remote_uri ? ' · en Drive' : ''}
                  {a.variantes ? ` · ${formatosHechos(a.variantes).size} formatos` : ''}
                </p>
              </div>
              {/* Adaptar solo se ofrece sobre el original: una derivada ya es un
                  recorte, y recortar un recorte es perder dos veces. */}
              {a.kind === 'image' && !a.variant && a.storage_key ? (
                <form
                  action={adaptarImagenAction}
                  style={{ display: 'flex', gap: 6, alignItems: 'center' }}
                >
                  <input type="hidden" name="projectId" value={proyecto.id} />
                  <input type="hidden" name="slug" value={slug} />
                  <input type="hidden" name="assetId" value={a.id} />
                  {/* El ajuste lo decide el sistema: recorta cuando se pierde
                      poco y difumina los lados cuando se perdería media imagen.
                      Es una cuenta, no un gusto. */}
                  <input type="hidden" name="ajuste" value="auto" />
                  <select
                    name="formato"
                    aria-label={`Adaptar ${a.filename ?? 'la imagen'} a otro formato`}
                    defaultValue={
                      LIENZOS.find((l) => !formatosHechos(a.variantes).has(l.key))?.key ?? '9:16'
                    }
                    style={{ fontSize: 12.5, padding: '4px 6px' }}
                  >
                    {LIENZOS.map((l) => (
                      <option key={l.key} value={l.key}>
                        {l.etiqueta}
                        {formatosHechos(a.variantes).has(l.key) ? ' · ya está' : ''}
                      </option>
                    ))}
                  </select>
                  <BotonEnviar style={{ fontSize: 12.5, padding: '4px 10px' }}>Adaptar</BotonEnviar>
                </form>
              ) : null}
              {/* «sin transcribir» en una imagen o en un PDF no es información,
                  es ruido: eso no se transcribe nunca. */}
              {a.kind === 'image' ? (
                <span className={`tag ${a.variant ? 'ok' : a.prompt ? 'ok' : ''}`}>
                  {a.variant ? etiquetaDeVariante(a.variant) : a.prompt ? 'generada' : 'imagen'}
                </span>
              ) : a.kind === 'document' ? (
                <span className="tag">documento</span>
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
