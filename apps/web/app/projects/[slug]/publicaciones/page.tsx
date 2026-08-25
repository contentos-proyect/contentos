import Link from 'next/link'
import { Cabecera, hace } from '../../../ui/piezas'
import { cargarProyecto, type ParamsProyecto } from '../../../../lib/proyecto'
import { publicacionesProyecto } from '../../../../lib/queries'

export const dynamic = 'force-dynamic'

const ESTADOS: Record<string, { txt: string; cls: string; explica?: string }> = {
  planned: { txt: 'preparada', cls: '' },
  awaiting_approval: { txt: 'esperando permiso', cls: 'warn' },
  approved: { txt: 'lista para salir', cls: '' },
  publishing: {
    txt: 'en el aire',
    cls: 'warn',
    explica:
      'Se mandó pero todavía no hay confirmación. El sistema lo comprobará antes de repetir.',
  },
  published: { txt: 'publicada', cls: 'ok' },
  failed: { txt: 'falló', cls: 'err' },
  cancelled: { txt: 'cancelada', cls: '' },
  needs_review: {
    txt: 'necesita que mires',
    cls: 'err',
    explica: 'No se pudo averiguar si llegó. No se reintenta solo para no publicar dos veces.',
  },
}

/**
 * El historial de envíos, con su estado REAL.
 *
 * «En el aire» y «necesita que mires» son estados de verdad, no adornos: el
 * primero es el hueco entre haber mandado algo y saber que llegó, y el segundo
 * es cuando la plataforma no permite averiguarlo. Enseñar los dos como «falló»
 * llevaría a reintentar a ciegas, que es como se publica dos veces.
 */
export default async function Publicaciones({ params }: ParamsProyecto) {
  const { slug } = await params
  const { proyecto } = await cargarProyecto(slug)
  const { publicaciones, canales } = await publicacionesProyecto(proyecto.id)

  return (
    <main>
      <Cabecera
        titulo="Publicaciones"
        migas={proyecto.name}
        lede="Todo lo que ha salido o va a salir de este proyecto, y a dónde."
      />

      {canales === 0 && (
        <div className="aviso warn">
          <b>Este proyecto no tiene ninguna cuenta conectada.</b>
          <p>
            Sin cuentas no hay dónde publicar.{' '}
            <Link href={`/projects/${slug}/conexiones`}>Conectar una →</Link>
          </p>
        </div>
      )}

      {publicaciones.length === 0 ? (
        <p className="empty">
          Todavía no se ha preparado ningún envío. Cuando haya un guion listo y una cuenta
          conectada, aparecerán aquí antes de salir.
        </p>
      ) : (
        <div className="lista">
          {publicaciones.map((p) => {
            const e = ESTADOS[p.state] ?? { txt: p.state, cls: '' }
            return (
              <div className="fila" key={p.id}>
                <span className="tag">{p.platform}</span>
                <div className="cuerpo">
                  <b>{p.title}</b>
                  <p>
                    {e.explica ??
                      (p.external_url ? p.external_url : `visibilidad: ${p.visibility}`)}
                    {p.last_error?.motivo ? ` · ${p.last_error.motivo}` : ''}
                  </p>
                </div>
                <span className={`tag ${e.cls}`}>{e.txt}</span>
                <span className="cuando">{hace(p.published_at ?? p.created_at)}</span>
              </div>
            )
          })}
        </div>
      )}
    </main>
  )
}
