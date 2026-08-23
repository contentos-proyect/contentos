import { registerRoot } from 'remotion'
import { RemotionRoot } from './Root'

/**
 * Punto de entrada del bundle de Remotion.
 *
 * Existe solo para llamar a `registerRoot`. Se mantiene aparte de `Root.tsx`
 * porque el empaquetador lo ejecuta como módulo raíz, y mezclarlo con las
 * definiciones de composición haría que importar `Root` desde cualquier otro
 * sitio disparase el registro como efecto secundario.
 */
registerRoot(RemotionRoot)
