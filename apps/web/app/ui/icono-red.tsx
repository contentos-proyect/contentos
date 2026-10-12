/** Símbolos ligeros para reconocer las conexiones sin imágenes externas. */
export function IconoRed({ proveedor }: { proveedor: string }) {
  return (
    <span className={`icono-red red-${proveedor}`} aria-hidden="true">
      {proveedor === 'google' ? (
        <svg viewBox="0 0 28 28" width="24" height="24">
          <rect x="2" y="6" width="24" height="16" rx="5" fill="#d52932" />
          <path d="m12 10 7 4-7 4Z" fill="white" />
        </svg>
      ) : proveedor === 'meta' ? (
        <svg viewBox="0 0 28 28" width="25" height="25" fill="none">
          <path
            d="M14 15C7 2 3 6 3 17c0 10 6 7 11-2C21 2 25 6 25 17c0 10-6 7-11-2Z"
            stroke="#1877df"
            strokeWidth="3"
            strokeLinecap="round"
          />
        </svg>
      ) : proveedor === 'tiktok' ? (
        <svg viewBox="0 0 28 28" width="24" height="24" fill="none">
          <path
            d="M17 4v14a5 5 0 1 1-5-5m5-9c0 5 4 7 7 7"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
          />
        </svg>
      ) : (
        <svg viewBox="0 0 28 28" width="24" height="24" fill="none">
          <path d="m7 14 5 5L22 8" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        </svg>
      )}
    </span>
  )
}
