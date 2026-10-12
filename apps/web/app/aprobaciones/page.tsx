import { BotonEnviar } from '../ui/boton-enviar'
import Link from 'next/link'
import { Cabecera, hace } from '../ui/piezas'
import { Icon } from '../ui/icons'
import { decidirAction } from '../acciones'
import { aprobacionesPendientes } from '../../lib/queries'
import { urlObjeto } from '../../lib/url-objeto'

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
  // El pestillo, leído donde se decide. Sin `PUBLISH_LIVE=true`, aprobar un
  // envío lo SIMULA (`publish/vivo.ts`): decírselo aquí, en el botón, es la
  // diferencia entre «ya está publicado» y descubrir días después que no salió.
  const enVivo = process.env['PUBLISH_LIVE'] === 'true'
  const hayEnvios = pendientes.some((a) => a.capability === 'PUBLISH')

  return (
    <main className="aprobaciones">
      <Cabecera
        titulo="Aprobaciones"
        lede={
          pendientes.length === 0
            ? 'Nada espera tu visto bueno ahora mismo.'
            : `${pendientes.length} ${pendientes.length === 1 ? 'cosa espera' : 'cosas esperan'} a que decidas. Hasta entonces no se mueven.`
        }
      />

      {hayEnvios && !enVivo && (
        <div className="card" style={{ marginBottom: 12, borderColor: 'var(--warn, #b7791f)' }}>
          <b>Modo ensayo: al aprobar, el envío se SIMULA.</b>
          <p className="muted" style={{ margin: '4px 0 0', fontSize: 13.5 }}>
            No sale nada a las redes hasta que se active publicar de verdad (
            <span className="mono">PUBLISH_LIVE</span>). Puedes aprobar para ver el recorrido
            completo sin riesgo.
          </p>
        </div>
      )}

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
              {/* La respuesta a un comentario: qué dijeron, quién, y qué se
                  va a contestar. Se lee entero antes de decir que sí. */}
              {a.comentario && (
                <div style={{ margin: '10px 0 0' }}>
                  <div className="between" style={{ fontSize: 13, gap: 8 }}>
                    <span className="tag">{a.comentario.platform}</span>
                    <b>{a.comentario.autor ?? 'alguien'}</b>
                    {a.comentario.tipo && <span className="tag">{a.comentario.tipo}</span>}
                  </div>
                  <p style={{ margin: '6px 0 0', fontSize: 13.5, whiteSpace: 'pre-wrap' }}>
                    «{a.comentario.texto}»
                  </p>
                  <p className="muted" style={{ margin: '8px 0 2px', fontSize: 12.5 }}>
                    Se va a contestar:
                  </p>
                  <p style={{ margin: 0, fontSize: 13.5, whiteSpace: 'pre-wrap' }}>
                    <b>«{a.comentario.respuesta}»</b>
                  </p>
                  <p className="muted" style={{ margin: '4px 0 0', fontSize: 12.5 }}>
                    <Link href={`/projects/${a.slug}/comentarios`}>
                      Cambiar el texto en la bandeja de comentarios →
                    </Link>
                  </p>
                </div>
              )}
              {a.envios.length > 0 && (
                <div style={{ margin: '10px 0 0' }}>
                  <p className="muted" style={{ margin: '0 0 6px', fontSize: 12.5 }}>
                    {a.envios.length === 1 ? 'Va a salir esto:' : `Van a salir ${a.envios.length}:`}
                  </p>
                  {a.envios.map((e, i) => (
                    <div key={`${e.platform}-${i}`} style={{ padding: '6px 0' }}>
                      <div className="between" style={{ fontSize: 13, gap: 8 }}>
                        <span className="tag">{e.platform}</span>
                        {e.cuenta && <span className="muted mono">{e.cuenta}</span>}
                        <span className="spacer" />
                        {e.programada && (
                          <span className="muted mono">sale {hace(e.programada)}</span>
                        )}
                        {/* Un envío sin archivo va a fallar en la subida. Verlo
                            aquí es verlo cuando todavía se puede renderizar. */}
                        {!e.conVideo && !e.conImagenes && (
                          <span className="tag warn">sin archivo</span>
                        )}
                      </div>
                      <p style={{ margin: '6px 0 0', fontSize: 13.5 }}>
                        <b>{e.titulo}</b>
                      </p>
                      {e.descripcion && (
                        <p className="muted" style={{ margin: '2px 0 0', fontSize: 13 }}>
                          {e.descripcion}
                        </p>
                      )}
                      {e.hashtags.length > 0 && (
                        <p className="muted mono" style={{ margin: '2px 0 0', fontSize: 12 }}>
                          {/* Llegan con y sin almohadilla según quién las
                              escribió; se normaliza al pintar. */}
                          {e.hashtags.map((h) => `#${h.replace(/^#+/, '')}`).join(' ')}
                        </p>
                      )}
                      {/* Lo que va a salir, visto antes de decir que sí: es la
                          única forma honesta de pedir aprobación para un vídeo. */}
                      {e.videoKey && (
                        <video
                          controls
                          preload="metadata"
                          playsInline
                          src={urlObjeto(a.slug, e.videoKey)}
                          style={{
                            width: '100%',
                            maxWidth: 220,
                            borderRadius: 6,
                            display: 'block',
                            marginTop: 8,
                          }}
                        />
                      )}
                    </div>
                  ))}
                  {a.envios.some((e) => !e.conVideo && !e.conImagenes) && (
                    <p className="muted" style={{ margin: '4px 0 0', fontSize: 12.5 }}>
                      Lo marcado como «sin archivo» no tiene vídeo ni imagen que subir y fallará al
                      enviarse.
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
