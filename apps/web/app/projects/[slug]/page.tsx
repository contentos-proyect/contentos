import Link from 'next/link'
import { Cabecera, Kpi, cadaCuanto, euros, hace } from '../../ui/piezas'
import { cargarProyecto, type ParamsProyecto } from '../../../lib/proyecto'
import { projectTimeline, pulsoProyecto } from '../../../lib/queries'
import { encargateAction, trabajarProyectoAction } from '../../acciones'

export const dynamic = 'force-dynamic'

/**
 * El resumen de un proyecto.
 *
 * Contesta «¿esto está vivo y qué ha hecho?» sin obligar a entrar en ninguna
 * sección. Los números salen todos de contar filas reales: si pone que hay 60
 * hallazgos, hay 60 filas en la base de este proyecto y de ningún otro.
 */
export default async function ResumenProyecto({ params }: ParamsProyecto) {
  const { slug } = await params
  const { proyecto, config } = await cargarProyecto(slug)
  const [pulso, timeline] = await Promise.all([
    pulsoProyecto(proyecto.id),
    projectTimeline(proyecto.id, 15),
  ])

  const investigando = config.research.enabled
  const sinConfigurar = !config.identity.description && config.content.topics.length === 0

  return (
    <main>
      <Cabecera
        titulo={proyecto.name}
        migas="Proyecto"
        lede={config.identity.description || 'Este proyecto todavía no tiene descripción.'}
        acciones={
          <>
            <form action={trabajarProyectoAction}>
              <input type="hidden" name="projectId" value={proyecto.id} />
              <button className="ghost" type="submit">
                Trabajar ahora
              </button>
            </form>
            <form action={encargateAction}>
              <input type="hidden" name="projectId" value={proyecto.id} />
              <input type="hidden" name="slug" value={slug} />
              <button className="principal" type="submit">
                Encárgate de esto
              </button>
            </form>
          </>
        }
      />

      {sinConfigurar && (
        <div className="aviso warn">
          <b>A este proyecto le falta contexto.</b>
          <p>
            Sin descripción ni temas, el sistema no sabe de qué buscar ni cómo escribir.{' '}
            <Link href={`/projects/${slug}/ajustes`}>Rellenar su ficha →</Link>
          </p>
        </div>
      )}

      {!investigando && pulso.fuentesActivas === 0 && (
        <div className="aviso">
          <b>La investigación autónoma está apagada.</b>
          <p>
            Es lo que hace que el proyecto trabaje solo mientras tú no estás.{' '}
            <Link href={`/projects/${slug}/investigacion`}>Añadir fuentes y encenderla →</Link>
          </p>
        </div>
      )}

      <div className="kpis">
        <Kpi n={pulso.hallazgos24h} et="hallazgos en 24 h" />
        <Kpi n={pulso.ideas} et="ideas propuestas" />
        <Kpi n={pulso.guiones} et="guiones escritos" />
        <Kpi n={pulso.activos} et="archivos en biblioteca" />
        <Kpi n={pulso.publicaciones} et="publicaciones" />
        <Kpi
          n={pulso.contradicciones}
          et="contradicciones sin resolver"
          alerta={pulso.contradicciones > 0}
        />
      </div>

      <section className="seccion">
        <h2>Cómo está configurado</h2>
        <div className="grid">
          <div className="card">
            <div className="between">
              <b>Investigación</b>
              <span className={`tag ${investigando ? 'ok' : ''}`}>
                {investigando ? cadaCuanto(config.research.baseIntervalSeconds) : 'apagada'}
              </span>
            </div>
            <p className="muted" style={{ margin: '6px 0 0', fontSize: 13 }}>
              {pulso.fuentesActivas} de {pulso.fuentes} fuentes encendidas.
            </p>
          </div>

          <div className="card">
            <div className="between">
              <b>Publicar</b>
              <span className={`tag ${(config.autonomy['PUBLISH'] ?? 1) >= 2 ? 'warn' : ''}`}>
                {(config.autonomy['PUBLISH'] ?? 1) >= 2 ? 'sin preguntar' : 'pide permiso'}
              </span>
            </div>
            <p className="muted" style={{ margin: '6px 0 0', fontSize: 13 }}>
              {(config.autonomy['PUBLISH'] ?? 1) >= 2
                ? 'El sistema puede publicar por su cuenta.'
                : 'Nada sale sin tu visto bueno.'}
            </p>
          </div>

          <div className="card">
            <div className="between">
              <b>Gasto este mes</b>
              <span className="tag ok">{euros(proyecto.spentCents)}</span>
            </div>
            <p className="muted" style={{ margin: '6px 0 0', fontSize: 13 }}>
              {proyecto.spentCents === 0
                ? 'Todo lo que hace cabe en niveles gratuitos.'
                : `Límite: ${proyecto.limitCents > 0 ? euros(proyecto.limitCents) : 'sin fijar'}.`}
            </p>
          </div>
        </div>
      </section>

      <section className="seccion">
        <h2>Lo que ha hecho</h2>
        {timeline.length === 0 ? (
          <p className="empty">Todavía nada. En cuanto tenga trabajo que hacer, aparecerá aquí.</p>
        ) : (
          <div className="lista linea-tiempo">
            {timeline.map((e) => (
              <div key={e.id} className={`fila ${e.severity}`}>
                <div className="cuerpo">
                  <b>{e.summary}</b>
                  <p className="mono">{e.actor ?? e.kind}</p>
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
