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
  ],

  // PGlite carga WASM: debe quedar fuera del bundle. En producción, con
  // DATABASE_URL puesta, ni siquiera se importa (el import es dinámico).
  serverExternalPackages: ['@electric-sql/pglite', '@electric-sql/pglite-pgvector', 'pg'],

  typescript: { ignoreBuildErrors: false },
}

export default config
