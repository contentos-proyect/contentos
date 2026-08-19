import type { Metadata } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'ContentOS',
  description: 'Fábrica de contenido multi-marca que trabaja sola',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body>
        <header className="top">
          <div className="inner">
            <a href="/" className="brand">
              <span className="dot" />
              ContentOS
              <small>fase 1</small>
            </a>
            <span className="spacer" />
            <a href="/" className="mono muted">
              panel
            </a>
          </div>
        </header>
        <div className="shell">{children}</div>
      </body>
    </html>
  )
}
