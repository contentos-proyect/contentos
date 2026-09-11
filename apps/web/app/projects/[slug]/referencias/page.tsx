import { BotonEnviar } from '../../../ui/boton-enviar'
import { Cabecera, hace } from '../../../ui/piezas'
import { cargarProyecto, type ParamsProyecto } from '../../../../lib/proyecto'
import { db } from '../../../../lib/engine'
import type { Analisis } from '../../../../lib/analizar-enlace'
import { analizarEnlaceAction, borrarAnalisisAction } from '../../../acciones-enlaces'

export const dynamic = 'force-dynamic'
/** Leer la página y pasarla por el modelo puede llevar medio minuto. */
export const maxDuration = 60

const PROPOSITO: Record<string, string> = {
  competencia: 'Competencia',
  propia: 'Nuestra cuenta',
  referencia: 'Referencia',
}

interface Fila {
  id: string
  url: string
  purpose: string
  platform: string | null
  fetched: { titulo?: string | null; descripcion?: string | null; texto?: string } | null
  notes: string | null
  analysis: Analisis | null
  status: string
  error: string | null
  created_at: string
}

function Lista({ titulo, items }: { titulo: string; items: string[] }) {
  if (!items.length) return null
  return (
    <div>
      <div className="muted" style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
        {titulo}
      </div>
      <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
        {items.map((x, i) => (
          <li key={i}>{x}</li>
        ))}
      </ul>
    </div>
  )
}

/**
 * Enseñarle al sistema pegando enlaces.
 *
 * Cada análisis se convierte también en un hallazgo, así que la próxima tanda
 * de ideas ya sabe qué hace la competencia o qué falla en nuestras redes.
 */
export default async function Referencias({ params }: ParamsProyecto) {
  const { slug } = await params
  const { proyecto } = await cargarProyecto(slug)
  const database = await db()
  const filas = await database.withProject(proyecto.id, (sql) =>
    sql.query<Fila>(
      `select id, url, purpose, platform, fetched, notes, analysis, status, error, created_at
         from link_analyses order by created_at desc limit 50`,
    ),
  )

  return (
    <main>
      <Cabecera
        titulo="Analizar enlaces"
        migas={proyecto.name}
        lede="Pega un enlace de la competencia, de tus redes o de algo que te guste. El sistema lo lee, lo evalúa y lo aprende."
      />

      <div className="card">
        <form action={analizarEnlaceAction} className="stack">
          <input type="hidden" name="projectId" value={proyecto.id} />
          <div className="row">
            <div style={{ flex: 1, minWidth: 260 }}>
              <label htmlFor="url">Enlace</label>
              <input
                id="url"
                name="url"
                type="text"
                required
                placeholder="https://www.instagram.com/cuenta/ o cualquier web"
                style={{ width: '100%' }}
              />
            </div>
            <div>
              <label htmlFor="purpose">¿Qué es?</label>
              <select id="purpose" name="purpose" defaultValue="competencia">
                <option value="competencia">Competencia</option>
                <option value="propia">Nuestra cuenta</option>
                <option value="referencia">Referencia que me gusta</option>
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="notes">Texto de la publicación o notas (opcional)</label>
            <textarea
              id="notes"
              name="notes"
              rows={3}
              placeholder="Pega aquí el texto del post, comentarios, o qué quieres que mire. Ayuda mucho con Instagram y TikTok."
              style={{ width: '100%' }}
            />
          </div>
          <div>
            <BotonEnviar>Analizar</BotonEnviar>
          </div>
        </form>
        <p className="note">
          Instagram, TikTok y Facebook, sin conectar la cuenta, solo enseñan lo que mostrarían en
          una vista previa: nombre, seguidores, número de publicaciones y descripción. Para que el
          análisis vaya a fondo, pega el texto de la publicación en las notas. Las métricas por
          publicación llegarán al conectar cada red en Conexiones.
        </p>
      </div>

      <h2>Análisis</h2>
      {filas.length === 0 ? (
        <div className="card">
          <div className="empty">Todavía no has analizado ningún enlace.</div>
        </div>
      ) : (
        <div className="stack">
          {filas.map((f) => {
            const a = f.analysis
            return (
              <div className="card" key={f.id}>
                <div className="between">
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 4 }}>
                      <span className="tag">{PROPOSITO[f.purpose] ?? f.purpose}</span>
                      {f.platform && <span className="tag">{f.platform}</span>}
                      {a?.puntuacion != null && (
                        <span className={`tag ${a.puntuacion >= 7 ? 'ok' : ''}`}>
                          {a.puntuacion}/10
                        </span>
                      )}
                      {f.status === 'failed' && (
                        <span className="tag err">no se pudo analizar</span>
                      )}
                    </div>
                    <a
                      href={f.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ wordBreak: 'break-all' }}
                    >
                      <strong>{f.fetched?.titulo ?? f.url}</strong>
                    </a>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {hace(f.created_at)}
                    </div>
                  </div>
                  <form action={borrarAnalisisAction}>
                    <input type="hidden" name="projectId" value={proyecto.id} />
                    <input type="hidden" name="analisisId" value={f.id} />
                    <BotonEnviar
                      className="ghost peligro"
                      style={{ fontSize: 12, padding: '4px 10px' }}
                      confirmar="¿Eliminar este análisis? El sistema dejará de tenerlo en cuenta."
                    >
                      Eliminar
                    </BotonEnviar>
                  </form>
                </div>

                {f.error && (
                  <p className="note" style={{ marginTop: 10 }}>
                    {f.error}
                  </p>
                )}

                {a && (
                  <div className="stack" style={{ marginTop: 12 }}>
                    <p style={{ margin: 0 }}>{a.resumen}</p>
                    {a.tono && (
                      <div style={{ fontSize: 13 }}>
                        <span className="muted">Tono: </span>
                        {a.tono}
                      </div>
                    )}
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                        gap: 14,
                      }}
                    >
                      <Lista titulo="Fortalezas" items={a.fortalezas} />
                      <Lista titulo="Debilidades" items={a.debilidades} />
                      <Lista titulo="Qué adaptar" items={a.copiar} />
                      <Lista titulo="Qué evitar" items={a.evitar} />
                      <Lista titulo="Ganchos" items={a.ganchos} />
                      <Lista titulo="Formatos" items={a.formatos} />
                    </div>
                    <Lista titulo="Ideas para nuestro proyecto" items={a.ideas} />
                  </div>
                )}

                {(f.fetched?.descripcion || f.notes) && (
                  <details style={{ marginTop: 10, fontSize: 12 }}>
                    <summary className="muted">Qué se leyó</summary>
                    {f.fetched?.descripcion && <p>{f.fetched.descripcion}</p>}
                    {f.notes && <p style={{ whiteSpace: 'pre-wrap' }}>Notas: {f.notes}</p>}
                  </details>
                )}
              </div>
            )
          })}
        </div>
      )}
    </main>
  )
}
