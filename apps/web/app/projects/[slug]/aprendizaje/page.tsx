import { BotonEnviar } from '../../../ui/boton-enviar'
import Link from 'next/link'
import { Cabecera, hace } from '../../../ui/piezas'
import { Icon } from '../../../ui/icons'
import { cargarProyecto, type ParamsProyecto } from '../../../../lib/proyecto'
import { analiticaProyecto, aprendizajesProyecto, historialConfig } from '../../../../lib/queries'
import { analizarAction } from '../../../acciones'

export const dynamic = 'force-dynamic'

/** El mismo umbral que aplica el motor. Se importa para no tener dos verdades. */
const MIN_MUESTRA = 8

const FAMILIA: Record<string, string> = {
  hook: 'Ganchos',
  tema: 'Temas',
  formato: 'Formatos',
  horario: 'Horarios',
  duracion: 'Duración',
  plataforma: 'Plataformas',
  etiquetas: 'Etiquetas',
  otro: 'Otros',
}

/**
 * Lo que el sistema ha aprendido, y por qué se lo cree.
 *
 * Cada conclusión enseña su muestra y los grupos que comparó. Es lo que separa
 * «publica por la noche» de «publica por la noche: 10 piezas de noche rinden un
 * 200% más que 10 de mañana». Sin lo segundo no hay forma de saber si hacerle
 * caso, y una recomendación a la que no puedes contestar no es un aprendizaje:
 * es una orden.
 */
export default async function Aprendizaje({ params }: ParamsProyecto) {
  const { slug } = await params
  const { proyecto } = await cargarProyecto(slug)
  const [aprendizajes, analitica, historial] = await Promise.all([
    aprendizajesProyecto(proyecto.id),
    analiticaProyecto(proyecto.id),
    historialConfig(proyecto.id),
  ])

  const muestra = analitica.medidas
  const faltan = Math.max(0, MIN_MUESTRA - muestra)

  const porFamilia = new Map<string, typeof aprendizajes>()
  for (const a of aprendizajes) {
    porFamilia.set(a.kind, [...(porFamilia.get(a.kind) ?? []), a])
  }

  return (
    <main>
      <Cabecera
        titulo="Aprendizaje"
        migas={proyecto.name}
        lede="Lo que este proyecto ha aprendido de sus propios resultados, con la evidencia detrás."
        acciones={
          muestra > 0 && (
            <form action={analizarAction}>
              <input type="hidden" name="projectId" value={proyecto.id} />
              <input type="hidden" name="slug" value={slug} />
              <BotonEnviar className="ghost">Buscar patrones ahora</BotonEnviar>
            </form>
          )
        }
      />

      {aprendizajes.length === 0 && (
        <div className="bloqueado">
          <div className="icono">
            <Icon name="cerebro" size={30} />
          </div>
          <h2>Todavía no hay nada que aprender</h2>
          {muestra === 0 ? (
            <p>
              No hay ninguna publicación con métricas recogidas. El analizador está construido y
              probado; lo que le falta son resultados de los que aprender.
            </p>
          ) : faltan > 0 ? (
            <p>
              Hay <b>{muestra}</b> {muestra === 1 ? 'publicación medida' : 'publicaciones medidas'}.
              Con menos de {MIN_MUESTRA} cualquier conclusión sería azar disfrazado de patrón:
              faltan <b>{faltan}</b>.
            </p>
          ) : (
            <p>
              Hay {muestra} publicaciones medidas, pero ninguna diferencia supera al ruido todavía.
              Que no haya patrón también es un resultado — significa que lo que estás haciendo rinde
              parecido, y no que el sistema no mire.
            </p>
          )}
          <p style={{ marginTop: 14 }}>
            No se inventan conclusiones para llenar esta pantalla. Un sistema que siempre encuentra
            un patrón es un horóscopo, y hacerle caso saldría caro.
          </p>
          <div style={{ marginTop: 20 }}>
            <Link href={`/projects/${slug}/analitica`} className="ghost">
              Ver la analítica →
            </Link>
          </div>
        </div>
      )}

      {[...porFamilia.entries()].map(([kind, lista]) => (
        <section className="seccion" key={kind}>
          <h2>{FAMILIA[kind] ?? kind}</h2>
          {lista.map((a) => (
            <div className="card" key={a.id} style={{ marginBottom: 10 }}>
              <div className="between" style={{ marginBottom: 8 }}>
                <b style={{ flex: 1, fontSize: 15 }}>{a.statement}</b>
                <span className="tag ok">
                  {Math.round(Number(a.confidence) * 100)}% de confianza
                </span>
              </div>
              <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                Sobre {a.sample_size} publicaciones · hallado {hace(a.created_at)}
              </p>
              {a.evidence.grupos && a.evidence.grupos.length > 0 && (
                <div className="scroll-x" style={{ marginTop: 10 }}>
                  <table>
                    <thead>
                      <tr>
                        <th>Grupo</th>
                        <th style={{ textAlign: 'right' }}>Piezas</th>
                        <th style={{ textAlign: 'right' }}>Rendimiento relativo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {a.evidence.grupos.map((g) => (
                        <tr key={g.etiqueta}>
                          <td>{g.etiqueta}</td>
                          <td style={{ textAlign: 'right' }}>{g.n}</td>
                          <td style={{ textAlign: 'right' }}>{g.media.toFixed(2)}×</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ))}
        </section>
      ))}

      <section className="seccion" style={{ marginTop: 32 }}>
        <h2>Historial de cambios</h2>
        <p className="muted" style={{ margin: '0 0 12px', fontSize: 13.5 }}>
          Todo cambio en cómo trabaja este proyecto queda aquí con su motivo y su autor. Cuando el
          sistema empiece a ajustarse solo, sus cambios aparecerán firmados por él y no por ti.
        </p>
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
