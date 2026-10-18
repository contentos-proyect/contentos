/**
 * El catálogo de módulos del producto.
 *
 * Es la ÚNICA fuente de verdad sobre qué existe y en qué estado está. De aquí
 * salen la navegación, las insignias y la pantalla de estado, así que no puede
 * haber una sección que la barra lateral anuncie y no exista, ni una que
 * funcione a medias sin decirlo.
 *
 * Esto convierte «nada de botones falsos» en algo que el código impide, no en
 * algo que yo recuerde. Un módulo no puede presentarse como terminado si aquí
 * pone otra cosa, y cambiar el estado obliga a tocar este fichero — que es
 * exactamente el sitio donde alguien va a mirar cuando pregunte «¿qué funciona
 * ya?».
 */

export type EstadoModulo =
  /** Conectado al motor de punta a punta. Lo que se ve es real. */
  | 'listo'
  /** Funciona, pero le falta parte de lo prometido. La pantalla dice cuál. */
  | 'parcial'
  /** El código está; falta que Alberto conecte una cuenta o una clave. */
  | 'requiere-conexion'
  /** Todavía no construido. Se muestra para que se sepa que viene. */
  | 'proximamente'

export interface Modulo {
  slug: string
  nombre: string
  descripcion: string
  icono: IconName
  estado: EstadoModulo
  /** Qué falta exactamente. Obligatorio si no está listo. */
  pendiente?: string
}

export type IconName =
  | 'panel'
  | 'proyecto'
  | 'agente'
  | 'lupa'
  | 'biblioteca'
  | 'crear'
  | 'calendario'
  | 'enviar'
  | 'aprobar'
  | 'grafico'
  | 'cerebro'
  | 'actividad'
  | 'ajustes'
  | 'nube'
  | 'enchufe'
  | 'mas'
  | 'rayo'
  | 'gino'
  | 'comentario'

/** Secciones de un proyecto concreto. El orden es el del flujo de trabajo. */
export const MODULOS_PROYECTO: Modulo[] = [
  {
    // Primero porque es la puerta de entrada: lo que hay debajo también se puede
    // pedir hablando. Las demás pantallas siguen existiendo porque enseñan el
    // detalle entero, y una conversación no sustituye una tabla.
    slug: 'gino',
    nombre: 'GINO',
    descripcion: 'Pregúntale o mándale algo, en una frase',
    icono: 'gino',
    estado: 'parcial',
    pendiente:
      'Entiende una lista cerrada de cosas —resumen, publicaciones, costes, generar imagen, investigar, planificar, pausar— y lo que no entiende lo dice. Traducir cualquier frase al catálogo con un modelo llegará cuando haya clave configurada.',
  },
  {
    slug: '',
    nombre: 'Resumen',
    descripcion: 'Qué ha pasado en este proyecto',
    icono: 'panel',
    estado: 'listo',
  },
  {
    slug: 'investigacion',
    nombre: 'Investigación',
    descripcion: 'Fuentes, hallazgos y preguntas sobre lo encontrado',
    icono: 'lupa',
    estado: 'listo',
  },
  {
    slug: 'referencias',
    nombre: 'Analizar enlaces',
    descripcion: 'Pega un enlace de la competencia o de tus redes y el sistema lo evalúa',
    icono: 'rayo',
    estado: 'parcial',
    pendiente:
      'Instagram da datos oficiales al conectar Meta; TikTok y Facebook, de momento, con capturas de pantalla o pegando el texto del post.',
  },
  {
    slug: 'agentes',
    nombre: 'Agentes',
    descripcion: 'Qué hace el sistema solo y cada cuánto',
    icono: 'agente',
    estado: 'listo',
  },
  {
    slug: 'contenido',
    nombre: 'Contenido',
    descripcion: 'Ideas, guiones y textos por plataforma',
    icono: 'crear',
    estado: 'listo',
  },
  {
    slug: 'crear-videos',
    nombre: 'Crear vídeos',
    descripcion: 'Temas o guiones, opciones y seguimiento individual por lote',
    icono: 'crear',
    estado: 'parcial',
    pendiente:
      'Los temas necesitan investigación; la voz y los bancos necesitan claves configuradas. Prepara borradores, nunca publica automáticamente.',
  },
  {
    slug: 'biblioteca',
    nombre: 'Biblioteca',
    descripcion: 'Vídeos, audio e imágenes del proyecto',
    icono: 'biblioteca',
    estado: 'parcial',
    pendiente:
      'Se sube desde el navegador hasta 8 MB por archivo; un vídeo largo sigue entrando por ruta.',
  },
  {
    slug: 'calendario',
    nombre: 'Calendario',
    descripcion: 'Mes, semana y programación de archivos propios',
    icono: 'calendario',
    estado: 'parcial',
    pendiente:
      'La hora se conserva en la zona del proyecto. El envío exige su permiso; vídeos desde Biblioteca. Sin arrastre ni TikTok directo.',
  },
  {
    slug: 'publicaciones',
    nombre: 'Publicaciones',
    descripcion: 'Historial de envíos y su estado real',
    icono: 'enviar',
    estado: 'listo',
  },
  {
    slug: 'atencion',
    nombre: 'Atención',
    descripcion: 'WhatsApp por negocio, respuestas aprobadas y control humano',
    icono: 'comentario',
    estado: 'requiere-conexion',
    pendiente:
      'Necesita la API oficial y verificar cada número. IA con consentimiento y revisión; respuestas aprobadas automáticas opcionales. Sin plantillas fuera de 24 horas ni cuenta real certificada.',
  },
  {
    slug: 'comentarios',
    nombre: 'Comentarios',
    descripcion: 'Lo que escribe la gente, con una respuesta propuesta para cada uno',
    icono: 'comentario',
    estado: 'parcial',
    pendiente:
      'YouTube lee y contesta (tras reconectar la cuenta con el permiso de comentarios); Instagram y Facebook, cuando la app de Meta esté desbloqueada. Ninguna respuesta sale sin tu permiso.',
  },
  {
    slug: 'conexiones',
    nombre: 'Conexiones',
    descripcion: 'Redes sociales y Google Drive',
    icono: 'enchufe',
    estado: 'requiere-conexion',
    pendiente:
      'El circuito de OAuth está entero y las credenciales se guardan cifradas. Falta que crees la app en cada plataforma: la pantalla dice cómo.',
  },
  {
    slug: 'analitica',
    nombre: 'Analítica',
    descripcion: 'Cómo funcionó lo publicado',
    icono: 'grafico',
    estado: 'requiere-conexion',
    pendiente:
      'El circuito de medición está hecho y probado. Los números los da cada plataforma, así que hasta conectar una cuenta no hay de dónde sacarlos.',
  },
  {
    slug: 'aprendizaje',
    nombre: 'Aprendizaje',
    descripcion: 'Qué ha aprendido el sistema y por qué',
    icono: 'cerebro',
    estado: 'listo',
  },
  {
    slug: 'ajustes',
    nombre: 'Ajustes',
    descripcion: 'Identidad, voz, autonomía y presupuesto',
    icono: 'ajustes',
    estado: 'listo',
  },
]

/** Secciones que no son de un proyecto concreto. */
export const MODULOS_GLOBALES: Modulo[] = [
  {
    slug: '/',
    nombre: 'Panel',
    descripcion: 'Todos los proyectos de un vistazo',
    icono: 'panel',
    estado: 'listo',
  },
  {
    slug: '/actividad',
    nombre: 'Actividad',
    descripcion: 'Todo lo que ha hecho el sistema, en orden',
    icono: 'actividad',
    estado: 'listo',
  },
  {
    slug: '/aprobaciones',
    nombre: 'Aprobaciones',
    descripcion: 'Lo que espera tu visto bueno',
    icono: 'aprobar',
    estado: 'listo',
  },
  {
    slug: '/ajustes',
    nombre: 'Configuración',
    descripcion: 'Proveedores, cuotas, sistema',
    icono: 'ajustes',
    estado: 'listo',
  },
]

export const ETIQUETA_ESTADO: Record<EstadoModulo, string | null> = {
  listo: null,
  parcial: 'parcial',
  'requiere-conexion': 'requiere conexión',
  proximamente: 'próximamente',
}

export function moduloPorSlug(slug: string): Modulo | undefined {
  return MODULOS_PROYECTO.find((m) => m.slug === slug)
}

export function hrefProyecto(proyecto: string, slug: string): string {
  return slug ? `/projects/${proyecto}/${slug}` : `/projects/${proyecto}`
}
