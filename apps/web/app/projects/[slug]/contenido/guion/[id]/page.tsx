import { BotonEnviar } from '../../../../../ui/boton-enviar'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Cabecera, hace } from '../../../../../ui/piezas'
import { cargarProyecto } from '../../../../../../lib/proyecto'
import { guionDetalle } from '../../../../../../lib/queries'
import { decidirGuionAction, publicarAction } from '../../../../../acciones'
import { etiquetaEstado } from '../../../../../../lib/etiquetas-ui'

export const dynamic = 'force-dynamic'

/**
 * El guion completo, con cada afirmación trazada a su fuente.
 *
 * Un guion rechazado por los guardarraíles se enseña igual, y no se puede
 * aprobar desde aquí. Verlo importa —hay que poder responder «¿qué escribió y
 * por qué no valía?»— pero poder aprobarlo convertiría el guardarraíl en una
 * sugerencia, y el que existe comprueba que ninguna cifra esté inventada.
 */
export default async function DetalleGuion({
  params,
}: {
  params: Promise<{ slug: string; id: string }>
}) {
  const { slug, id } = await params
  const { proyecto } = await cargarProyecto(slug)
  const g = await guionDetalle(proyecto.id, id)
  if (!g) notFound()

  const bloqueado = g.status === 'rejected'
  const porId = new Map(g.respaldo.map((r) => [r.id, r]))

  return (
    <main className="detalle-guion">
      <Cabecera
        titulo="Guion"
        migas={
          <>
            <Link href={`/projects/${slug}/contenido`}>Contenido</Link>
            {g.idea && (
              <>
                {' · '}
                <Link href={`/projects/${slug}/contenido/idea/${g.idea.id}`}>{g.idea.title}</Link>
              </>
            )}
          </>
        }
        acciones={
          !bloqueado && (
            <>
              <form action={decidirGuionAction}>
                <input type="hidden" name="projectId" value={proyecto.id} />
                <input type="hidden" name="slug" value={slug} />
                <input type="hidden" name="scriptId" value={g.id} />
                <BotonEnviar name="decision" value="rejected" className="ghost peligro">
                  Descartar
                </BotonEnviar>
              </form>
              {g.status === 'draft' && (
                <form action={decidirGuionAction}>
                  <input type="hidden" name="projectId" value={proyecto.id} />
                  <input type="hidden" name="slug" value={slug} />
                  <input type="hidden" name="scriptId" value={g.id} />
                  <BotonEnviar name="decision" value="approved" className="ghost">
                    Aprobar
                  </BotonEnviar>
                </form>
              )}
              <form action={publicarAction}>
                <input type="hidden" name="projectId" value={proyecto.id} />
                <input type="hidden" name="slug" value={slug} />
                <BotonEnviar className="principal">Preparar envío</BotonEnviar>
              </form>
            </>
          )
        }
      />

      {bloqueado && (
        <div className="aviso err">
          <b>Este guion no pasó los guardarraíles.</b>
          <p>
            Afirma alguna cifra que no está respaldada por ningún hallazgo de este proyecto, o cita
            algo que no existe aquí. No se puede aprobar a mano: si se pudiera, el guardarraíl sería
            una sugerencia. Descártalo y pide otro.
          </p>
        </div>
      )}

      <div className="status" style={{ marginBottom: 24 }}>
        <span className={`pill ${bloqueado ? 'err' : g.status === 'approved' ? 'ok' : ''}`}>
          <b>{etiquetaEstado(g.status)}</b>
        </span>
        {g.duration_s && <span className="pill">{g.duration_s}s</span>}
        <span className="pill">
          {g.citations.length} {g.citations.length === 1 ? 'cita' : 'citas'}
        </span>
        <span className="pill">escrito {hace(g.created_at)}</span>
      </div>

      <section className="seccion">
        <h2>Gancho</h2>
        <div className="card" style={{ fontSize: 17, lineHeight: 1.5 }}>
          {g.hook}
        </div>
      </section>

      <section className="seccion">
        <h2>Cuerpo</h2>
        {g.sections.map((s, i) => (
          <div className="card" key={i} style={{ marginBottom: 10 }}>
            {s.heading && (
              <b style={{ display: 'block', marginBottom: 4, fontSize: 13, color: 'var(--muted)' }}>
                {s.heading}
              </b>
            )}
            <p style={{ margin: 0, lineHeight: 1.6 }}>{s.text}</p>
          </div>
        ))}
      </section>

      {g.cta && (
        <section className="seccion">
          <h2>Cierre</h2>
          <div className="card">{g.cta}</div>
        </section>
      )}

      <section className="seccion">
        <h2>De dónde sale cada dato</h2>
        {g.citations.length === 0 ? (
          <p className="empty">
            Este guion no cita ningún hallazgo. No siempre hace falta —si no afirma ninguna cifra,
            no hay nada que respaldar— pero conviene mirarlo.
          </p>
        ) : (
          <div className="lista">
            {g.citations.map((c, i) => {
              const fuente = porId.get(c.knowledgeItemId)
              return (
                <div className="fila" key={i}>
                  <div className="cuerpo">
                    <b>{c.text}</b>
                    <p>{fuente ? fuente.title : 'El hallazgo original ya no está en la base.'}</p>
                  </div>
                  {fuente?.url && (
                    <a href={fuente.url} target="_blank" rel="noreferrer" className="cuando">
                      fuente ↗
                    </a>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </section>

      {g.copias.length > 0 && (
        <section className="seccion">
          <h2>Textos por plataforma</h2>
          {g.copias.map((c) => (
            <div className="card" key={c.id} style={{ marginBottom: 10 }}>
              <div className="between" style={{ marginBottom: 6 }}>
                <span className="tag">{c.platform}</span>
              </div>
              <b>{c.title}</b>
              {c.description && (
                <p
                  className="muted"
                  style={{ margin: '6px 0 0', fontSize: 13.5, lineHeight: 1.55 }}
                >
                  {c.description}
                </p>
              )}
              {c.hashtags.length > 0 && (
                <p className="mono muted" style={{ margin: '8px 0 0', fontSize: 12.5 }}>
                  {c.hashtags.join(' ')}
                </p>
              )}
            </div>
          ))}
        </section>
      )}
    </main>
  )
}
