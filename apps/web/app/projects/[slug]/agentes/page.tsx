import { BotonEnviar } from '../../../ui/boton-enviar'
import { agenteAction, limpiarAudioAction } from '../../../acciones'
import { Cabecera, cadaCuanto, hace } from '../../../ui/piezas'
import { Icon } from '../../../ui/icons'
import { cargarProyecto, type ParamsProyecto } from '../../../../lib/proyecto'
import {
  projectSchedules,
  projectAudioOriginals,
  projectIntegrationHealth,
} from '../../../../lib/queries'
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
  const [audios, integraciones] = await Promise.all([
    projectAudioOriginals(proyecto.id),
    projectIntegrationHealth(proyecto.id),
  ])
  const porClave = new Map(horarios.map((h) => [h.key, h]))

  const activos = AGENTES.filter(
    (a) => a.scheduleKey && porClave.get(a.scheduleKey)?.enabled,
  ).length

  return (
    <main className="agentes">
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

                {a.clave === 'audio' && (
                  <form action={limpiarAudioAction} style={{ flex: 'none' }}>
                    <input type="hidden" name="projectId" value={proyecto.id} />
                    <input type="hidden" name="slug" value={slug} />
                    <select
                      name="assetId"
                      aria-label="Audio original para limpiar"
                      required
                      disabled={!audios.length}
                    >
                      {!audios.length && <option value="">Sube una voz a la Biblioteca</option>}
                      {audios.map((audio) => (
                        <option key={audio.id} value={audio.id}>
                          {audio.filename ?? 'Audio original'}
                        </option>
                      ))}
                    </select>
                    <BotonEnviar disabled={!audios.length}>Limpiar voz</BotonEnviar>
                  </form>
                )}
                {a.cadencia === 'programable' && a.scheduleKey && (
                  <form action={agenteAction} style={{ flex: 'none' }}>
                    <input type="hidden" name="projectId" value={proyecto.id} />
                    <input type="hidden" name="slug" value={slug} />
                    <input type="hidden" name="key" value={a.scheduleKey} />
                    <input type="hidden" name="workflowKey" value={a.workflowKey} />
                    <div style={{ display: 'flex', gap: 6 }}>
                      <select
                        name="interval"
                        aria-label={`Frecuencia de ${a.nombre}`}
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

      <div className="card" style={{ marginTop: 16 }}>
        <h2>Estado de integraciones</h2>
        <p className="muted">
          {integraciones.length
            ? 'Resultado de las últimas comprobaciones; un trabajo terminado no garantiza que su conexión haya funcionado.'
            : 'Todavía no hay comprobaciones registradas. El siguiente ciclo las guardará aquí.'}
        </p>
        {integraciones.map((i) => (
          <p key={i.provider}>
            <span className={i.status === 'ok' ? 'tag ok' : 'tag'}>
              {i.status === 'ok'
                ? 'Operativa'
                : i.status === 'needs_auth'
                  ? 'Requiere conexión'
                  : 'Degradada'}
            </span>{' '}
            {i.provider} · {hace(i.updated_at)}
            {i.consecutive_failures > 0
              ? ` · ${i.consecutive_failures} comprobaciones sin éxito`
              : ''}
          </p>
        ))}
      </div>
      <div className="aviso" style={{ marginTop: 24 }}>
        <b>Cómo funciona esto por dentro.</b>
        <p>
          Encender un agente no deja nada corriendo en tu ordenador: escribe una cita en la base de
          datos. Un reloj en la nube comprueba cada cinco minutos si hace falta trabajar. Por eso
          sigue funcionando con el navegador cerrado y con el portátil apagado.
        </p>
      </div>
    </main>
  )
}
