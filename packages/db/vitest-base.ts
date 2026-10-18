import { defineConfig } from 'vitest/config'

/**
 * La configuración de los paquetes que levantan base de datos en sus pruebas.
 *
 * Vive aquí, en el paquete que la sirve (`createTestDb`), para que los tres que
 * la usan —`agents`, `engine` y `db`— no se separen: el día que el montaje tarde
 * más, se cambia en un sitio y no en tres.
 */
export default defineConfig({
  test: {
    // Cada fichero levanta su propio Postgres WASM. Sin límite, la ampliación
    // a 38 migraciones agotaba CPU/memoria y disparaba falsos tiempos de espera.
    // Limitamos concurrencia en vez de esconder el fallo ampliando los plazos.
    maxWorkers: 2,
    /**
     * Levantar la base de pruebas tarda más de lo que vitest espera por defecto.
     *
     * `createTestDb()` arranca una PGlite y le pasa las veinte migraciones. En
     * solitario son unos 4 segundos; con veintiún ficheros corriendo en
     * paralelo, el arranque compite por CPU y disco y se pasa del límite de
     * 10 s. Ocurrió de verdad el 14/09/2026: `usage-store.test.ts` pasaba sola y
     * se caía dentro de `npm run verify`, con «Hook timed out in 10000ms». Es un
     * fallo de reloj, no de la prueba, y en los corredores de la CI —más lentos
     * que este portátil— el margen hace todavía más falta.
     *
     * No se toca `testTimeout`, y es deliberado: ese sí debe seguir siendo corto
     * para que una prueba colgada se note. Lo que se alarga es solo el montaje.
     */
    hookTimeout: 60_000,
  },
})
