import { BotonEnviar } from '../../ui/boton-enviar'
import type { ProjectId } from '@contentos/core'
import { listSources, researchSummary, searchKnowledge } from '@contentos/agents'
import { db } from '../../../lib/engine'
import {
  addSourceAction,
  deleteKnowledgeAction,
  deleteSourceAction,
  researchNowAction,
  toggleResearchAction,
  toggleSourceAction,
} from '../../actions'

function cuando(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  const mins = Math.round((Date.now() - d.getTime()) / 60000)
  if (mins < -1) return `en ${Math.abs(mins)} min`
  if (mins < 1) return 'ahora'
  if (mins < 60) return `hace ${mins} min`
  if (mins < 1440) return `hace ${Math.round(mins / 60)} h`
  return d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })
}

const TIPO_CLAIM: Record<string, string> = {
  fact: 'hecho',
  opinion: 'opinión',
  inference: 'inferencia',
  prediction: 'predicción',
}

export async function ResearchPanel({
  projectId,
  slug,
  query,
  hours,
}: {
  projectId: ProjectId
  slug: string
  query: string
  hours: number
}) {
  const database = await db()
  const [sources, resumen, hallazgos, programacion] = await Promise.all([
    listSources(database, projectId),
    researchSummary(database, projectId, hours),
    searchKnowledge(database, projectId, {
      text: query || undefined,
      sinceHours: hours,
      limit: 40,
    }),
    database.withProject(projectId, (sql) =>
      sql.maybeOne<{ enabled: boolean; interval_s: number; next_run_at: string }>(
        `select enabled, interval_s, next_run_at from schedules where key = 'investigacion'`,
      ),
    ),
  ])

  const activa = programacion?.enabled === true
  const intervalMin = programacion ? Math.round(programacion.interval_s / 60) : 10

  return (
    <>
      <h2>Investigación autónoma</h2>
      <div className="card">
        <div className="between">
          <div>
            <span className={`pill ${activa ? 'ok' : ''}`}>
              {activa && <span className="led" />}
              {activa ? (
                <>
                  activa cada&nbsp;<b>{intervalMin} min</b>
                </>
              ) : (
                'desactivada'
              )}
            </span>{' '}
            {activa && (
              <span className="muted" style={{ fontSize: 13 }}>
                próximo ciclo {cuando(programacion!.next_run_at)}
              </span>
            )}
          </div>
          <div className="research-controles">
            <form action={toggleResearchAction} className="row">
              <input type="hidden" name="projectId" value={projectId} />
              <input type="hidden" name="slug" value={slug} />
              <input type="hidden" name="enable" value={activa ? 'false' : 'true'} />
              {!activa && (
                <label className="research-frecuencia">
                  Cada cuántos minutos
                  <input
                    name="intervalMin"
                    type="number"
                    min={60}
                    step={30}
                    defaultValue={180}
                    style={{ minWidth: 76 }}
                    aria-label="Intervalo de investigación en minutos"
                  />
                </label>
              )}
              <BotonEnviar className={activa ? 'ghost' : ''}>
                {activa ? 'Desactivar' : 'Activar'}
              </BotonEnviar>
            </form>
            <form action={researchNowAction}>
              <input type="hidden" name="projectId" value={projectId} />
              <input type="hidden" name="slug" value={slug} />
              <BotonEnviar className="ghost">Investigar ahora</BotonEnviar>
            </form>
          </div>
        </div>

        {activa && (
          <p className="note">
            A partir de aquí el sistema trabaja solo. Puedes cerrar el navegador y apagar el
            ordenador: el latido vive en la base de datos, no en esta pestaña.
          </p>
        )}

        {sources.length === 0 && (
          <p className="note">
            Añade una fuente para empezar. Un canal RSS permite revisar novedades sin volver a
            descargar el contenido cuando no ha cambiado.
          </p>
        )}

        <div className="metrics">
          <div className="metric">
            <div className="v">{resumen.total}</div>
            <div className="k">hallazgos {hours}h</div>
          </div>
          <div className="metric">
            <div className="v">{resumen.corroborated}</div>
            <div className="k">corroborados</div>
          </div>
          <div className="metric">
            <div className="v">{resumen.enriched}</div>
            <div className="k">clasificados</div>
          </div>
          <div className="metric">
            <div className="v">{sources.filter((s) => s.enabled).length}</div>
            <div className="k">fuentes activas</div>
          </div>
        </div>
      </div>

      <h2>Fuentes</h2>
      <div className="card scroll-x">
        {sources.length > 0 && (
          <table>
            <thead>
              <tr>
                <th>Fuente</th>
                <th>Confianza</th>
                <th>Cadencia</th>
                <th>Acierto</th>
                <th>Próxima</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {sources.map((s) => {
                const acierto =
                  s.fetch_count > 0 ? Math.round((s.yield_count / s.fetch_count) * 100) : null
                return (
                  <tr key={s.id}>
                    <td>
                      <div>{s.label ?? s.uri}</div>
                      <div className="mono muted" style={{ fontSize: 11 }}>
                        {s.uri}
                      </div>
                      {s.last_error != null && (
                        <span className="tag err" style={{ marginTop: 4, display: 'inline-block' }}>
                          error en la última consulta
                        </span>
                      )}
                    </td>
                    <td className="mono">{s.trust_tier}</td>
                    <td className="mono muted">
                      {s.backoff_level > 0 ? `×${2 ** s.backoff_level}` : 'base'}
                    </td>
                    <td className="mono">
                      {acierto === null ? '—' : `${acierto}%`}
                      <span className="muted" style={{ fontSize: 11 }}>
                        {' '}
                        ({s.yield_count}/{s.fetch_count})
                      </span>
                    </td>
                    <td className="muted">{s.enabled ? cuando(s.next_run_at) : 'pausada'}</td>
                    <td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <form action={toggleSourceAction}>
                          <input type="hidden" name="projectId" value={projectId} />
                          <input type="hidden" name="slug" value={slug} />
                          <input type="hidden" name="sourceId" value={s.id} />
                          <BotonEnviar className="ghost">
                            {s.enabled ? 'Pausar' : 'Activar'}
                          </BotonEnviar>
                        </form>
                        <form action={deleteSourceAction}>
                          <input type="hidden" name="projectId" value={projectId} />
                          <input type="hidden" name="slug" value={slug} />
                          <input type="hidden" name="sourceId" value={s.id} />
                          <BotonEnviar
                            className="ghost peligro"
                            confirmar={`¿Eliminar la fuente «${s.label ?? s.uri}»? Lo ya investigado se conserva.`}
                          >
                            Eliminar
                          </BotonEnviar>
                        </form>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}

        <form
          action={addSourceAction}
          className="row"
          style={{ marginTop: sources.length ? 16 : 0 }}
        >
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="slug" value={slug} />
          <div style={{ flex: 1, minWidth: 260 }}>
            <label htmlFor="uri">URL del feed</label>
            <input
              id="uri"
              name="uri"
              type="text"
              placeholder="https://ejemplo.es/feed.xml"
              style={{ width: '100%' }}
              required
            />
          </div>
          <div>
            <label htmlFor="label">Nombre</label>
            <input id="label" name="label" type="text" placeholder="Boletín ganadero" />
          </div>
          <div>
            <label htmlFor="trustTier">Confianza 1-5</label>
            <input
              id="trustTier"
              name="trustTier"
              type="number"
              min={1}
              max={5}
              defaultValue={3}
              style={{ minWidth: 90 }}
            />
          </div>
          <div>
            <label htmlFor="intervalMin">Cada (min)</label>
            <input
              id="intervalMin"
              name="intervalMin"
              type="number"
              min={1}
              defaultValue={15}
              style={{ minWidth: 90 }}
            />
          </div>
          <BotonEnviar>Añadir</BotonEnviar>
        </form>
        <p className="note">
          La confianza limita cuánto puede espaciarse la consulta: una fuente de nivel 1 nunca se
          mira menos de cada cuatro intervalos, aunque lleve semanas sin publicar. Una de nivel 5
          que además calla, se aparta sola.
        </p>
      </div>

      <h2>Hallazgos</h2>
      <div className="card">
        <form className="row" method="get">
          <div style={{ flex: 1, minWidth: 240 }}>
            <label htmlFor="q">Buscar en lo investigado</label>
            <input
              id="q"
              name="q"
              type="text"
              defaultValue={query}
              placeholder="vacas, música clásica, producción…"
              style={{ width: '100%' }}
            />
          </div>
          <div>
            <label htmlFor="h">Últimas horas</label>
            <input
              id="h"
              name="h"
              type="number"
              min={1}
              defaultValue={hours}
              style={{ minWidth: 100 }}
            />
          </div>
          <BotonEnviar>Buscar</BotonEnviar>
        </form>

        {hallazgos.length === 0 ? (
          <div className="empty">
            {query
              ? `Nada sobre "${query}" en las últimas ${hours} horas.`
              : `Sin hallazgos en las últimas ${hours} horas.`}
          </div>
        ) : (
          <div className="stack" style={{ marginTop: 16 }}>
            {hallazgos.map((k) => (
              <div key={k.id} style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                <div className="between">
                  <div style={{ flex: 1 }}>
                    {k.url ? (
                      <a href={k.url} target="_blank" rel="noopener noreferrer">
                        <strong>{k.title}</strong>
                      </a>
                    ) : (
                      <strong>{k.title}</strong>
                    )}
                    {k.summary && (
                      <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>
                        {k.summary.slice(0, 240)}
                        {k.summary.length > 240 ? '…' : ''}
                      </div>
                    )}
                    <div style={{ marginTop: 6, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <span className="tag">{TIPO_CLAIM[k.claim_type] ?? k.claim_type}</span>
                      {k.evidence_count > 1 && (
                        <span className="tag ok">{k.evidence_count} fuentes</span>
                      )}
                      {k.enrichment === 'raw' && <span className="tag">sin clasificar</span>}
                      {k.topics.slice(0, 3).map((t) => (
                        <span className="tag" key={t}>
                          {t}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="muted mono" style={{ whiteSpace: 'nowrap', fontSize: 11 }}>
                    <div>{k.source_label ?? 'fuente desconocida'}</div>
                    <div>
                      {k.published_at
                        ? `publicado ${cuando(k.published_at)}`
                        : `visto ${cuando(k.observed_at)}`}
                    </div>
                    <form action={deleteKnowledgeAction} style={{ marginTop: 6 }}>
                      <input type="hidden" name="projectId" value={projectId} />
                      <input type="hidden" name="slug" value={slug} />
                      <input type="hidden" name="knowledgeId" value={k.id} />
                      <BotonEnviar
                        className="ghost peligro"
                        style={{ fontSize: 11, padding: '3px 8px' }}
                        confirmar={`¿Eliminar el hallazgo «${k.title.slice(0, 80)}»? No se puede deshacer.`}
                      >
                        Eliminar
                      </BotonEnviar>
                    </form>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  )
}
