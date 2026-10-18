import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

/**
 * `server-only` existe para romper el build si un módulo de servidor se cuela en
 * el cliente: al importarse, lanza. Esa frontera la vigila el compilador de Next
 * en `npm run build`, no las pruebas, pero sin este alias las pruebas de `lib/`
 * no podrían ni cargar el módulo que van a comprobar.
 */
export default defineConfig({
  // El compilador de Next usa el runtime JSX automático; las pruebas visuales también.
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: {
      'server-only': fileURLToPath(new URL('./lib/pruebas/server-only.ts', import.meta.url)),
    },
  },
  test: {
    maxWorkers: 2,
    // Leer capturas con varios proveedores caídos da vueltas y espera: el plazo
    // por defecto de 5 s cortaría la prueba justo en lo que se quiere comprobar.
    testTimeout: 60_000,
  },
})
