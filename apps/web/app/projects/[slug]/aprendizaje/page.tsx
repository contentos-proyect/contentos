import { Bloqueado, Cabecera, hace } from '../../../ui/piezas'
import { cargarProyecto, type ParamsProyecto } from '../../../../lib/proyecto'
import { moduloPorSlug } from '../../../../lib/modules'
import { historialConfig } from '../../../../lib/queries'

export const dynamic = 'force-dynamic'

/**
 * Aprendizaje.
 *
 * El agente que saca conclusiones de las métricas todavía no existe, pero el
 * historial de cambios de la ficha SÍ, y es exactamente el sitio donde esos
 * cambios van a quedar registrados. Enseñarlo ya tiene dos ventajas: sirve
 * desde hoy para ver qué has cambiado tú, y deja claro que cuando el sistema
 * empiece a ajustarse solo, quedará escrito igual.
 */
export default async function Aprendizaje({ params }: ParamsProyecto) {
  const { slug } = await params
  const { proyecto } = await cargarProyecto(slug)
  const modulo = moduloPorSlug('aprendizaje')!
  const historial = await historialConfig(proyecto.id)

  return (
    <main>
      <Cabecera
        titulo="Aprendizaje"
        migas={proyecto.name}
        lede="Todo cambio en cómo trabaja este proyecto queda registrado con su motivo y su autor."
      />

      <Bloqueado
        modulo={modulo}
        pasos={[
          'Aprender de cero datos no es aprender: hace falta analítica real primero.',
          'El registro donde quedarán esos aprendizajes ya funciona y lo tienes abajo.',
          'Cuando el sistema cambie algo por su cuenta, aparecerá aquí firmado por él y no por ti.',
        ]}
      />

      <section className="seccion" style={{ marginTop: 32 }}>
        <h2>Historial de cambios</h2>
        {historial.length === 0 ? (
          <p className="empty">Todavía no hay cambios registrados.</p>
        ) : (
          <div className="lista linea-tiempo">
            {historial.map((h) => (
              <div className="fila" key={h.revision}>
                <div className="cuerpo">
                  <b>{h.reason ?? 'sin motivo indicado'}</b>
                  <p className="mono">
                    revisión {h.revision} · {h.changed_by}
                  </p>
                </div>
                <span className="cuando">{hace(h.created_at)}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </main>
  )
}
