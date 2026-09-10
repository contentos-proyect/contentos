import { BotonEnviar } from '../../../ui/boton-enviar'
import Link from 'next/link'
import { Cabecera, Kpi, hace } from '../../../ui/piezas'
import { Icon } from '../../../ui/icons'
import { cargarProyecto, type ParamsProyecto } from '../../../../lib/proyecto'
import { analiticaProyecto } from '../../../../lib/queries'
import { analizarAction } from '../../../acciones'

export const dynamic = 'force-dynamic'

const num = (v: number | null) => (v === null ? '—' : v.toLocaleString('es-ES'))

/**
 * Cómo va lo publicado.
 *
 * Las publicaciones sin medir salen igualmente, con guiones donde no hay dato.
 * Un guion es información —«esto se publicó y no sabemos cómo fue»— y un cero
 * sería mentira. La diferencia importa además aguas abajo: el analizador
 * descarta las filas sin dato en vez de meterlas en la media como si hubieran
 * fracasado.
 */
export default async function Analitica({ params }: ParamsProyecto) {
  const { slug } = await params
  const { proyecto } = await cargarProyecto(slug)
  const a = await analiticaProyecto(proyecto.id)

  return (
    <main>
      <Cabecera
        titulo="Analítica"
        migas={proyecto.name}
        lede="Qué ha hecho cada pieza publicada. De aquí sale lo que el sistema aprende."
        acciones={
          a.publicadas > 0 && (
            <form action={analizarAction}>
              <input type="hidden" name="projectId" value={proyecto.id} />
              <input type="hidden" name="slug" value={slug} />
              <BotonEnviar className="ghost">Recoger métricas ahora</BotonEnviar>
            </form>
          )
        }
      />

      {a.publicadas === 0 ? (
        <div className="bloqueado">
          <div className="icono">
            <Icon name="grafico" size={30} />
          </div>
          <h2>Todavía no hay nada publicado</h2>
          <p>
            La analítica mide lo que ha salido. El circuito completo —recoger números de cada
            plataforma, guardarlos como instantáneas y buscar patrones— ya está hecho y probado;
            solo le falta material.
          </p>
          <div style={{ marginTop: 20 }}>
            <Link href={`/projects/${slug}/conexiones`} className="ghost">
              Ver qué hace falta para publicar →
            </Link>
          </div>
        </div>
      ) : (
        <>
          <div className="kpis">
            <Kpi n={a.publicadas} et="publicaciones" />
            <Kpi n={a.medidas} et="con métricas" alerta={a.medidas === 0} />
            <Kpi n={a.totales.views.toLocaleString('es-ES')} et="visitas" />
            <Kpi n={a.totales.reach.toLocaleString('es-ES')} et="alcance" />
            <Kpi n={a.totales.interacciones.toLocaleString('es-ES')} et="interacciones" />
          </div>

          {a.medidas === 0 && (
            <div className="aviso warn">
              <b>Hay publicaciones, pero ninguna plataforma ha dado números.</b>
              <p>
                Es lo normal con el canal de ensayo, que no publica en ninguna parte y por tanto no
                inventa métricas. Con una cuenta real conectada, esta tabla se llena sola.
              </p>
            </div>
          )}

          <div className="scroll-x">
            <table>
              <thead>
                <tr>
                  <th>Pieza</th>
                  <th>Dónde</th>
                  <th style={{ textAlign: 'right' }}>Visitas</th>
                  <th style={{ textAlign: 'right' }}>Alcance</th>
                  <th style={{ textAlign: 'right' }}>Me gusta</th>
                  <th style={{ textAlign: 'right' }}>Comentarios</th>
                  <th style={{ textAlign: 'right' }}>Retención</th>
                  <th>Medido</th>
                </tr>
              </thead>
              <tbody>
                {a.filas.map((f) => (
                  <tr key={f.publicationId}>
                    <td>{f.title}</td>
                    <td>
                      <span className="tag">{f.platform}</span>
                    </td>
                    <td style={{ textAlign: 'right' }}>{num(f.views)}</td>
                    <td style={{ textAlign: 'right' }}>{num(f.reach)}</td>
                    <td style={{ textAlign: 'right' }}>{num(f.likes)}</td>
                    <td style={{ textAlign: 'right' }}>{num(f.comments)}</td>
                    <td style={{ textAlign: 'right' }}>
                      {f.retention === null ? '—' : `${Math.round(f.retention * 100)}%`}
                    </td>
                    <td className="muted">{f.medidoAt ? hace(f.medidoAt) : 'sin medir'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="aviso" style={{ marginTop: 22 }}>
            <b>Cada medición se guarda como una foto, no se sobrescribe.</b>
            <p>
              Un vídeo hace la mitad de sus visitas en dos días y sigue sumando durante meses. Con
              una sola fila actualizada no se podría distinguir «arrancó fuerte» de «arrancó flojo y
              remontó», y esa diferencia es justo la que interesa aprender.{' '}
              <Link href={`/projects/${slug}/aprendizaje`}>Ver qué ha aprendido →</Link>
            </p>
          </div>
        </>
      )}
    </main>
  )
}
