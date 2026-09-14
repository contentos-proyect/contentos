import { BotonEnviar } from '../ui/boton-enviar'
import Link from 'next/link'
import { Cabecera, hace } from '../ui/piezas'
import { Icon } from '../ui/icons'
import { decidirAction } from '../acciones'
import { aprobacionesPendientes } from '../../lib/queries'

export const dynamic = 'force-dynamic'

const QUE_ES: Record<string, string> = {
  PUBLISH: 'Va a mandar contenido a una red social. Esto no se puede deshacer.',
  DELETE: 'Va a borrar algo de forma permanente.',
  FINANCIAL: 'Va a gastar dinero.',
  ADMIN: 'Va a cambiar algo del propio sistema.',
  WRITE: 'Va a crear o modificar contenido.',
  READ: 'Va a leer una fuente externa.',
}

/**
 * La bandeja de aprobaciones.
 *
 * Es el sitio donde el sistema para y te pregunta. Se muestran todos los
 * proyectos juntos porque la pregunta que responde esta pantalla es «¿hay algo
 * esperándome?», y esa no es por marca.
 *
 * Cada tarjeta dice de QUÉ proyecto es antes que ninguna otra cosa. Aprobar
 * algo creyendo que es de otra marca sería el error más caro que se puede
 * cometer desde una interfaz, y evitarlo es cuestión de que se lea primero.
 */
export default async function Aprobaciones() {
  const pendientes = await aprobacionesPendientes()

  return (
    <main>
      <Cabecera
        titulo="Aprobaciones"
        lede={
          pendientes.length === 0
            ? 'Nada espera tu visto bueno ahora mismo.'
            : `${pendientes.length} ${pendientes.length === 1 ? 'cosa espera' : 'cosas esperan'} a que decidas. Hasta entonces no se mueven.`
        }
      />

      {pendientes.length === 0 ? (
        <div className="bloqueado">
          <div className="icono">
            <Icon name="aprobar" size={30} />
          </div>
          <h2>Todo al día</h2>
          <p>
            Cuando un proyecto quiera hacer algo que necesita tu permiso —publicar, sobre todo—
            aparecerá aquí y se quedará quieto hasta que lo mires.
          </p>
        </div>
      ) : (
        <div className="lista">
          {pendientes.map((a) => (
            <div className="card" key={a.id} style={{ marginBottom: 12 }}>
              <div className="between" style={{ marginBottom: 8 }}>
                <Link href={`/projects/${a.slug}`} className="tag">
                  {a.proyecto}
                </Link>
                <span className={`tag ${a.capability === 'PUBLISH' ? 'warn' : ''}`}>
                  {a.capability}
                </span>
                <span className="spacer" />
                <span className="cuando">pedido {hace(a.requestedAt)}</span>
              </div>

              <b>{a.action}</b>
              <p className="muted" style={{ margin: '4px 0 0', fontSize: 13.5 }}>
                {QUE_ES[a.capability] ?? 'Acción que requiere tu permiso.'}
              </p>
              {a.reason && (
                <p className="muted mono" style={{ margin: '6px 0 0', fontSize: 12 }}>
                  {a.reason}
                </p>
              )}
              {a.envios.length > 0 && (
                <div style={{ margin: '10px 0 0' }}>
                  <p className="muted" style={{ margin: '0 0 6px', fontSize: 12.5 }}>
                    {a.envios.length === 1 ? 'Va a salir esto:' : `Van a salir ${a.envios.length}:`}
                  </p>
                  {a.envios.map((e, i) => (
                    <div
                      key={`${e.platform}-${i}`}
                      className="between"
                      style={{ fontSize: 13, padding: '4px 0', gap: 8 }}
                    >
                      <span className="tag">{e.platform}</span>
                      {e.cuenta && <span className="muted mono">{e.cuenta}</span>}
                      <span className="spacer" />
                      <span
                        style={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          maxWidth: '55%',
                        }}
                      >
                        {e.titulo}
                      </span>
                      {/* Un envío sin archivo va a fallar en la subida. Verlo
                          aquí es verlo cuando todavía se puede renderizar. */}
                      {!e.conVideo && <span className="tag warn">sin vídeo</span>}
                    </div>
                  ))}
                  {a.envios.some((e) => !e.conVideo) && (
                    <p className="muted" style={{ margin: '4px 0 0', fontSize: 12.5 }}>
                      Lo marcado como «sin vídeo» no tiene archivo que subir y fallará al enviarse.
                    </p>
                  )}
                </div>
              )}
              {a.expiresAt && (
                <p className="muted" style={{ margin: '6px 0 0', fontSize: 12.5 }}>
                  Caduca {hace(a.expiresAt)}. Si caduca, no se hace.
                </p>
              )}
              {/* Qué pasa si dices que no. Hace falta decirlo porque ahora
                  rechazar DESHACE: cancela la ejecución y descarta los envíos
                  que se habían dejado escritos mientras esperaba respuesta.
                  Un botón que destruye trabajo preparado no puede parecer un
                  «ya lo veré luego». */}
              <p className="muted" style={{ margin: '6px 0 0', fontSize: 12.5 }}>
                Rechazar cancela la ejecución y descarta lo que estuviera preparado. La nota queda
                guardada con la decisión.
              </p>

              <form action={decidirAction} className="pie-form">
                <input type="hidden" name="projectId" value={a.projectId} />
                <input type="hidden" name="approvalId" value={a.id} />
                <input
                  type="text"
                  name="nota"
                  placeholder="Nota, opcional"
                  style={{
                    font: 'inherit',
                    fontSize: 13,
                    padding: '7px 10px',
                    borderRadius: 7,
                    border: '1px solid var(--border)',
                    background: 'var(--surface)',
                    color: 'var(--text)',
                    flex: 1,
                  }}
                />
                <BotonEnviar name="decision" value="rejected" className="ghost peligro">
                  Rechazar
                </BotonEnviar>
                <BotonEnviar name="decision" value="approved" className="principal">
                  Aprobar
                </BotonEnviar>
              </form>
            </div>
          ))}
        </div>
      )}
    </main>
  )
}
