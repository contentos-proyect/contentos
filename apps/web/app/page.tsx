import { BotonEnviar } from './ui/boton-enviar'
import Link from 'next/link'
import { runTickNow } from './actions'
import { Cabecera, Kpi, hace } from './ui/piezas'
import { Icon } from './ui/icons'
import { actividadGlobal, avisos, listProjects, systemStatus } from '../lib/queries'

export const dynamic = 'force-dynamic'

/**
 * El panel.
 *
 * Responde a una sola pregunta —«¿está pasando algo y hay algo que dependa de
 * mí?»— antes que a cualquier otra. Todo lo que hay aquí sale de una consulta
 * real; si un número no se puede calcular todavía, no aparece un cero: aparece
 * el módulo diciendo qué le falta.
 */
export default async function Panel() {
  const [proyectos, estado, actividad, pendientesDeMi] = await Promise.all([
    listProjects(),
    systemStatus(),
    actividadGlobal(12),
    avisos(),
  ])

  if (proyectos.length === 0) return <Bienvenida />

  const pendientes = proyectos.reduce((n, p) => n + p.pendingApprovals, 0)
  const errores = proyectos.reduce((n, p) => n + p.errorsToday, 0)
  const eventos = proyectos.reduce((n, p) => n + p.eventsToday, 0)
  const enMarcha = proyectos.reduce((n, p) => n + p.runsOpen, 0)

  const latido =
    estado.secondsSinceTick === null
      ? { cls: 'warn', txt: 'sin arrancar' }
      : estado.healthy
        ? { cls: 'ok', txt: `hace ${estado.secondsSinceTick}s` }
        : { cls: 'err', txt: `hace ${Math.round(estado.secondsSinceTick / 60)} min` }

  return (
    <main>
      <Cabecera
        titulo="Panel"
        lede={`${proyectos.length} ${proyectos.length === 1 ? 'proyecto trabajando' : 'proyectos trabajando'} en paralelo. Cada uno con su propia memoria, sus cuentas y su presupuesto.`}
        acciones={
          <>
            <form action={runTickNow}>
              <BotonEnviar className="ghost">Trabajar ahora</BotonEnviar>
            </form>
            <Link href="/projects/new" className="ghost">
              Nuevo proyecto
            </Link>
          </>
        }
      />

      {estado.secondsSinceTick === null && (
        <div className="aviso warn">
          <b>El sistema todavía no ha dado señales de vida.</b>
          <p>
            En producción lo despierta un reloj cada minuto. Aquí, en local, pulsa{' '}
            <b>Trabajar ahora</b> o deja corriendo <code>npm run worker</code> en otra terminal.
          </p>
        </div>
      )}

      {pendientesDeMi.length > 0 && (
        <section className="seccion">
          <h2>Necesita que mires</h2>
          <div className="lista">
            {pendientesDeMi.map((a) => (
              <Link
                key={a.clave}
                href={a.href}
                className="fila aviso-fila"
                style={{ textDecoration: 'none' }}
              >
                <span className={`punto-aviso ${a.gravedad}`} />
                <div className="cuerpo">
                  <b>{a.titulo}</b>
                  <p>{a.detalle}</p>
                </div>
                {a.cuando && <span className="cuando">{hace(a.cuando)}</span>}
              </Link>
            ))}
          </div>
        </section>
      )}

      <div className="kpis">
        <Kpi n={proyectos.length} et="proyectos activos" />
        <Kpi n={eventos} et="cosas hechas hoy" />
        <Kpi n={enMarcha} et="trabajos en curso" />
        <Kpi n={pendientes} et="esperando tu visto bueno" alerta={pendientes > 0} />
        <Kpi n={errores} et="errores hoy" alerta={errores > 0} />
      </div>

      <div className="status" style={{ marginBottom: 28 }}>
        <span className={`pill ${latido.cls}`}>
          <span className="led" />
          latido&nbsp;<b>{latido.txt}</b>
        </span>
        <span className="pill">
          en cola&nbsp;<b>{estado.queue.ready}</b>
        </span>
        <span className="pill">
          en curso&nbsp;<b>{estado.queue.running}</b>
        </span>
        {estado.queue.dead > 0 && (
          <span className="pill err">
            <span className="led" />
            atascados&nbsp;<b>{estado.queue.dead}</b>
          </span>
        )}
        <span className="pill">
          <b>{estado.usingLocalDb ? 'base local' : 'base en la nube'}</b>
        </span>
      </div>

      <section className="seccion">
        <h2>Proyectos</h2>
        <div className="grid">
          {proyectos.map((p) => (
            <Link key={p.slug} href={`/projects/${p.slug}`} className="card project">
              <div className="between">
                <b>{p.name}</b>
                {p.pendingApprovals > 0 && <span className="tag warn">{p.pendingApprovals}</span>}
                {p.errorsToday > 0 && <span className="tag err">{p.errorsToday} errores</span>}
              </div>
              <div className="metrics">
                <span className="metric">
                  <b>{p.eventsToday}</b> hoy
                </span>
                <span className="metric">
                  <b>{p.runsOpen}</b> en curso
                </span>
                {p.spentCents > 0 && (
                  <span className="metric">
                    <b>{(p.spentCents / 100).toFixed(2)} €</b> este mes
                  </span>
                )}
                {p.spentCents === 0 && <span className="metric">sin coste</span>}
              </div>
            </Link>
          ))}
        </div>
      </section>

      <section className="seccion">
        <div className="between" style={{ marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>Lo último</h2>
          <Link href="/actividad" className="mono muted" style={{ fontSize: 12.5 }}>
            ver todo →
          </Link>
        </div>
        {actividad.length === 0 ? (
          <p className="empty">
            Todavía no ha pasado nada. En cuanto un proyecto tenga fuentes y la investigación
            encendida, esto se llena solo.
          </p>
        ) : (
          <div className="lista linea-tiempo">
            {actividad.map((e) => (
              <div key={e.id} className={`fila ${e.severity}`}>
                <div className="cuerpo">
                  <b>{e.summary}</b>
                  <p>
                    <Link href={`/projects/${e.slug}`}>{e.proyecto}</Link>
                    {e.actor ? ` · ${e.actor}` : ''}
                  </p>
                </div>
                <span className="cuando">{hace(e.at)}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </main>
  )
}

/** Primera vez: una sola cosa que hacer. */
function Bienvenida() {
  return (
    <main>
      <div className="bloqueado" style={{ marginTop: 40 }}>
        <div className="icono">
          <Icon name="rayo" size={34} />
        </div>
        <h2>Bienvenido a ContentOS</h2>
        <p>
          Esto va a ser tu equipo de contenido: investiga, escribe, edita, publica y aprende de los
          resultados. Trabaja con el navegador cerrado y con el ordenador apagado.
        </p>
        <p style={{ marginTop: 14 }}>
          Empieza creando un proyecto. Una marca, un negocio, una afición — lo que sea. Puedes tener
          todos los que quieras y no se mezclan entre ellos.
        </p>
        <div style={{ marginTop: 22 }}>
          <Link href="/projects/new" className="ghost principal" style={{ padding: '9px 18px' }}>
            Crear mi primer proyecto
          </Link>
        </div>
      </div>
    </main>
  )
}
