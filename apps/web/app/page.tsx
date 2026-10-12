import { BotonEnviar } from './ui/boton-enviar'
import Link from 'next/link'
import { runTickNow } from './actions'
import { hace, Kpi } from './ui/piezas'
import { Icon } from './ui/icons'
import { GinoMascota } from './ui/gino-mascota'
import { GinoChat } from './ui/gino-chat'
import { Atajos } from './ui/atajos'
import { sesionActual } from '../lib/auth'
import {
  actividadGlobal,
  avisos,
  estadoGeneral,
  listProjects,
  systemStatus,
  turnosGinoGlobales,
} from '../lib/queries'

export const dynamic = 'force-dynamic'

/**
 * El inicio de GINO.
 *
 * Alberto lo pidió con estas palabras: «un panel inicial tipo Claude […] que
 * me diga HOLA, ¿QUÉ HACEMOS?, vinculado con todo el proyecto y todas las
 * funciones» (docs/GINO.md). Eso significa que la primera pantalla ya no es
 * la lista de proyectos: es la mascota y la caja de chat. Lo que antes era el
 * panel entero —proyectos y avisos— no desaparece, baja debajo, compacto: la
 * gente que prefiere hacer clic en vez de escribir sigue teniendo su sitio.
 */
export default async function Inicio() {
  const usuario = await sesionActual()
  // El layout ya redirige a /login sin sesión; esto es solo para que TypeScript
  // sepa que aquí abajo `usuario` existe.
  if (!usuario) return null

  const [proyectos, estado, actividad, pendientesDeMi, animo, turnos] = await Promise.all([
    listProjects(),
    systemStatus(),
    actividadGlobal(12),
    avisos(),
    estadoGeneral(),
    turnosGinoGlobales(usuario.id, 12),
  ])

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

  const sugerencias =
    proyectos.length === 0
      ? [
          'vamos a hacer un nuevo proyecto para mi marca',
          '¿qué has hecho esta semana?',
          'prepara contenido para mi cuenta',
        ]
      : [
          'vamos a hacer un nuevo proyecto para…',
          '¿qué has hecho esta semana?',
          'prepara contenido para…',
          'vamos a hacer un nuevo proyecto para la tienda Luna, las competencias son @mimos.kids y @bebeshop, programa la investigación y publica a las 3pm durante 10 días',
        ]

  return (
    <main className="inicio">
      <section className="gino-bienvenida" aria-labelledby="saludo-gino">
        <div className="gino-inicio-cabecera">
          <div className="gino-presentacion">
            <p className="gino-nombre">GINO, tu asistente de contenido</p>
            <h1 id="saludo-gino">
              Una idea tuya.
              <br />
              Todo un equipo detrás.
            </h1>
            <p className="gino-introduccion">
              Conversa, prepara tu próximo vídeo o revisa lo que está en marcha. Tú marcas el rumbo.
            </p>
            <p className="gino-inicio-estado">
              {animo.motivo}
              {animo.proyecto ? ` — ${animo.proyecto}` : ''}
            </p>
          </div>
          <div className="gino-retrato">
            <GinoMascota animo={animo.animo} motivo={animo.motivo} size={180} />
          </div>
        </div>

        <GinoChat turnos={turnos} sugerencias={sugerencias.slice(0, 3)} />
      </section>
      <Atajos proyectos={proyectos} pendientes={pendientes} />

      {proyectos.length === 0 ? (
        <div className="bloqueado" style={{ marginTop: 40 }}>
          <div className="icono">
            <Icon name="rayo" size={34} />
          </div>
          <h2>Bienvenido a ContentOS</h2>
          <p>
            Esto va a ser tu equipo de contenido: investiga, escribe, edita, publica y aprende de
            los resultados. Trabaja con el navegador cerrado y con el ordenador apagado.
          </p>
          <p style={{ marginTop: 14 }}>
            Dile a GINO «vamos a hacer un nuevo proyecto para…», o crea el primero a mano.
          </p>
          <div style={{ marginTop: 22 }}>
            <Link href="/projects/new" className="ghost principal" style={{ padding: '9px 18px' }}>
              Crear mi primer proyecto
            </Link>
          </div>
        </div>
      ) : (
        <div className="gino-compacto">
          <div className="between" style={{ marginBottom: 18 }}>
            <h2 style={{ margin: 0 }}>Tu espacio de trabajo</h2>
            <form action={runTickNow}>
              <BotonEnviar className="ghost">Trabajar ahora</BotonEnviar>
            </form>
          </div>

          {estado.secondsSinceTick === null && (
            <div className="aviso warn">
              <b>El sistema todavía no ha dado señales de vida.</b>
              <p>
                En producción un reloj comprueba cada cinco minutos si hace falta trabajar. Aquí, en
                local, pulsa <b>Trabajar ahora</b> o deja corriendo <code>npm run worker</code> en
                otra terminal.
              </p>
            </div>
          )}

          {pendientesDeMi.length > 0 && (
            <section className="seccion">
              <h2>Requiere tu atención</h2>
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

          <section className="seccion" id="proyectos">
            <h2>Proyectos</h2>
            <div className="grid">
              {proyectos.map((p) => (
                <Link key={p.slug} href={`/projects/${p.slug}`} className="card project">
                  <div className="between">
                    <b>{p.name}</b>
                    {p.pendingApprovals > 0 && (
                      <span className="tag warn">{p.pendingApprovals}</span>
                    )}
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
              <Link href="/projects/new" className="card project" style={{ opacity: 0.75 }}>
                <div className="between">
                  <b>Nuevo proyecto</b>
                  <Icon name="mas" size={16} />
                </div>
              </Link>
            </div>
          </section>

          <section className="seccion">
            <div className="between" style={{ marginBottom: 12 }}>
              <h2 style={{ margin: 0 }}>Lo último</h2>
              <Link href="/actividad" className="mono muted" style={{ fontSize: 12.5 }}>
                Ver toda la actividad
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
        </div>
      )}
    </main>
  )
}
