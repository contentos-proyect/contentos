'use client'

import { BotonEnviar } from './boton-enviar'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  ETIQUETA_ESTADO,
  MODULOS_GLOBALES,
  MODULOS_PROYECTO,
  hrefProyecto,
} from '../../lib/modules'
import { Icon } from './icons'
import { salir } from '../login/acciones'
import { Marca } from './marca'
import type { EstadoGeneral } from '../../lib/queries'

export interface ProyectoNav {
  slug: string
  name: string
  status: string
  pendientes: number
}

const escucharTamano = (avisar: () => void) => {
  const media = window.matchMedia('(max-width: 900px)')
  media.addEventListener('change', avisar)
  return () => media.removeEventListener('change', avisar)
}
const esMovil = () => window.matchMedia('(max-width: 900px)').matches
const esServidor = () => false

/**
 * La navegación.
 *
 * El estado del menú y la ruta viven en el cliente. Los datos y las decisiones
 * del motor permanecen en el servidor.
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
  /** Motivo real del estado general, mostrado al pie. */
  estado?: EstadoGeneral
}) {
  const ruta = usePathname()
  const [abierto, setAbierto] = useState(false)
  const estrecho = useSyncExternalStore(escucharTamano, esMovil, esServidor)
  const menuRef = useRef<HTMLElement>(null)
  const botonRef = useRef<HTMLButtonElement>(null)

  const enProyecto = ruta.match(/^\/projects\/([^/]+)/)
  const slugActual = enProyecto?.[1] === 'new' ? null : (enProyecto?.[1] ?? null)
  const actual = proyectos.find((p) => p.slug === slugActual) ?? null

  useEffect(() => {
    if (!abierto || !estrecho) return
    menuRef.current?.querySelector<HTMLAnchorElement>('a')?.focus({ preventScroll: true })
    const cerrar = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAbierto(false)
        botonRef.current?.focus({ preventScroll: true })
      }
      if (e.key === 'Tab') {
        const elementos = [
          ...(menuRef.current?.querySelectorAll<HTMLElement>('a, button:not(:disabled)') ?? []),
          botonRef.current!,
        ]
        const posicion = elementos.indexOf(document.activeElement as HTMLElement)
        e.preventDefault()
        elementos[(posicion + (e.shiftKey ? -1 : 1) + elementos.length) % elementos.length]?.focus()
      }
    }
    window.addEventListener('keydown', cerrar)
    return () => window.removeEventListener('keydown', cerrar)
  }, [abierto, estrecho])

  const seccionActual = actual
    ? (ruta.replace(`/projects/${actual.slug}`, '').replace(/^\//, '').split('/')[0] ?? '')
    : ''

  return (
    <>
      <button
        ref={botonRef}
        className="nav-toggle"
        onClick={() => setAbierto((v) => !v)}
        aria-label={abierto ? 'Cerrar navegación' : 'Abrir navegación'}
        aria-expanded={abierto}
        aria-controls="navegacion-principal"
        type="button"
      >
        <Icon name="panel" />
      </button>

      {abierto && (
        <button
          className="nav-fondo"
          aria-label="Cerrar navegación"
          onClick={() => setAbierto(false)}
        />
      )}
      <nav
        ref={menuRef}
        inert={estrecho && !abierto}
        id="navegacion-principal"
        aria-label="Navegación principal"
        className={`side ${abierto ? 'abierto' : ''}`}
        onClick={() => setAbierto(false)}
      >
        <Link href="/" className="marca">
          <Marca />
          <span>
            ContentOS<small>Tu estudio de contenido</small>
          </span>
        </Link>

        <div className="grupo">
          <Link
            href="/"
            aria-current={ruta === '/' ? 'page' : undefined}
            className={`nav-item nav-gino ${ruta === '/' ? 'activo' : ''}`}
          >
            <Icon name="gino" size={16} />
            <span className="nav-txt">Inicio con GINO</span>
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
              aria-current={ruta === `/projects/${p.slug}` ? 'page' : undefined}
            >
              <span className={`estado-punto ${p.status}`} />
              <span className="nav-txt">{p.name}</span>
              {p.pendientes > 0 && <span className="contador">{p.pendientes}</span>}
            </Link>
          ))}
          <Link href="/projects/new" className="nav-item nuevo">
            <Icon name="mas" size={16} />
            <span className="nav-txt">Nuevo proyecto</span>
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
                  aria-current={m.slug === seccionActual ? 'page' : undefined}
                  className={`nav-item ${m.slug === seccionActual ? 'activo' : ''} ${
                    m.estado === 'proximamente' ? 'atenuado' : ''
                  }`}
                >
                  <Icon name={m.icono} size={16} />
                  <span className="nav-txt">{m.nombre}</span>
                  {etiqueta && (
                    <span
                      className={`nav-estado ${m.estado}`}
                      title={etiqueta}
                      aria-label={etiqueta}
                    />
                  )}
                </Link>
              )
            })}
          </div>
        )}

        <div className="grupo abajo">
          {MODULOS_GLOBALES.filter((m) => m.slug !== '/').map((m) => (
            <Link
              key={m.slug}
              href={m.slug}
              className={`nav-item ${ruta === m.slug ? 'activo' : ''}`}
              aria-current={ruta === m.slug ? 'page' : undefined}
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
                <span className="nav-txt">Cerrar sesión</span>
              </BotonEnviar>
            </form>
          )}
          {estado && <p className="side-estado">{estado.motivo}</p>}
        </div>
      </nav>
    </>
  )
}
