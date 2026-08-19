import { createProject, runTickNow } from './actions'
import { listProjects, systemStatus } from '../lib/queries'

export const dynamic = 'force-dynamic'

function euros(cents: number): string {
  return (cents / 100).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' })
}

export default async function Home() {
  const [projects, status] = await Promise.all([listProjects(), systemStatus()])

  const latido =
    status.secondsSinceTick === null
      ? { cls: 'warn', text: 'sin latido todavía' }
      : status.healthy
        ? { cls: 'ok', text: `hace ${status.secondsSinceTick}s` }
        : { cls: 'err', text: `hace ${Math.round(status.secondsSinceTick / 60)} min` }

  return (
    <main>
      <h1>Panel</h1>
      <p className="lede">
        Cada proyecto es una entidad autónoma con su propia memoria, sus cuentas y su presupuesto.
        Nada se comparte entre ellos salvo autorización explícita.
      </p>

      <div className="status">
        <span className={`pill ${latido.cls}`}>
          <span className="led" />
          latido&nbsp;<b>{latido.text}</b>
        </span>
        <span className="pill">
          en cola&nbsp;<b>{status.queue.ready}</b>
        </span>
        <span className="pill">
          en curso&nbsp;<b>{status.queue.running}</b>
        </span>
        <span className={`pill ${status.queue.dead > 0 ? 'err' : ''}`}>
          {status.queue.dead > 0 && <span className="led" />}
          muertos&nbsp;<b>{status.queue.dead}</b>
        </span>
        {status.pendingApprovals > 0 && (
          <span className="pill warn">
            <span className="led" />
            esperando tu visto bueno&nbsp;<b>{status.pendingApprovals}</b>
          </span>
        )}
        <span className="pill">
          <b>{status.usingLocalDb ? 'PGlite local' : 'Postgres remoto'}</b>
        </span>
        <span className="spacer" />
        <form action={runTickNow}>
          <button className="ghost" type="submit">
            Forzar latido
          </button>
        </form>
      </div>

      {status.secondsSinceTick === null && (
        <p className="note">
          El latido lo dispara <span className="mono">pg_cron</span> cada minuto en producción. En
          local, pulsa «Forzar latido» o deja corriendo <span className="mono">npm run worker</span>
          .
        </p>
      )}

      <h2>Proyectos</h2>
      {projects.length === 0 ? (
        <div className="card empty">
          Todavía no hay proyectos. Crea el primero abajo — no hace falta tocar código.
        </div>
      ) : (
        <div className="grid">
          {projects.map((p) => (
            <a className="card project" key={p.id} href={`/projects/${p.slug}`}>
              <div className="between">
                <div>
                  <div className="name">{p.name}</div>
                  <div className="slug">{p.slug}</div>
                </div>
                {p.status !== 'active' && <span className="tag warn">{p.status}</span>}
              </div>
              <div className="metrics">
                <div className="metric">
                  <div className="v">{p.runsOpen}</div>
                  <div className="k">abiertas</div>
                </div>
                <div className="metric">
                  <div className="v">{p.eventsToday}</div>
                  <div className="k">eventos 24h</div>
                </div>
                <div className={`metric ${p.errorsToday > 0 ? 'bad' : ''}`}>
                  <div className="v">{p.errorsToday}</div>
                  <div className="k">errores</div>
                </div>
                <div className="metric">
                  <div className="v">{euros(p.spentCents)}</div>
                  <div className="k">gasto mes</div>
                </div>
              </div>
            </a>
          ))}
        </div>
      )}

      <h2>Nuevo proyecto</h2>
      <div className="card">
        <form action={createProject} className="row">
          <div>
            <label htmlFor="name">Nombre</label>
            <input id="name" name="name" type="text" placeholder="Vacas" required />
          </div>
          <div>
            <label htmlFor="slug">Identificador (opcional)</label>
            <input id="slug" name="slug" type="text" placeholder="vacas" />
          </div>
          <button type="submit">Crear</button>
        </form>
        <p className="note">
          Se crean su configuración versionada, su presupuesto y su programación de mantenimiento.
          Todo son filas: añadir un proyecto nunca requiere desplegar.
        </p>
      </div>
    </main>
  )
}
