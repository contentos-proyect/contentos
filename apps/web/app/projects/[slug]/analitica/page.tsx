import Link from 'next/link'
import { Bloqueado, Cabecera } from '../../../ui/piezas'
import { cargarProyecto, type ParamsProyecto } from '../../../../lib/proyecto'
import { moduloPorSlug } from '../../../../lib/modules'

export const dynamic = 'force-dynamic'

export default async function Analitica({ params }: ParamsProyecto) {
  const { slug } = await params
  const { proyecto } = await cargarProyecto(slug)
  const modulo = moduloPorSlug('analitica')!

  return (
    <main>
      <Cabecera titulo="Analítica" migas={proyecto.name} />
      <Bloqueado
        modulo={modulo}
        pasos={[
          'Las vistas, el alcance y la retención los da cada plataforma por su API.',
          'Sin una cuenta conectada no hay de dónde sacarlos, y enseñar números inventados sería peor que no enseñar nada.',
          'En cuanto conectes la primera cuenta, esta pantalla se llena sola.',
        ]}
        accion={
          <Link href={`/projects/${slug}/conexiones`} className="ghost">
            Ver qué hace falta para conectar →
          </Link>
        }
      />
    </main>
  )
}
