import { BotonEnviar } from '../../../ui/boton-enviar'
import { agenteAction } from '../../../acciones'
import { Cabecera, cadaCuanto, hace } from '../../../ui/piezas'
import { Icon } from '../../../ui/icons'
import { cargarProyecto, type ParamsProyecto } from '../../../../lib/proyecto'
import { projectSchedules } from '../../../../lib/queries'
import { AGENTES, OPCIONES_INTERVALO } from '../../../../lib/agentes'

export const dynamic = 'force-dynamic'

/**
 * El centro de agentes.
 *
 * Cada tarjeta es un workflow real del motor. Los que se pueden programar
 * traen su selector de frecuencia y lo que se elija se escribe en la tabla de
 * horarios — o sea, el desplegable no es decorativo: es lo que hace que el
 * sistema se despierte solo a esa hora aunque el navegador esté cerrado.
 *
 * Los que aún no existen aparecen apagados y dicen qué les falta. Es más
 * información que esconderlos y menos mentira que fingir que funcionan.
 */
export default async function Agentes({ params }: ParamsProyecto) {
  const { slug } = await params
  const { proyecto } = await cargarProyecto(slug)
  const horarios = await projectSchedules(proyecto.id)
  const porClave = new Map(horarios.map((h) => [h.key, h]))

  const activos = AGENTES.filter(
    (a) => a.scheduleKey && porClave.get(a.scheduleKey)?.enabled,
  ).length

  return (
    <main>
      <Cabecera
        titulo="Agentes"
        migas={proyecto.name}
        lede={
          activos > 0
            ? `${activos} ${activos === 1 ? 'agente trabaja' : 'agentes trabajan'} solo en este proyecto. Siguen funcionando con el navegador cerrado.`
            : 'Ningún agente está trabajando solo todavía. Enciende el que quieras y elige cada cuánto.'
        }
      />

      <div className="lista">
        {AGENTES.map((a) => {
          const horario = a.scheduleKey ? porClave.get(a.scheduleKey) : undefined
          const encendido = Boolean(horario?.enabled)
          const pendiente = a.cadencia === 'pendiente'

          return (
            <div
              key={a.clave}
              className="card"
              style={{ marginBottom: 10, opacity: pendiente ? 0.72 : 1 }}
            >
              <div className="between" style={{ alignItems: 'flex-start', gap: 12 }}>
                <span style={{ color: 'var(--muted)', paddingTop: 2 }}>
                  <Icon name={a.icono} size={18} />
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="between">
                    <b>{a.nombre}</b>
                    {encendido && <span className="tag ok">{cadaCuanto(horario!.interval_s)}</span>}
                    {a.cadencia === 'a-demanda' && <span className="tag">cuando tú lo pidas</span>}
                    {pendiente && <span className="tag">sin construir</span>}
                  </div>
                  <p className="muted" style={{ margin: '4px 0 0', fontSize: 13.5 }}>
                    {a.hace}
                  </p>
                  {pendiente && a.falta && (
                    <p style={{ margin: '8px 0 0', fontSize: 13, color: 'var(--warn)' }}>
                      {a.falta}
                    </p>
                  )}
                  {encendido && horario?.last_run_at && (
                    <p className="muted mono" style={{ margin: '6px 0 0', fontSize: 12 }}>
                      última vez {hace(horario.last_run_at)} · siguiente {hace(horario.next_run_at)}
                    </p>
                  )}
                </div>

                {a.cadencia === 'programable' && a.scheduleKey && (
                  <form action={agenteAction} style={{ flex: 'none' }}>
                    <input type="hidden" name="projectId" value={proyecto.id} />
                    <input type="hidden" name="slug" value={slug} />
                    <input type="hidden" name="key" value={a.scheduleKey} />
                    <input type="hidden" name="workflowKey" value={a.workflowKey} />
                    <div style={{ display: 'flex', gap: 6 }}>
                      <select
                        name="interval"
                        defaultValue={encendido ? String(horario!.interval_s) : '0'}
                        style={{
                          font: 'inherit',
                          fontSize: 13,
                          padding: '6px 8px',
                          borderRadius: 7,
                          border: '1px solid var(--border)',
                          background: 'var(--surface)',
                          color: 'var(--text)',
                        }}
                      >
                        {OPCIONES_INTERVALO.map((o) => (
                          <option key={o.valor} value={o.valor}>
                            {o.texto}
                          </option>
                        ))}
                      </select>
                      <BotonEnviar className="ghost">Guardar</BotonEnviar>
                    </div>
                  </form>
                )}
              </div>
            </div>
          )
        })}
      </div>

      <div className="aviso" style={{ marginTop: 24 }}>
        <b>Cómo funciona esto por dentro.</b>
        <p>
          Encender un agente no deja nada corriendo en tu ordenador: escribe una cita en la base de
          datos. Un reloj en la nube la mira cada minuto y, cuando toca, ejecuta el trabajo. Por eso
          sigue funcionando con el navegador cerrado y con el portátil apagado.
        </p>
      </div>
    </main>
  )
}
