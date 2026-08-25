import { Cabecera } from '../../../ui/piezas'
import { cargarProyecto } from '../../../../lib/proyecto'
import { ResearchPanel } from '../research'

export const dynamic = 'force-dynamic'

/**
 * El centro de investigación.
 *
 * El panel de fuentes y búsqueda ya existía y funciona contra datos reales, así
 * que se reutiliza tal cual en vez de rehacerlo. Lo que aporta esta pantalla es
 * el marco: dónde vive dentro del producto y qué se puede preguntar aquí.
 */
export default async function Investigacion({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { slug } = await params
  const sp = await searchParams
  const { proyecto } = await cargarProyecto(slug)

  const query = typeof sp['q'] === 'string' ? sp['q'] : ''
  const horas = Number(typeof sp['h'] === 'string' ? sp['h'] : 24) || 24

  return (
    <main>
      <Cabecera
        titulo="Investigación"
        migas={proyecto.name}
        lede="Lo que el sistema ha encontrado por su cuenta, y de dónde lo saca. Puedes preguntarle por lo de las últimas horas o buscar cualquier cosa."
      />
      <ResearchPanel projectId={proyecto.id} slug={slug} query={query} hours={horas} />
    </main>
  )
}
