'use client'

import { useState, type CSSProperties } from 'react'

export type AnimoGino = 'bien' | 'trabajando' | 'dormido' | 'alerta' | 'celebrando'

/**
 * La mascota de GINO: un perrito kawaii, en SVG propio.
 *
 * Nada de imágenes ni librerías de iconos de terceros —la pidió Alberto
 * «diseñado a medida, sin licencias de terceros» (docs/GINO.md, Afinado #6)—.
 * Las piezas van en grupos separados (orejas, ojos, cola, patas, boca) porque
 * cada ánimo anima un subconjunto distinto con keyframes CSS; hacerlo con CSS
 * y no con JS es lo que permite apagarlo entero con `prefers-reduced-motion`
 * sin tocar el marcado.
 *
 * El motivo (por qué está así) no es solo decorativo: es lo que `estadoGeneral()`
 * calculó de verdad, así que se anuncia con `aria-label` y se enseña al pasar
 * el ratón o, en pantallas táctiles, al tocar.
 */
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
  const etiqueta = motivo ? `GINO: ${motivo}` : `GINO está ${DESCRIPCION[animo]}`

  return (
    <span
      className={`gino-mascota-envoltorio ${className}`}
      style={{ '--gm-size': `${size}px` } as CSSProperties}
      onMouseEnter={() => interactivo && setMostrar(true)}
      onMouseLeave={() => interactivo && setMostrar(false)}
      onFocus={() => interactivo && setMostrar(true)}
      onBlur={() => interactivo && setMostrar(false)}
      onClick={() => interactivo && setMostrar((v) => !v)}
      tabIndex={interactivo ? 0 : undefined}
    >
      <PerroGino animo={animo} motivo={etiqueta} size={size} />
      {interactivo && motivo && (
        <span className={`gino-tooltip ${mostrar ? 'visible' : ''}`} role="tooltip">
          {motivo}
        </span>
      )}
    </span>
  )
}

const DESCRIPCION: Record<AnimoGino, string> = {
  bien: 'tranquilo, todo en orden',
  trabajando: 'trabajando',
  dormido: 'sin proyectos que atender',
  alerta: 'avisando de algo',
  celebrando: 'celebrando una publicación',
}

/** El SVG en sí, sin envoltorio: se reutiliza donde no hace falta el tooltip (la barra lateral). */
export function PerroGino({
  animo,
  motivo,
  size = 96,
}: {
  animo: AnimoGino
  motivo?: string
  size?: number
}) {
  return (
    <svg
      viewBox="0 0 120 120"
      width={size}
      height={size}
      role="img"
      aria-label={motivo ?? `GINO está ${DESCRIPCION[animo]}`}
      className={`gino-perro animo-${animo}`}
    >
      {/* cola: a la izquierda y detrás del cuerpo, para que al moverse no tape la cara */}
      <g className="gino-cola" style={{ transformOrigin: '22px 78px' }}>
        <path
          d="M24 78 C 10 74, 6 58, 16 48"
          fill="none"
          stroke="#c8783f"
          strokeWidth="11"
          strokeLinecap="round"
        />
      </g>

      {/* patitas: dos bultitos que asoman bajo el cuerpo */}
      <g className="gino-patas">
        <ellipse cx="44" cy="103" rx="9" ry="7" fill="#c8783f" />
        <ellipse cx="76" cy="103" rx="9" ry="7" fill="#c8783f" />
      </g>

      {/* cuerpo: pequeño, ovalado, detrás de la cabeza grande */}
      <ellipse cx="60" cy="90" rx="26" ry="20" fill="#e3a06b" />

      {/* orejas caídas: por detrás de la cabeza, para que "alerta" pueda subirlas por encima */}
      <g className="gino-orejas">
        <path
          className="oreja oreja-izq"
          d="M34 40 C 14 46, 10 72, 26 82 C 34 86, 40 76, 36 62 Z"
          fill="#c8783f"
          style={{ transformOrigin: '34px 42px' }}
        />
        <path
          className="oreja oreja-der"
          d="M86 40 C 106 46, 110 72, 94 82 C 86 86, 80 76, 84 62 Z"
          fill="#c8783f"
          style={{ transformOrigin: '86px 42px' }}
        />
      </g>

      {/* cabeza: grande y redonda, la pieza protagonista */}
      <g className="gino-cabeza" style={{ transformOrigin: '60px 58px' }}>
        <circle cx="60" cy="56" r="38" fill="#e3a06b" />

        {/* mejillas sonrosadas */}
        <ellipse cx="34" cy="66" rx="7" ry="5" fill="#f5b8a8" opacity="0.75" />
        <ellipse cx="86" cy="66" rx="7" ry="5" fill="#f5b8a8" opacity="0.75" />

        {/* ojos: grandes, con brillo, y lo que parpadea o se cierra */}
        <g className="gino-ojos">
          <g className="ojo ojo-izq" style={{ transformOrigin: '46px 54px' }}>
            <ellipse cx="46" cy="54" rx="7" ry="8.5" fill="#2b2118" />
            <circle cx="48.5" cy="50.5" r="2.4" fill="#fff" />
            <path
              className="parpado"
              d="M38 54 Q 46 54 54 54"
              stroke="#e3a06b"
              strokeWidth="9"
              fill="none"
              strokeLinecap="round"
            />
          </g>
          <g className="ojo ojo-der" style={{ transformOrigin: '74px 54px' }}>
            <ellipse cx="74" cy="54" rx="7" ry="8.5" fill="#2b2118" />
            <circle cx="76.5" cy="50.5" r="2.4" fill="#fff" />
            <path
              className="parpado"
              d="M66 54 Q 74 54 82 54"
              stroke="#e3a06b"
              strokeWidth="9"
              fill="none"
              strokeLinecap="round"
            />
          </g>
        </g>

        {/* hocico y boca */}
        <ellipse cx="60" cy="68" rx="10" ry="7" fill="#f6e4d2" />
        <ellipse cx="60" cy="66" rx="3.4" ry="2.6" fill="#7a4a2b" />
        <path
          className="gino-boca"
          d="M53 72 Q 60 78 67 72"
          fill="none"
          stroke="#7a4a2b"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
      </g>

      {/* zzz de dormido */}
      <g className="gino-zzz">
        <text x="88" y="30" fontSize="13" fill="#8b93a1" fontFamily="var(--sans)">
          z
        </text>
        <text x="96" y="20" fontSize="10" fill="#8b93a1" fontFamily="var(--sans)">
          z
        </text>
      </g>

      {/* bocadillo de alerta */}
      <g className="gino-alerta">
        <circle cx="94" cy="24" r="12" fill="var(--err, #b91c1c)" />
        <text
          x="94"
          y="29"
          fontSize="15"
          fontWeight="700"
          fill="#fff"
          textAnchor="middle"
          fontFamily="var(--sans)"
        >
          !
        </text>
      </g>

      {/* confeti de celebrando */}
      <g className="gino-confeti">
        <rect x="14" y="20" width="5" height="5" fill="#f0b429" />
        <rect x="100" y="18" width="5" height="5" fill="#15803d" />
        <rect x="24" y="12" width="4" height="4" fill="#b45309" />
        <rect x="94" y="34" width="4" height="4" fill="#e3a06b" />
        <circle cx="10" cy="40" r="3" fill="#c8783f" />
        <circle cx="110" cy="48" r="3" fill="#f0b429" />
      </g>
    </svg>
  )
}
