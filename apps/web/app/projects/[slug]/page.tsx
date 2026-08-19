import { notFound } from 'next/navigation'
import { ResearchPanel } from './research'
import { decideApproval } from '../../actions'
import { db } from '../../../lib/engine'
import {
  absenceDigest,
  findProjectBySlug,
  projectRuns,
  projectSchedules,
  projectTimeline,
} from '../../../lib/queries'

export const dynamic = 'force-dynamic'

const STATUS_TAG: Record<string, string> = {
  succeeded: 'ok',
  failed: 'err',
  cancelled: 'err',
  awaiting_approval: 'warn',
  running: '',
  pending: '',
}

function cuando(iso: string): string {
  const d = new Date(iso)
  const mins = Math.round((Date.now() - d.getTime()) / 60000)
  if (mins < 1) return 'ahora'
  if (mins < 60) return `hace ${mins} min`
  if (mins < 1440) return `hace ${Math.round(mins / 60)} h`
  return d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })
}

export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { slug } = await params
  const sp = await searchParams
  const consulta = typeof sp['q'] === 'string' ? sp['q'] : ''
  const ventanaHoras = Math.min(720, Math.max(1, Number(sp['h'] ?? 24) || 24))
  const project = await findProjectBySlug(slug)
  if (!project) notFound()

  const database = await db()
  const [digest, schedules, runs, timeline, approvals] = await Promise.all([
    absenceDigest(project.id),
    projectSchedules(project.id),
    projectRuns(project.id),
    projectTimeline(project.id, 40),
    database.withProject(project.id, (sql) =>
      sql.query<{
        id: string
        action: string
        capability: string
        reason: string
        requested_at: string
      }>(
        `select id, action, capability, reason, requested_at from approvals
          where status = 'pending' order by requested_at desc`,
      ),
    ),
  ])

  return (
    <main>
      <h1>{project.name}</h1>
      <p className="lede">
        <span className="mono">{project.slug}</span> · creado el{' '}
        {new Date(project.createdAt).toLocaleDateString('es-ES')}
      </p>

      <h2>Durante tu ausencia · últimas 24 h</h2>
      <div className="card">
        {digest.total === 0 ? (
          <div className="empty">
            Nada todavía. Cuando la investigación autónoma esté activa (fase 2), aquí aparecerá lo
            que el sistema hizo mientras no estabas.
          </div>
        ) : (
          <>
            <div className="metrics" style={{ borderTop: 'none', paddingTop: 0, marginTop: 0 }}>
              <div className="metric">
                <div className="v">{digest.total}</div>
                <div className="k">eventos</div>
              </div>
              <div className={`metric ${digest.errors > 0 ? 'bad' : ''}`}>
                <div className="v">{digest.errors}</div>
                <div className="k">errores</div>
              </div>
              {digest.byKind.slice(0, 4).map((k) => (
                <div className="metric" key={k.kind}>
                  <div className="v">{k.n}</div>
                  <div className="k">{k.kind.replace(/^[a-z]+\./, '')}</div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {approvals.length > 0 && (
        <>
          <h2>Esperando tu decisión</h2>
          <div className="stack">
            {approvals.map((a) => (
              <div className="card between" key={a.id}>
                <div>
                  <div>
                    <span className="tag warn">{a.capability}</span>{' '}
                    <span className="mono">{a.action}</span>
                  </div>
                  <div className="muted" style={{ fontSize: 13, marginTop: 5 }}>
                    {a.reason}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <form action={decideApproval}>
                    <input type="hidden" name="approvalId" value={a.id} />
                    <input type="hidden" name="projectId" value={project.id} />
                    <input type="hidden" name="slug" value={project.slug} />
                    <input type="hidden" name="decision" value="approve" />
                    <button type="submit">Aprobar</button>
                  </form>
                  <form action={decideApproval}>
                    <input type="hidden" name="approvalId" value={a.id} />
                    <input type="hidden" name="projectId" value={project.id} />
                    <input type="hidden" name="slug" value={project.slug} />
                    <input type="hidden" name="decision" value="reject" />
                    <button className="ghost" type="submit">
                      Rechazar
                    </button>
                  </form>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      <ResearchPanel
        projectId={project.id}
        slug={project.slug}
        query={consulta}
        hours={ventanaHoras}
      />

      <h2>Programaciones</h2>
      <div className="card scroll-x">
        {schedules.length === 0 ? (
          <div className="empty">Sin programaciones.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Clave</th>
                <th>Workflow</th>
                <th>Cada</th>
                <th>Próxima</th>
                <th>Última</th>
              </tr>
            </thead>
            <tbody>
              {schedules.map((s) => (
                <tr key={s.key}>
                  <td className="mono">{s.key}</td>
                  <td className="mono muted">{s.workflow_key}</td>
                  <td>{Math.round(s.interval_s / 60)} min</td>
                  <td className="muted">{cuando(s.next_run_at)}</td>
                  <td className="muted">{s.last_run_at ? cuando(s.last_run_at) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <h2>Ejecuciones</h2>
      <div className="card scroll-x">
        {runs.length === 0 ? (
          <div className="empty">Ninguna ejecución todavía.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Workflow</th>
                <th>Estado</th>
                <th>Pasos</th>
                <th>Cuándo</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id}>
                  <td className="mono">{r.workflow_key}</td>
                  <td>
                    <span className={`tag ${STATUS_TAG[r.status] ?? ''}`}>{r.status}</span>
                  </td>
                  <td className="mono muted">
                    {r.steps_done}/{r.steps_total}
                  </td>
                  <td className="muted">{cuando(r.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <h2>Cronología</h2>
      <div className="card scroll-x">
        {timeline.length === 0 ? (
          <div className="empty">Sin actividad registrada.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Cuándo</th>
                <th>Tipo</th>
                <th>Quién</th>
                <th>Qué</th>
              </tr>
            </thead>
            <tbody>
              {timeline.map((e) => (
                <tr key={e.id}>
                  <td className="muted" style={{ whiteSpace: 'nowrap' }}>
                    {cuando(e.at)}
                  </td>
                  <td>
                    <span
                      className={`tag ${e.severity === 'error' ? 'err' : e.severity === 'warn' ? 'warn' : ''}`}
                    >
                      {e.kind}
                    </span>
                  </td>
                  <td className="mono muted">{e.actor}</td>
                  <td>{e.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </main>
  )
}
