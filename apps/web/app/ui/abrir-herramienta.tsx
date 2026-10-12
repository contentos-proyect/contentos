'use client'

/** Abre una herramienta local y lleva el foco a su encabezado, sin ejecutar nada. */
export function AbrirHerramienta({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      className="ghost"
      onClick={() => {
        const panel = document.getElementById(id)
        if (!(panel instanceof HTMLDetailsElement)) return
        panel.open = true
        panel.querySelector('summary')?.focus()
        panel.scrollIntoView({
          block: 'start',
          behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
            ? 'auto'
            : 'smooth',
        })
      }}
    >
      {children}
    </button>
  )
}
