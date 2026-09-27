'use client'

import { BotonEnviar } from './boton-enviar'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useState } from 'react'
import {
  ETIQUETA_ESTADO,
  MODULOS_GLOBALES,
  MODULOS_PROYECTO,
  hrefProyecto,
} from '../../lib/modules'
import { Icon } from './icons'
import { salir } from '../login/acciones'
import { GinoMascota, type AnimoGino } from './gino-mascota'
import type { EstadoGeneral } from '../../lib/queries'

export interface ProyectoNav {
  slug: string
  name: string
  status: string
  pendientes: number
}

/**
 * La navegación.
 *
 * Es lo único de la aplicación que es un componente de cliente, y solo por una
 * razón: necesita saber en qué página estás para marcarla. Todo lo demás se
 * renderiza en el servidor, que es donde vive el motor.
 *
 * La estructura dice lo que el producto es: primero ELIGES un proyecto, y solo
 * entonces aparecen sus secciones. No hay una vista «contenido» global desde la
 * que se pueda uno equivocar de marca — para tocar algo de un proyecto hay que
 * haber entrado en él (ADR-0005).
 */
export function Sidebar({
  proyectos,
  usuario,
  estado,
}: {
  proyectos: ProyectoNav[]
  usuario?: string
  /** El ánimo de GINO para la mascota pequeña. Sin sesión no hay consulta que hacer. */
  estado?: EstadoGeneral
}) {
  const ruta = usePathname()
  const [abierto, setAbierto] = useState(false)

  const enProyecto = ruta.match(/^\/projects\/([^/]+)/)
  const slugActual = enProyecto?.[1] === 'new' ? null : (enProyecto?.[1] ?? null)
  const actual = proyectos.find((p) => p.slug === slugActual) ?? null

  const seccionActual = actual
    ? (ruta.replace(`/projects/${actual.slug}`, '').replace(/^\//, '').split('/')[0] ?? '')
    : ''

  return (
    <>
      <button
        className="nav-toggle"
        onClick={() => setAbierto((v) => !v)}
        aria-label="Menú"
        type="button"
      >
        <Icon name="panel" />
      </button>

      <nav className={`side ${abierto ? 'abierto' : ''}`} onClick={() => setAbierto(false)}>
        <Link href="/" className="marca">
          {estado ? (
            <GinoMascota
              animo={estado.animo as AnimoGino}
              motivo={estado.motivo}
              size={26}
              interactivo={false}
            />
          ) : (
            <span className="punto" />
          )}
          ContentOS
        </Link>

        <div className="grupo">
          <div className="grupo-tit">GINO</div>
          <Link href="/" className={`nav-item ${ruta === '/' ? 'activo' : ''}`}>
            <Icon name="gino" size={16} />
            <span className="nav-txt">GINO</span>
          </Link>
        </div>

        <div className="grupo">
          <div className="grupo-tit">Proyectos</div>
          {proyectos.length === 0 && <p className="nav-vacio">Todavía no hay ninguno.</p>}
          {proyectos.map((p) => (
            <Link
              key={p.slug}
              href={`/projects/${p.slug}`}
              className={`nav-item ${p.slug === slugActual ? 'activo' : ''}`}
            >
              <span className={`estado-punto ${p.status}`} />
              <span className="nav-txt">{p.name}</span>
              {p.pendientes > 0 && <span className="contador">{p.pendientes}</span>}
            </Link>
          ))}
          <Link href="/projects/new" className="nav-item nuevo">
            <Icon name="mas" size={16} />
            <span className="nav-txt">Crear nuevo proyecto</span>
          </Link>
        </div>

        {actual && (
          <div className="grupo">
            <div className="grupo-tit">{actual.name}</div>
            {MODULOS_PROYECTO.map((m) => {
              const etiqueta = ETIQUETA_ESTADO[m.estado]
              return (
                <Link
                  key={m.slug || 'resumen'}
                  href={hrefProyecto(actual.slug, m.slug)}
                  className={`nav-item ${m.slug === seccionActual ? 'activo' : ''} ${
                    m.estado === 'proximamente' ? 'atenuado' : ''
                  }`}
                >
                  <Icon name={m.icono} size={16} />
                  <span className="nav-txt">{m.nombre}</span>
                  {etiqueta && <span className={`mini ${m.estado}`}>{etiqueta}</span>}
                </Link>
              )
            })}
          </div>
        )}

        <div className="grupo abajo">
          {MODULOS_GLOBALES.map((m) => (
            <Link
              key={m.slug}
              href={m.slug}
              className={`nav-item ${ruta === m.slug ? 'activo' : ''}`}
            >
              <Icon name={m.icono} size={16} />
              <span className="nav-txt">{m.nombre}</span>
            </Link>
          ))}

          {/* Salir vive aquí abajo, junto a lo global, porque no pertenece a
              ningún proyecto. Va en un formulario y no en un enlace a
              propósito: cerrar sesión BORRA una fila, y lo que cambia el
              estado del servidor no se hace con un GET —cualquier cosa que
              precargue enlaces te echaría sin tocar nada—. */}
          {usuario && (
            <form action={salir}>
              <BotonEnviar className="nav-item salir" title={usuario}>
                <Icon name="enchufe" size={16} />
                <span className="nav-txt">Salir</span>
              </BotonEnviar>
            </form>
          )}
        </div>
      </nav>
    </>
  )
}
