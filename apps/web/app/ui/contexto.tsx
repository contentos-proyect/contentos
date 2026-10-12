'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { MODULOS_GLOBALES, MODULOS_PROYECTO } from '../../lib/modules'
import type { ProyectoNav } from './sidebar'
import { Icon } from './icons'

/** Contexto de navegación, no indicador de salud: no fabrica estados del motor. */
export function Contexto({ proyectos }: { proyectos: ProyectoNav[] }) {
  const ruta = usePathname()
  const segmentos = ruta.split('/').filter(Boolean)
  const proyecto =
    segmentos[0] === 'projects' ? proyectos.find((p) => p.slug === segmentos[1]) : null
  const seccion = proyecto
    ? MODULOS_PROYECTO.find((m) => m.slug === (segmentos[2] ?? ''))?.nombre
    : ruta === '/projects/new'
      ? 'Nuevo proyecto'
      : (MODULOS_GLOBALES.find((m) => m.slug === ruta)?.nombre ?? 'ContentOS')

  return (
    <header className="contexto">
      <div className="contexto-ruta" aria-label="Ubicación actual">
        {proyecto ? (
          <Link href={`/projects/${proyecto.slug}`}>{proyecto.name}</Link>
        ) : (
          <span>Espacio de trabajo</span>
        )}
        <span className="contexto-separador" aria-hidden="true">
          /
        </span>
        <span>{seccion}</span>
      </div>
      <Link className="contexto-gino" href={proyecto ? `/projects/${proyecto.slug}/gino` : '/'}>
        <Icon name="gino" size={18} />
        <span>Hablar con GINO</span>
      </Link>
    </header>
  )
}
