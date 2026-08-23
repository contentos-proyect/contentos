import type { Aspect } from '../edl'

/**
 * Identificador de composición por formato.
 *
 * Vive en un `.ts` sin JSX a propósito: lo necesitan tanto `Root.tsx` como el
 * renderizador, y este último lo importan paquetes que no tienen React ni
 * configuración de JSX. Tenerlo en el `.tsx` obligaba a todo el monorepo a
 * activar `jsx` en su tsconfig solo para leer una plantilla de cadena.
 */
export const compositionId = (aspect: Aspect): string => `timeline-${aspect.replace(':', 'x')}`
