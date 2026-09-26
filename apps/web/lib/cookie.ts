/**
 * El nombre de la cookie de sesión, y nada más.
 *
 * Vive solo en su fichero porque lo necesitan dos mundos que no pueden
 * mezclarse: `lib/auth.ts`, que corre en el servidor con acceso a la base, y
 * `proxy.ts`, que corre antes de cada petición y debe permanecer diminuto.
 * Si el proxy importara `auth`, arrastraría con él el cableado entero del
 * motor —base de datos, agentes, adaptadores— a un sitio donde no se puede.
 */
export const COOKIE = 'contentos_sesion'

/**
 * La cabecera con la que el proxy le dice al layout qué ruta se pidió. Solo la
 * pone el proxy, que no corre en `/login`: si falta, se está pintando la puerta.
 */
export const CABECERA_RUTA = 'x-contentos-ruta'
