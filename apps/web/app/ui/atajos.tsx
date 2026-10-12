'use client'

import Link from 'next/link'
import { useState } from 'react'
import { Icon } from './icons'

/** La marca se elige explícitamente: un acceso rápido no decide por el dueño. */
export function Atajos({
  proyectos,
  pendientes,
}: {
  proyectos: { slug: string; name: string }[]
  pendientes: number
}) {
  const [slug, setSlug] = useState(proyectos.length === 1 ? proyectos[0]!.slug : '')
  const destino = slug
    ? `/projects/${slug}`
    : proyectos.length === 0
      ? '/projects/new'
      : '#proyectos'
  return (
    <section className="estudio-accesos" aria-label="Accesos al estudio">
      <div className="estudio-accesos-titulo">
        <h2>Tu próxima creación</h2>
        {proyectos.length > 1 && (
          <div className="selector-proyecto">
            <label htmlFor="proyecto-atajos">Proyecto</label>
            <select id="proyecto-atajos" value={slug} onChange={(e) => setSlug(e.target.value)}>
              <option value="">Elige un proyecto</option>
              {proyectos.map((p) => (
                <option key={p.slug} value={p.slug}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      <div className="atajos-estudio">
        <Link href={slug ? `${destino}/crear-videos` : destino} className="atajo-estudio">
          <span className="atajo-icono">
            <Icon name="crear" size={23} />
          </span>
          <span>
            <b>Crear un vídeo</b>
            <small>
              {slug ? 'De tu idea al primer borrador' : 'Elige el proyecto para empezar'}
            </small>
          </span>
          <Icon name="enviar" size={17} />
        </Link>
        <Link href={slug ? `${destino}/calendario` : destino} className="atajo-estudio">
          <span className="atajo-icono">
            <Icon name="calendario" size={23} />
          </span>
          <span>
            <b>Ver el calendario</b>
            <small>{slug ? 'Tu contenido, a su tiempo' : 'Consulta el plan de un proyecto'}</small>
          </span>
          <Icon name="enviar" size={17} />
        </Link>
        <Link href="/aprobaciones" className="atajo-estudio">
          <span className="atajo-icono">
            <Icon name="aprobar" size={23} />
          </span>
          <span>
            <b>Revisar pendientes</b>
            <small>
              {pendientes > 0
                ? `${pendientes} esperando tu aprobación`
                : 'Consulta lo que necesita tu visto bueno'}
            </small>
          </span>
          <Icon name="enviar" size={17} />
        </Link>
      </div>
    </section>
  )
}
