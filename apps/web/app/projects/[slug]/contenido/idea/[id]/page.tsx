import { BotonEnviar } from '../../../../../ui/boton-enviar'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Cabecera, hace } from '../../../../../ui/piezas'
import { cargarProyecto } from '../../../../../../lib/proyecto'
import { ideaDetalle } from '../../../../../../lib/queries'
import { decidirIdeaAction, escribirDesdeIdeaAction } from '../../../../../acciones'
import { etiquetaEstado } from '../../../../../../lib/etiquetas-ui'

export const dynamic = 'force-dynamic'

const FORMATO: Record<string, string> = {
  short: 'vídeo corto',
  long: 'vídeo largo',
  carousel: 'carrusel',
  post: 'publicación',
}

/**
 * Una idea, con lo que la sostiene.
 *
 * El respaldo se enseña completo y con enlace a la fuente. Es la diferencia
 * entre «el sistema propone esto» y «el sistema propone esto PORQUE encontró
 * esto»: sin lo segundo no hay forma de decidir si la idea es buena o si el
 * modelo se vino arriba.
 */
export default async function DetalleIdea({
  params,
}: {
  params: Promise<{ slug: string; id: string }>
}) {
  const { slug, id } = await params
  const { proyecto } = await cargarProyecto(slug)
  const idea = await ideaDetalle(proyecto.id, id)
  if (!idea) notFound()

  const yaEscrita = idea.guiones.length > 0

  return (
    <main className="detalle-idea">
      <Cabecera
        titulo={idea.title}
        migas={
          <>
            <Link href={`/projects/${slug}/contenido`}>Contenido</Link> · idea
          </>
        }
        lede={idea.angle ?? undefined}
        acciones={
          <>
            {idea.status !== 'rejected' && (
              <form action={decidirIdeaAction}>
                <input type="hidden" name="projectId" value={proyecto.id} />
                <input type="hidden" name="slug" value={slug} />
                <input type="hidden" name="ideaId" value={idea.id} />
                <BotonEnviar name="decision" value="rejected" className="ghost peligro">
                  Descartar
                </BotonEnviar>
              </form>
            )}
            {idea.status === 'proposed' && (
              <form action={decidirIdeaAction}>
                <input type="hidden" name="projectId" value={proyecto.id} />
                <input type="hidden" name="slug" value={slug} />
                <input type="hidden" name="ideaId" value={idea.id} />
                <BotonEnviar name="decision" value="approved" className="ghost">
                  Me gusta
                </BotonEnviar>
              </form>
            )}
            {idea.status !== 'rejected' && (
              <form action={escribirDesdeIdeaAction}>
                <input type="hidden" name="projectId" value={proyecto.id} />
                <input type="hidden" name="slug" value={slug} />
                <input type="hidden" name="ideaId" value={idea.id} />
                <BotonEnviar className="principal">
                  {yaEscrita ? 'Escribir otro guion' : 'Escribir el guion'}
                </BotonEnviar>
              </form>
            )}
          </>
        }
      />

      <div className="status" style={{ marginBottom: 24 }}>
        <span
          className={`pill ${idea.status === 'rejected' ? 'err' : idea.status === 'used' ? 'ok' : ''}`}
        >
          <b>{etiquetaEstado(idea.status)}</b>
        </span>
        <span className="pill">{FORMATO[idea.format] ?? idea.format}</span>
        {idea.score !== null && (
          <span className="pill">
            confianza&nbsp;<b>{Math.round(Number(idea.score) * 100)}%</b>
          </span>
        )}
        <span className="pill">propuesta {hace(idea.created_at)}</span>
      </div>

      {idea.rationale && (
        <section className="seccion">
          <h2>Por qué</h2>
          <div className="card">{idea.rationale}</div>
        </section>
      )}

      <section className="seccion">
        <h2>En qué se apoya</h2>
        {idea.respaldo.length === 0 ? (
          <p className="empty">
            El respaldo de esta idea ya no está en la base. Puede que se podara por antigüedad.
          </p>
        ) : (
          <div className="lista">
            {idea.respaldo.map((r) => (
              <div className="fila" key={r.id}>
                <div className="cuerpo">
                  <b>{r.title}</b>
                  {r.summary && <p>{r.summary}</p>}
                </div>
                {r.url && (
                  <a href={r.url} target="_blank" rel="noreferrer" className="cuando">
                    fuente ↗
                  </a>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {yaEscrita && (
        <section className="seccion">
          <h2>Guiones escritos desde aquí</h2>
          <div className="lista">
            {idea.guiones.map((g) => (
              <Link
                className="fila"
                key={g.id}
                href={`/projects/${slug}/contenido/guion/${g.id}`}
                style={{ textDecoration: 'none' }}
              >
                <div className="cuerpo">
                  <b>{g.hook}</b>
                </div>
                <span
                  className={`tag ${g.status === 'rejected' ? 'err' : g.status === 'approved' ? 'ok' : ''}`}
                >
                  {etiquetaEstado(g.status)}
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </main>
  )
}
