import { BotonEnviar } from '../../ui/boton-enviar'
import { reanudarProyectoAction } from '../../acciones'
import { cargarProyecto } from '../../../lib/proyecto'
import { trabajosEnEspera } from '../../../lib/queries'

export const dynamic = 'force-dynamic'

/**
 * El marco de un proyecto.
 *
 * Existe por una sola razón: que la PARADA se vea en todas las pantallas del
 * proyecto y no solo en la que tiene el interruptor. Un sistema autónomo que
 * está parado es indistinguible de uno averiado —los contadores no suben, no
 * sale nada, el calendario se queda quieto—, así que decirlo arriba, siempre,
 * es la diferencia entre «lo paré yo» y media hora buscando el fallo.
 *
 * Cuando el proyecto está activo esto no pinta nada: ni un hueco, ni una
 * consulta de más. El coste de la barra lo paga solo quien está parado.
 */
export default async function MarcoProyecto({
  children,
  params,
}: {
  children: React.ReactNode
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const { proyecto } = await cargarProyecto(slug)

  if (proyecto.status !== 'paused') return <>{children}</>

  const esperando = await trabajosEnEspera(proyecto.id)

  return (
    <>
      <div className="aviso warn">
        <b>{proyecto.name} está en pausa.</b>
        <p>
          No va a reclamar trabajos ni a disparar ciclos, y nada se ha cancelado:{' '}
          {esperando === 0
            ? 'la cola está vacía, así que al reanudar empezará por lo que toque.'
            : esperando === 1
              ? 'hay 1 trabajo esperando y seguirá en cuanto lo reanudes.'
              : `hay ${esperando} trabajos esperando y seguirán en cuanto lo reanudes.`}{' '}
          Lo que le pidas a mano desde aquí también se queda en la cola en vez de ejecutarse.
        </p>
        <form action={reanudarProyectoAction} style={{ marginTop: 12 }}>
          <input type="hidden" name="projectId" value={proyecto.id} />
          <input type="hidden" name="slug" value={slug} />
          <BotonEnviar className="principal">Reanudar</BotonEnviar>
        </form>
      </div>
      {children}
    </>
  )
}
