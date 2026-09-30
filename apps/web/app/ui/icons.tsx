import type { IconName } from '../../lib/modules'

/**
 * Iconos como trazos SVG, no como dependencia.
 *
 * Una librería de iconos son cientos de kilobytes y una actualización que
 * romper; aquí hacen falta dieciocho. El trazo es uniforme —1,6 de grosor,
 * extremos redondeados— para que el conjunto se lea como una familia y no como
 * un recorte de sitios distintos.
 */

const TRAZOS: Record<IconName, string> = {
  panel: 'M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z',
  proyecto: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  agente:
    'M12 3v3M7 9h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2ZM9.5 14h.01M14.5 14h.01',
  lupa: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM20 20l-4-4',
  biblioteca: 'M4 5v14M9 5v14M13 6l5 13M4 5h5M4 19h5',
  crear: 'M12 5v14M5 12h14',
  calendario:
    'M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM4 9h16M8 3v4M16 3v4',
  enviar: 'M21 3 3 10l7 3 3 7z',
  aprobar: 'M4 12l5 5L20 6',
  grafico: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  cerebro:
    'M9 4a3 3 0 0 0-3 3 3 3 0 0 0-1 5.8V16a3 3 0 0 0 4 2.8M15 4a3 3 0 0 1 3 3 3 3 0 0 1 1 5.8V16a3 3 0 0 1-4 2.8M12 4v16',
  actividad: 'M3 12h4l3 8 4-16 3 8h4',
  ajustes:
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1v.3a2 2 0 1 1-4 0v-.2a1.6 1.6 0 0 0-2.8-1.1l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0-1.1-2.7H3a2 2 0 1 1 0-4h.2a1.6 1.6 0 0 0 1.1-2.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 2.7-1.1V3a2 2 0 1 1 4 0v.2a1.6 1.6 0 0 0 2.8 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0 1.1 2.7h.3a2 2 0 1 1 0 4h-.2a1.6 1.6 0 0 0-1.4 1Z',
  nube: 'M17.5 19a4.5 4.5 0 0 0 .5-8.97A6 6 0 0 0 6.1 11 4 4 0 0 0 7 19z',
  enchufe: 'M9 3v6M15 3v6M6 9h12v3a6 6 0 0 1-12 0zM12 18v3',
  mas: 'M12 5v14M5 12h14',
  rayo: 'M13 2 4 14h7l-1 8 9-12h-7z',
  // GINO: un bocadillo con dos ojos. Los ojos son trazos de longitud cero
  // (`h.01`) y los dibuja el remate redondo del trazo, como en `agente`.
  gino: 'M5 4h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-8l-4 3v-3H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM9.5 9.5h.01M14.5 9.5h.01',
  // Comentarios: el mismo bocadillo, con dos líneas de texto en vez de ojos.
  comentario:
    'M5 4h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-8l-4 3v-3H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM8 8.5h8M8 11.5h5',
}

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={TRAZOS[name]} />
    </svg>
  )
}
