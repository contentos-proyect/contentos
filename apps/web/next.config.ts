import type { NextConfig } from 'next'

const config: NextConfig = {
  // Los paquetes internos se exportan como TypeScript sin compilar: sin paso de
  // build intermedio, un solo grafo de tipos en todo el monorepo.
  transpilePackages: [
    '@contentos/core',
    '@contentos/db',
    '@contentos/engine',
    '@contentos/agents',
    '@contentos/adapters',
    '@contentos/video',
    '@contentos/media',
    '@contentos/publish',
  ],

  // PGlite carga WASM: debe quedar fuera del bundle. En producción, con
  // DATABASE_URL puesta, ni siquiera se importa (el import es dinámico).
  // Remotion arranca un navegador y FFmpeg es un binario: nada de eso debe
  // entrar en el bundle. Se importan de forma dinámica y solo en el worker.
  serverExternalPackages: [
    '@electric-sql/pglite',
    '@electric-sql/pglite-pgvector',
    'pg',
    'remotion',
    '@remotion/bundler',
    '@remotion/renderer',
    'ffmpeg-static',
  ],

  // Las capturas de «Analizar enlaces» viajan en la acción de servidor. El
  // navegador ya las achica, pero si no puede (formato raro, envío antes de
  // terminar) llegan enteras: 5 capturas de móvil pasan de 5 MB. Vercel
  // admite hasta 100 MB por petición.
  experimental: { serverActions: { bodySizeLimit: '30mb' } },

  typescript: { ignoreBuildErrors: false },
}

export default config
