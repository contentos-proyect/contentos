import { Bloqueado, Cabecera } from '../../../ui/piezas'
import { cargarProyecto, type ParamsProyecto } from '../../../../lib/proyecto'
import { moduloPorSlug } from '../../../../lib/modules'

export const dynamic = 'force-dynamic'

export default async function Calendario({ params }: ParamsProyecto) {
  const { slug } = await params
  const { proyecto } = await cargarProyecto(slug)
  const modulo = moduloPorSlug('calendario')!

  return (
    <main>
      <Cabecera titulo="Calendario" migas={proyecto.name} />
      <Bloqueado
        modulo={modulo}
        pasos={[
          'La programación por hora ya existe en el motor: cada envío puede llevar su fecha.',
          'Lo que falta es la vista de mes y poder arrastrar una pieza a otro día.',
          'Va después de las conexiones: sin cuentas conectadas no hay nada que colocar en el calendario.',
        ]}
      />
    </main>
  )
}
