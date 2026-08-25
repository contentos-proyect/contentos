import Link from 'next/link'
import { Cabecera, hace } from '../ui/piezas'
import { actividadGlobal } from '../../lib/queries'

export const dynamic = 'force-dynamic'

/**
 * Todo lo que ha hecho el sistema, en orden y sin filtrar.
 *
 * Es la pantalla que contesta «¿esto está trabajando de verdad?». Cruza
 * proyectos a propósito —es la vista del dueño— pero solo muestra el hecho de
 * que algo pasó: el contenido de cada proyecto sigue dentro de su proyecto.
 */
export default async function Actividad() {
  const eventos = await actividadGlobal(150)

  // Se agrupa por día porque «hoy» y «ayer» es como la gente lee un registro,
  // no por marcas de tiempo absolutas.
  const porDia = new Map<string, typeof eventos>()
  for (const e of eventos) {
    const dia = new Date(e.at).toLocaleDateString('es-ES', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    })
    porDia.set(dia, [...(porDia.get(dia) ?? []), e])
  }

  return (
    <main>
      <Cabecera
        titulo="Actividad"
        lede="Todo lo que ha hecho ContentOS, de todos los proyectos, en orden."
      />

      {eventos.length === 0 ? (
        <p className="empty">
          Todavía no hay actividad. En cuanto un proyecto tenga fuentes y la investigación
          encendida, esto se llena solo.
        </p>
      ) : (
        [...porDia.entries()].map(([dia, lista]) => (
          <section className="seccion" key={dia}>
            <h2 style={{ textTransform: 'capitalize' }}>{dia}</h2>
            <div className="lista linea-tiempo">
              {lista.map((e) => (
                <div className={`fila ${e.severity}`} key={e.id}>
                  <div className="cuerpo">
                    <b>{e.summary}</b>
                    <p>
                      <Link href={`/projects/${e.slug}`}>{e.proyecto}</Link>
                      {e.actor ? ` · ${e.actor}` : ''}
                    </p>
                  </div>
                  <span className="cuando">
                    {new Date(e.at).toLocaleTimeString('es-ES', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
              ))}
            </div>
          </section>
        ))
      )}

      <p className="muted" style={{ fontSize: 12.5, marginTop: 24 }}>
        Se muestran los {eventos.length} eventos más recientes · último {hace(eventos[0]?.at)}
      </p>
    </main>
  )
}
