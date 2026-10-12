'use client'

import { useId, useState, type CSSProperties } from 'react'

export type AnimoGino = 'bien' | 'trabajando' | 'dormido' | 'alerta' | 'celebrando'

const DESCRIPCION: Record<AnimoGino, string> = {
  bien: 'tranquilo, todo en orden',
  trabajando: 'trabajando',
  dormido: 'sin proyectos que atender',
  alerta: 'avisando de algo',
  celebrando: 'celebrando una publicación',
}

/** Dibujo vectorial propio; el estado y su motivo proceden del motor. */
export function GinoMascota({
  animo,
  motivo,
  size = 96,
  className = '',
  interactivo = true,
}: {
  animo: AnimoGino
  motivo?: string
  size?: number
  className?: string
  interactivo?: boolean
}) {
  const [mostrar, setMostrar] = useState(false)
  const tooltip = useId()
  const etiqueta = motivo ? `GINO: ${motivo}` : `GINO está ${DESCRIPCION[animo]}`
  const contenido = (
    <>
      <PerroGino animo={animo} motivo={etiqueta} size={size} />
      {interactivo && motivo && (
        <span id={tooltip} className={`gino-tooltip ${mostrar ? 'visible' : ''}`} role="tooltip">
          {motivo}
        </span>
      )}
    </>
  )
  const estilo = { '--gm-size': `${size}px` } as CSSProperties
  if (!interactivo)
    return (
      <span className={`gino-mascota-envoltorio ${className}`} style={estilo}>
        {contenido}
      </span>
    )
  return (
    <button
      type="button"
      className={`gino-mascota-envoltorio ${className}`}
      style={estilo}
      aria-label={etiqueta}
      aria-describedby={mostrar && motivo ? tooltip : undefined}
      onMouseEnter={() => setMostrar(true)}
      onMouseLeave={() => setMostrar(false)}
      onFocus={() => setMostrar(true)}
      onBlur={() => setMostrar(false)}
      onClick={() => setMostrar((v) => !v)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setMostrar(false)
      }}
    >
      {contenido}
    </button>
  )
}

/** Referencias únicas a los degradados cuando hay más de un GINO en pantalla. */
export function PerroGino({
  animo,
  motivo,
  size = 96,
}: {
  animo: AnimoGino
  motivo?: string
  size?: number
}) {
  const id = useId().replace(/:/g, '')
  return (
    <svg
      viewBox="0 0 200 200"
      width={size}
      height={size}
      role="img"
      aria-label={motivo ?? `GINO está ${DESCRIPCION[animo]}`}
      className={`gino-perro animo-${animo}`}
    >
      <defs>
        <linearGradient id={`${id}-pelaje`} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#fff8eb" />
          <stop offset=".52" stopColor="#edcf9d" />
          <stop offset="1" stopColor="#cb9659" />
        </linearGradient>
        <linearGradient id={`${id}-oreja`} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#bc8150" />
          <stop offset="1" stopColor="#754b37" />
        </linearGradient>
        <linearGradient id={`${id}-azul`} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#6d98ff" />
          <stop offset="1" stopColor="#294ea6" />
        </linearGradient>
        <radialGradient id={`${id}-hocico`} cx=".45" cy=".2" r=".85">
          <stop stopColor="#fffdf7" />
          <stop offset="1" stopColor="#e8d6b8" />
        </radialGradient>
      </defs>
      <ellipse cx="102" cy="180" rx="58" ry="8" fill="#172c50" opacity=".09" />
      <g className="gino-cuerpo">
        <path
          d="M145 148c27-7 25-26 18-32"
          fill="none"
          stroke="#bc8150"
          strokeWidth="15"
          strokeLinecap="round"
        />
        <path
          d="M67 123c-14 16-18 31-12 47 17 12 74 12 93 0 3-18-4-36-18-47Z"
          fill={`url(#${id}-pelaje)`}
        />
        <path d="M80 144c-7 10-6 25 0 30h39c8-7 7-23-1-30Z" fill="#fff6e6" opacity=".8" />
        <ellipse cx="68" cy="174" rx="16" ry="9" fill="#e4bd88" />
        <ellipse cx="134" cy="174" rx="16" ry="9" fill="#e4bd88" />
      </g>
      <g className="gino-cabeza">
        <path d="M56 48C28 46 21 68 30 101c3 13 19 14 28 1L70 61Z" fill={`url(#${id}-oreja)`} />
        <path d="M143 48c29-3 38 18 29 52-4 15-21 16-30 2l-13-40Z" fill={`url(#${id}-oreja)`} />
        <path
          d="M99 31c36 0 57 25 57 61 0 31-24 52-56 52S44 124 44 92c0-36 19-61 55-61Z"
          fill={`url(#${id}-pelaje)`}
        />
        <path
          d="M57 60c8-15 25-23 42-22"
          fill="none"
          stroke="#fffdf7"
          strokeOpacity=".8"
          strokeWidth="5"
          strokeLinecap="round"
        />
        <path
          d="M69 69q8-5 15 0M116 69q8-5 15 0"
          fill="none"
          stroke="#865b3e"
          strokeWidth="3"
          strokeLinecap="round"
        />
        {animo === 'dormido' ? (
          <path
            d="M68 83q9 8 17 0M116 83q9 8 17 0"
            fill="none"
            stroke="#233047"
            strokeWidth="4"
            strokeLinecap="round"
          />
        ) : (
          <g className="gino-ojos">
            <ellipse cx="78" cy="83" rx="7.5" ry="9" fill="#233047" />
            <ellipse cx="124" cy="83" rx="7.5" ry="9" fill="#233047" />
            <circle cx="80" cy="80" r="2.7" fill="#fff" />
            <circle cx="126" cy="80" r="2.7" fill="#fff" />
          </g>
        )}
        <ellipse cx="60" cy="100" rx="9" ry="5" fill="#d99a7c" opacity=".32" />
        <ellipse cx="142" cy="100" rx="9" ry="5" fill="#d99a7c" opacity=".32" />
        <path
          d="M79 102c5-10 37-10 43 0 8 17-4 30-21 30-19 0-30-14-22-30Z"
          fill={`url(#${id}-hocico)`}
        />
        <path d="M92 100q9-7 18 0c-1 8-6 10-9 10-4 0-8-3-9-10Z" fill="#344052" />
        <path
          d="M94 119q8 7 16-1"
          fill="none"
          stroke="#7d5742"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <path d="M56 115q43 36 89 0l-2 15q-41 30-86 0Z" fill={`url(#${id}-azul)`} />
        <circle cx="101" cy="144" r="11" fill="#3159d8" stroke="#eff5ff" strokeWidth="3" />
        <path d="m98 139 7 5-7 5Z" fill="white" />
        <path
          d="M147 68c16 0 18 9 16 22"
          fill="none"
          stroke="#c8dcff"
          strokeWidth="6"
          strokeLinecap="round"
        />
        <rect x="149" y="80" width="17" height="23" rx="8" fill={`url(#${id}-azul)`} />
        <path
          d="M160 99c-1 10-7 14-17 14"
          fill="none"
          stroke="#3159d8"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
        <rect x="134" y="109" width="13" height="7" rx="3.5" fill="#3159d8" />
      </g>
      {animo === 'alerta' && (
        <g>
          <circle cx="169" cy="39" r="16" fill="#a6630c" />
          <path d="M169 30v10m0 6v1" stroke="white" strokeWidth="3" strokeLinecap="round" />
        </g>
      )}
      {animo === 'celebrando' && (
        <g fill="#3059d9">
          <path d="m29 32 3 8 8 3-8 3-3 8-3-8-8-3 8-3Z" />
          <path d="m166 24 2 6 6 2-6 2-2 6-2-6-6-2 6-2Z" />
        </g>
      )}
      {animo === 'trabajando' && (
        <g className="gino-senal" fill="#3059d9">
          <circle cx="172" cy="53" r="3" />
          <circle cx="182" cy="53" r="3" />
          <circle cx="192" cy="53" r="3" />
        </g>
      )}
      {animo === 'dormido' && (
        <path
          d="M168 37h13l-13 13h13"
          fill="none"
          stroke="#597098"
          strokeWidth="3"
          strokeLinejoin="round"
        />
      )}
    </svg>
  )
}
