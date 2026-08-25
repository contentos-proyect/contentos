import Link from 'next/link'
import { Cabecera, hace } from '../../../ui/piezas'
import { Icon } from '../../../ui/icons'
import { cargarProyecto, type ParamsProyecto } from '../../../../lib/proyecto'
import { publicacionesProyecto } from '../../../../lib/queries'
import { cancelarPublicacionAction, programarAction } from '../../../acciones'

export const dynamic = 'force-dynamic'

/**
 * La agenda de salidas.
 *
 * Es una agenda por días, no una parrilla de mes con arrastre. La decisión es
 * deliberada: el arrastre exige JavaScript de cliente y bastante código, y lo
 * que hace falta responder aquí —«¿qué sale, cuándo, y puedo cambiarlo?»— se
 * responde igual de bien con una lista por días y un campo de fecha. Cuando
 * haya suficiente volumen para que una lista se quede corta, la parrilla se
 * añade encima de estos mismos datos.
 *
 * Lo que YA está programado y lo que está esperando fecha se enseñan juntos,
 * porque el error que importa evitar es que algo se quede sin fecha sin que
 * nadie se dé cuenta.
 */

function claveDia(iso: string | null): string {
  if (!iso) return 'sin-fecha'
  return new Date(iso).toISOString().slice(0, 10)
}

function tituloDia(clave: string): string {
  if (clave === 'sin-fecha') return 'Sin fecha asignada'
  const d = new Date(`${clave}T12:00:00`)
  const hoy = new Date().toISOString().slice(0, 10)
  const manana = new Date(Date.now() + 86400000).toISOString().slice(0, 10)
  if (clave === hoy) return 'Hoy'
  if (clave === manana) return 'Mañana'
  return d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })
}

/** El valor que espera un input datetime-local, en hora local. */
function paraInput(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000)
  return local.toISOString().slice(0, 16)
}

const MOVIBLE = new Set(['planned', 'approved', 'awaiting_approval'])

export default async function Calendario({ params }: ParamsProyecto) {
  const { slug } = await params
  const { proyecto } = await cargarProyecto(slug)
  const { publicaciones, canales } = await publicacionesProyecto(proyecto.id)

  const pendientes = publicaciones.filter((p) => MOVIBLE.has(p.state))
  const salidas = publicaciones.filter((p) => !MOVIBLE.has(p.state))

  const porDia = new Map<string, typeof pendientes>()
  for (const p of pendientes) {
    const k = claveDia(p.scheduled_for)
    porDia.set(k, [...(porDia.get(k) ?? []), p])
  }
  // Sin fecha va primero: es lo que hay que resolver.
  const dias = [...porDia.keys()].sort((a, b) =>
    a === 'sin-fecha' ? -1 : b === 'sin-fecha' ? 1 : a.localeCompare(b),
  )

  return (
    <main>
      <Cabecera
        titulo="Calendario"
        migas={proyecto.name}
        lede="Qué va a salir y cuándo. Lo que no tenga fecha sale en cuanto se apruebe."
      />

      {canales === 0 && (
        <div className="aviso warn">
          <b>No hay ninguna cuenta conectada.</b>
          <p>
            Se puede programar igualmente, pero nada saldrá hasta que haya dónde publicar.{' '}
            <Link href={`/projects/${slug}/conexiones`}>Ver conexiones →</Link>
          </p>
        </div>
      )}

      {pendientes.length === 0 ? (
        <div className="bloqueado">
          <div className="icono">
            <Icon name="calendario" size={30} />
          </div>
          <h2>Nada en cola</h2>
          <p>
            Cuando prepares el envío de un guion aparecerá aquí y podrás ponerle fecha antes de que
            salga.
          </p>
        </div>
      ) : (
        dias.map((dia) => (
          <section className="seccion" key={dia}>
            <h2 style={{ textTransform: 'capitalize' }}>
              {tituloDia(dia)}
              {dia === 'sin-fecha' && (
                <span className="tag warn" style={{ marginLeft: 8 }}>
                  sale en cuanto se apruebe
                </span>
              )}
            </h2>
            {porDia.get(dia)!.map((p) => (
              <div className="card" key={p.id} style={{ marginBottom: 10 }}>
                <div className="between" style={{ marginBottom: 8 }}>
                  <span className="tag">{p.platform}</span>
                  <b style={{ flex: 1, minWidth: 0 }}>{p.title}</b>
                  <span className={`tag ${p.state === 'awaiting_approval' ? 'warn' : ''}`}>
                    {p.state === 'awaiting_approval' ? 'espera permiso' : p.state}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <form
                    action={programarAction}
                    style={{ display: 'flex', gap: 8, alignItems: 'center' }}
                  >
                    <input type="hidden" name="projectId" value={proyecto.id} />
                    <input type="hidden" name="slug" value={slug} />
                    <input type="hidden" name="publicationId" value={p.id} />
                    <input
                      type="datetime-local"
                      name="cuando"
                      defaultValue={paraInput(p.scheduled_for)}
                      style={{
                        font: 'inherit',
                        fontSize: 13,
                        padding: '6px 8px',
                        borderRadius: 7,
                        border: '1px solid var(--border)',
                        background: 'var(--surface)',
                        color: 'var(--text)',
                      }}
                    />
                    <button type="submit" className="ghost">
                      Programar
                    </button>
                  </form>
                  <form action={cancelarPublicacionAction}>
                    <input type="hidden" name="projectId" value={proyecto.id} />
                    <input type="hidden" name="slug" value={slug} />
                    <input type="hidden" name="publicationId" value={p.id} />
                    <button type="submit" className="ghost peligro">
                      Cancelar
                    </button>
                  </form>
                </div>
              </div>
            ))}
          </section>
        ))
      )}

      {salidas.length > 0 && (
        <section className="seccion">
          <h2>Ya resuelto</h2>
          <div className="lista">
            {salidas.slice(0, 15).map((p) => (
              <div className="fila" key={p.id}>
                <span className="tag">{p.platform}</span>
                <div className="cuerpo">
                  <b>{p.title}</b>
                </div>
                <span className={`tag ${p.state === 'published' ? 'ok' : 'err'}`}>{p.state}</span>
                <span className="cuando">{hace(p.published_at ?? p.created_at)}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </main>
  )
}
