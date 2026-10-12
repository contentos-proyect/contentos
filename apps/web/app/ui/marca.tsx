/** Identidad vectorial propia: una ventana de edición y su botón de reproducción. */
export function Marca({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true">
      <rect width="40" height="40" rx="12" fill="currentColor" />
      <path d="M27 12H18a8 8 0 0 0 0 16h9" stroke="white" strokeWidth="3" strokeLinecap="round" />
      <path d="m21 15 8 5-8 5V15Z" fill="white" />
    </svg>
  )
}
