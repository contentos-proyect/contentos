/**
 * El día al que se le apunta el consumo de cuota gratuita.
 *
 * Existe porque había DOS definiciones de «hoy» sobre la misma tabla
 * (`provider_usage`): el router apuntaba el gasto con la fecha UTC del proceso
 * de Node, y el panel del sistema lo leía con `current_date`, que es la fecha de
 * la SESIÓN de Postgres. Medido en este equipo el 14/09/2026: la sesión de
 * PGlite abre en `Etc/GMT+5` —heredado de `America/Lima`—, así que de 19:00 a
 * 23:59 hora de Lima el router ya escribe en el día siguiente mientras el panel
 * sigue preguntando por el anterior. Cinco horas de cada día en las que la
 * pantalla decía «0 peticiones» con el sistema trabajando.
 *
 * Se elige UTC y no la hora local por dos razones:
 *
 * 1. La cuota no es nuestra, es de la CLAVE. El que decide cuándo se reinicia
 *    es el proveedor, no nosotros, y ninguno lo hace en la hora de Lima. UTC es
 *    la referencia estable; la hora local solo añadiría un desfase propio.
 * 2. La misma clave se usa desde el portátil y desde la nube. Si el día
 *    dependiera de dónde corre el proceso, el mismo consumo se contaría en dos
 *    casillas distintas y el router creería tener cuota que ya gastó.
 *
 * La regla, entonces: **nadie pregunta la fecha por su cuenta.** Ni
 * `current_date` en SQL, ni `new Date()` suelto en TypeScript. Quien necesite
 * saber a qué día apuntar, llama aquí. `usage-store.test.ts` lo vigila desde
 * una sesión de base de datos en otra zona horaria.
 */
export function diaDeCuota(ahora: Date = new Date()): string {
  return ahora.toISOString().slice(0, 10)
}
