import type { NextConfig } from 'next'

/**
 * Paquetes que NUNCA se ejecutan dentro de una función de Vercel.
 *
 * Entran en la traza porque algún módulo los importa con import() dinámico,
 * pero en producción ese camino no corre: FFmpeg y Remotion son del carril
 * pesado, que se drena en GitHub Actions y nunca en Vercel (`latido` en
 * lib/engine.ts); esbuild, webpack, TypeScript y mediabunny cuelgan de ellos;
 * y PGlite solo se carga sin DATABASE_URL. Medido el 11-09-2026: cada función
 * pesaba 174 MB, y unos 158 eran estos paquetes. Vercel guarda ese tamaño por
 * función y por despliegue, y lo cobra en GB-mes (ADR-0023).
 *
 * El núcleo de `remotion` se queda: pesa poco y hay módulos que lo importan de
 * forma estática. `scripts/presupuesto-funciones.mjs` tumba el build si algo
 * vuelve a colarse.
 */
const FUERA_DE_LAS_FUNCIONES = [
  'ffmpeg-static',
  '@remotion',
  'esbuild',
  '@esbuild',
  'webpack',
  'typescript',
  'mediabunny',
  '@electric-sql',
]

/**
 * Cabeceras de seguridad de todas las respuestas. La CSP no limita los scripts:
 * Next pinta los suyos en línea y exigir nonces obligaría a renderizar todo de
 * forma dinámica. Lo que sí cierra: incrustar la web en otra (clickjacking),
 * reescribir la base de las URLs y los plugins.
 */
const CABECERAS_DE_SEGURIDAD = [
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
  {
    key: 'Content-Security-Policy',
    value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
  },
]

const config: NextConfig = {
  headers: async () => [{ source: '/:path*', headers: CABECERAS_DE_SEGURIDAD }],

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

  // Fuera del bundle no basta: la traza los copiaba igual en cada función.
  // Next resuelve cada patrón con path.join(apps/web, patrón), así que los
  // paquetes que npm sube a la raíz del monorepo necesitan `../../`; un
  // `**/node_modules/...` nunca sale de apps/web y no excluía nada.
  outputFileTracingExcludes: {
    '/**': [
      ...FUERA_DE_LAS_FUNCIONES.flatMap((p) => [
        `../../node_modules/${p}/**`,
        `node_modules/${p}/**`,
      ]),
      '../../**/*.tsbuildinfo',
    ],
  },

  // Las capturas de «Analizar enlaces» viajan en la acción de servidor. El
  // navegador ya las achica, pero si no puede (formato raro, envío antes de
  // terminar) llegan enteras: 5 capturas de móvil pasan de 5 MB. Vercel
  // limita las funciones a 4,5 MB: ese límite no lo amplía bodySizeLimit.
  // Los nuevos cargadores comprueban 4 MB antes de enviar; los archivos grandes
  // deben subir directamente al almacenamiento externo.
  experimental: { serverActions: { bodySizeLimit: '30mb' } },

  typescript: { ignoreBuildErrors: false },
}

export default config
