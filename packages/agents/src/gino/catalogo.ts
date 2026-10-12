/**
 * GINO · el catálogo cerrado.
 *
 * Esto es lo único que GINO puede hacer, dicho de una vez: una lista fija de
 * pasos, cada uno con su ficha. El modelo (cuando interviene, en
 * `orden.ts`) recibe esta lista y solo puede elegir una de sus claves — nunca
 * inventar una acción nueva ni un argumento que no esté anclado en la frase.
 * Es la misma decisión de `intencion.ts` y `traductor.ts` (ADR-0003,
 * ADR-0009) aplicada al sistema entero: un asistente que traduce una frase a
 * una acción arbitraria es una inyección de prompt con interfaz de chat.
 *
 * Cada ficha describe, para el modelo y para la web:
 * - `tipo`: la clave del paso, única en todo el catálogo.
 * - `titulo` / `descripcion`: qué es y en qué se diferencia de sus vecinas
 *   (el modelo confunde lo parecido, no lo distinto).
 * - `ambito`: si hace falta un proyecto o no.
 * - `riesgo`: 'leer' no cambia nada; 'reversible' cambia algo pero se puede
 *   deshacer sin drama; 'confirmar' es lo que la web SIEMPRE enseña con la
 *   tarjeta «Hazlo / Cambiar / Descartar» antes de tocarlo aunque venga de
 *   una frase clarísima — borrar, desconectar, decidir una aprobación,
 *   cambiar el nivel de publicar o parar todo.
 * - `args`: qué necesita cada paso y con qué forma.
 */

/** Las formas de argumento que entiende el catálogo. Nada más existe. */
export type TipoArgumento =
  | { tipo: 'texto' }
  | { tipo: 'numero'; min: number; max: number }
  /** Una hora del día, 0 a 23. */
  | { tipo: 'hora' }
  /** Varios valores del mismo tipo base: cuentas, horas, plataformas… */
  | { tipo: 'lista'; de: 'texto' | 'hora' | 'enum'; valores?: readonly string[] }
  | { tipo: 'enum'; valores: readonly string[] }
  | { tipo: 'booleano' }

export interface ArgDef {
  tipo: TipoArgumento
  obligatorio: boolean
  /**
   * `true` cuando este argumento tiene que aparecer, normalizado, en la frase
   * del usuario o en sus turnos previos. Es el cierre de seguridad de
   * `orden.ts`: el modelo puede elegir el TIPO de paso, nunca inventarse un
   * @handle, una URL o un nombre que nadie escribió.
   */
  anclado?: boolean
  descripcion?: string
}

export type Riesgo = 'leer' | 'reversible' | 'confirmar'
export type Ambito = 'global' | 'proyecto'

export interface FichaCatalogo {
  /** Clave única del paso. Es lo que el modelo devuelve en `pasos[].tipo`. */
  tipo: string
  titulo: string
  /** Para el modelo: en qué se diferencia de sus vecinas del catálogo. */
  descripcion: string
  ambito: Ambito
  riesgo: Riesgo
  args: Record<string, ArgDef>
  ejemplo: string
}

const PLATAFORMAS = ['instagram', 'facebook', 'youtube', 'tiktok'] as const
const PLATAFORMAS_CONECTABLES = ['instagram', 'facebook', 'youtube', 'google'] as const
const LIENZOS = ['9:16', '4:5', '1:1', '16:9'] as const

/** Atajo: un argumento de texto anclado y obligatorio (un nombre, un @handle…). */
function textoAnclado(descripcion: string): ArgDef {
  return { tipo: { tipo: 'texto' }, obligatorio: true, anclado: true, descripcion }
}

/** Atajo: una lista de textos anclados (cuentas, enlaces), obligatoria. */
function listaAnclada(descripcion: string): ArgDef {
  return { tipo: { tipo: 'lista', de: 'texto' }, obligatorio: true, anclado: true, descripcion }
}

function numeroOpcional(min: number, max: number, descripcion: string): ArgDef {
  return { tipo: { tipo: 'numero', min, max }, obligatorio: false, descripcion }
}

/**
 * El catálogo entero.
 *
 * El orden es el orden en el que conviene enseñarlo: leer primero (siempre
 * seguro), luego lo que cambia algo de un proyecto, y al final lo que toca el
 * sistema entero o pide confirmación siempre.
 */
export const CATALOGO: FichaCatalogo[] = [
  // --- Leer. Nunca cambian nada. ---
  {
    tipo: 'resumen',
    titulo: 'Resumen',
    descripcion: 'qué ha pasado en general, sin pedir un tema concreto',
    ambito: 'proyecto',
    riesgo: 'leer',
    args: {},
    ejemplo: 'dame un resumen de hoy',
  },
  {
    tipo: 'publicado',
    titulo: 'Publicaciones',
    descripcion: 'qué salió publicado ya, y en qué cuenta',
    ambito: 'proyecto',
    riesgo: 'leer',
    args: {},
    ejemplo: 'qué se ha publicado en la última hora',
  },
  {
    tipo: 'que_toca',
    titulo: 'Qué toca',
    descripcion: 'qué hueco del plan viene ahora',
    ambito: 'proyecto',
    riesgo: 'leer',
    args: {},
    ejemplo: 'qué toca hoy',
  },
  {
    tipo: 'investigacion',
    titulo: 'Investigación (leer)',
    descripcion: 'ENSEÑAR lo que ya se investigó; no sale a buscar nada nuevo',
    ambito: 'proyecto',
    riesgo: 'leer',
    args: {},
    ejemplo: 'qué has encontrado esta semana',
  },
  {
    tipo: 'contenido',
    titulo: 'Contenido',
    descripcion: 'ENSEÑAR las ideas y guiones que ya están escritos; no escribe nada',
    ambito: 'proyecto',
    riesgo: 'leer',
    args: {},
    ejemplo: 'qué ideas hay',
  },
  {
    tipo: 'analitica',
    titulo: 'Analítica',
    descripcion: 'cómo están funcionando las publicaciones: números',
    ambito: 'proyecto',
    riesgo: 'leer',
    args: {},
    ejemplo: 'cómo van las publicaciones',
  },
  {
    tipo: 'aprendizajes',
    titulo: 'Aprendizajes',
    descripcion: 'qué conclusiones sacó el sistema de sus propios números',
    ambito: 'proyecto',
    riesgo: 'leer',
    args: {},
    ejemplo: 'qué has aprendido',
  },
  {
    tipo: 'pendiente',
    titulo: 'Pendiente',
    descripcion: 'qué está esperando a alguien: aprobaciones, fallos, cosas a medias',
    ambito: 'proyecto',
    riesgo: 'leer',
    args: {},
    ejemplo: 'qué falta',
  },
  {
    tipo: 'costes',
    titulo: 'Costes',
    descripcion: 'cuánto se ha gastado',
    ambito: 'proyecto',
    riesgo: 'leer',
    args: {},
    ejemplo: 'cuánto se ha gastado este mes',
  },
  {
    tipo: 'estado',
    titulo: 'Estado',
    descripcion: 'si el sistema está vivo y si algo va mal',
    ambito: 'global',
    riesgo: 'leer',
    args: {},
    ejemplo: 'va algo mal',
  },
  {
    tipo: 'conexiones',
    titulo: 'Conexiones',
    descripcion:
      'PREGUNTAR si una cuenta está conectada y responde (Google, Instagram…). Para conectarla es «conectar»',
    ambito: 'proyecto',
    riesgo: 'leer',
    args: {},
    ejemplo: '¿ya está conectada Google?',
  },
  {
    tipo: 'biblioteca',
    titulo: 'Biblioteca',
    descripcion: 'ENSEÑAR el material que ya existe: imágenes, vídeos, audio',
    ambito: 'proyecto',
    riesgo: 'leer',
    args: {},
    ejemplo: 'qué imágenes hay',
  },
  {
    tipo: 'videos',
    titulo: 'Vídeos',
    descripcion:
      'PREGUNTAR dónde ver el vídeo ya generado: cuántos hay, en qué formato y desde cuándo. No es el recuento genérico de "biblioteca" ni "conectar"',
    ambito: 'proyecto',
    riesgo: 'leer',
    args: {},
    ejemplo: 'dónde puedo ver el vídeo generado',
  },
  {
    tipo: 'publicar_estado',
    titulo: 'Publicar solo',
    descripcion:
      'PREGUNTAR si ya se puede publicar solo en cada red (YouTube, Instagram, Facebook, TikTok) y qué falta. No publica nada',
    ambito: 'proyecto',
    riesgo: 'leer',
    args: {},
    ejemplo: '¿qué falta para publicar en Instagram?',
  },
  {
    tipo: 'saludo',
    titulo: 'Saludo',
    descripcion: 'un simple hola, sin pedir nada más',
    ambito: 'global',
    riesgo: 'leer',
    args: {},
    ejemplo: 'hola',
  },
  {
    tipo: 'historial',
    titulo: 'Historial',
    descripcion: 'qué pasó y cuándo, con hora exacta de cada cosa, en una ventana de tiempo',
    ambito: 'proyecto',
    riesgo: 'leer',
    args: {
      ventana: {
        tipo: { tipo: 'texto' },
        obligatorio: false,
        anclado: true,
        descripcion: 'de qué periodo habla: "el martes", "esta semana", "entre X e Y"',
      },
      filtro: {
        tipo: { tipo: 'texto' },
        obligatorio: false,
        anclado: true,
        descripcion: 'un tema o cuenta concretos, si la frase lo dice',
      },
    },
    ejemplo: 'qué pasó el martes en ropa infantil',
  },

  // --- Hacer, sin necesidad de confirmar. ---
  {
    tipo: 'crear_proyecto',
    titulo: 'Crear proyecto',
    descripcion: 'dar de alta un proyecto nuevo; no toca uno que ya exista',
    ambito: 'global',
    riesgo: 'reversible',
    args: {
      nombre: textoAnclado('el nombre del proyecto nuevo'),
      descripcion: {
        tipo: { tipo: 'texto' },
        obligatorio: false,
        anclado: true,
        descripcion: 'a qué se dedica, si la frase lo dice',
      },
    },
    ejemplo: 'vamos a hacer un nuevo proyecto para la tienda Luna',
  },
  {
    tipo: 'competidores',
    titulo: 'Competidores',
    descripcion: 'guardar cuentas AJENAS a vigilar como competencia; no son las cuentas propias',
    ambito: 'proyecto',
    riesgo: 'reversible',
    args: { cuentas: listaAnclada('@handles o URLs de perfiles de la competencia') },
    ejemplo: 'las competencias son @mimos.kids y @bebeshop',
  },
  {
    tipo: 'referencias',
    titulo: 'Referencias',
    descripcion: 'guardar cuentas o enlaces PROPIOS o de inspiración; no son competencia',
    ambito: 'proyecto',
    riesgo: 'reversible',
    args: { enlaces: listaAnclada('URLs o @handles propios o de inspiración') },
    ejemplo: 'esta es mi cuenta: @mitienda',
  },
  {
    tipo: 'investigar',
    titulo: 'Investigar',
    descripcion: 'ENCENDER la investigación (salir a buscar en las fuentes); no enseña nada',
    ambito: 'proyecto',
    riesgo: 'reversible',
    args: {},
    ejemplo: 'programa la investigación',
  },
  {
    tipo: 'campana',
    titulo: 'Campaña',
    descripcion:
      'poner el proyecto en piloto automático durante N días, con su horario y cadencia; agrupa hora+duración+frecuencia en un solo paso',
    ambito: 'proyecto',
    riesgo: 'reversible',
    args: {
      dias: { tipo: { tipo: 'numero', min: 1, max: 180 }, obligatorio: true, anclado: true },
      horas: {
        tipo: { tipo: 'lista', de: 'hora' },
        obligatorio: false,
        anclado: true,
        descripcion: 'a qué hora(s) del día publicar',
      },
      piezasPorSemana: numeroOpcional(1, 70, 'cuántas piezas a la semana'),
      plataformas: {
        tipo: { tipo: 'lista', de: 'enum', valores: PLATAFORMAS },
        obligatorio: false,
        anclado: true,
      },
    },
    ejemplo: 'publica a las 3pm durante 10 días',
  },
  {
    tipo: 'conectar',
    titulo: 'Conectar cuenta',
    descripcion: 'dar acceso a una red social mediante el OAuth oficial; nunca recibe contraseñas',
    ambito: 'proyecto',
    riesgo: 'reversible',
    args: {
      plataforma: {
        tipo: { tipo: 'enum', valores: PLATAFORMAS_CONECTABLES },
        obligatorio: true,
        anclado: true,
      },
    },
    ejemplo: 'conecta mi instagram',
  },
  {
    tipo: 'imagen',
    titulo: 'Generar imagen',
    descripcion: 'DIBUJAR una imagen nueva a partir de una descripción',
    ambito: 'proyecto',
    riesgo: 'reversible',
    args: {
      prompt: textoAnclado('qué dibujar, literal de la frase'),
    },
    ejemplo: 'genera una imagen de un plato de pasta',
  },
  {
    tipo: 'adaptar',
    titulo: 'Adaptar imagen',
    descripcion: 'recortar una imagen que YA existe a otro formato; no dibuja nada nuevo',
    ambito: 'proyecto',
    riesgo: 'reversible',
    args: {
      formatos: {
        tipo: { tipo: 'lista', de: 'enum', valores: LIENZOS },
        obligatorio: false,
        anclado: true,
      },
    },
    ejemplo: 'adapta la última imagen a historia',
  },
  {
    tipo: 'rotular',
    titulo: 'Poner un titular',
    descripcion: 'escribir un texto ENCIMA de una imagen que ya existe',
    ambito: 'proyecto',
    riesgo: 'reversible',
    args: {
      titular: textoAnclado('el texto a escribir, literal de la frase'),
    },
    ejemplo: 'ponle un titular que diga «Abrimos los domingos»',
  },
  {
    tipo: 'escribir',
    titulo: 'Escribir',
    descripcion: 'PROPONER ideas o redactar guiones nuevos',
    ambito: 'proyecto',
    riesgo: 'reversible',
    args: {},
    ejemplo: 'dame ideas',
  },
  {
    tipo: 'montar',
    titulo: 'Montar el vídeo',
    descripcion: 'MONTAR en vídeo un guion que YA está escrito; no escribe nada nuevo',
    ambito: 'proyecto',
    riesgo: 'reversible',
    args: {},
    ejemplo: 'monta el vídeo del guion',
  },
  {
    tipo: 'crear_videos',
    titulo: 'Crear vídeos por encargo',
    descripcion:
      'Preparar de uno a cinco vídeos sobre temas explícitos. No publica. Usa 30 s, vertical, sin narración ni música, material propio y sin textos de redes; las demás opciones se eligen en Crear vídeos.',
    ambito: 'proyecto',
    riesgo: 'confirmar',
    args: { temas: listaAnclada('de uno a cinco temas explícitos, literales de la frase') },
    ejemplo: 'crea vídeos: ropa infantil; cuidado de prendas',
  },
  {
    tipo: 'planificar',
    titulo: 'Planificar',
    descripcion: 'trazar o repasar el plan de los próximos treinta días',
    ambito: 'proyecto',
    riesgo: 'reversible',
    args: {},
    ejemplo: 'haz el plan del mes',
  },
  {
    tipo: 'pausar',
    titulo: 'Pausar',
    descripcion: 'parar UN proyecto; "parar todo" es un paso distinto',
    ambito: 'proyecto',
    riesgo: 'reversible',
    args: {
      motivo: { tipo: { tipo: 'texto' }, obligatorio: false, anclado: true },
    },
    ejemplo: 'pausa el proyecto',
  },
  {
    tipo: 'reanudar',
    titulo: 'Reanudar',
    descripcion: 'volver a arrancar un proyecto pausado',
    ambito: 'proyecto',
    riesgo: 'reversible',
    args: {},
    ejemplo: 'reanuda',
  },
  {
    tipo: 'encargarse',
    titulo: 'Encargarse de la semana',
    descripcion:
      'el encargo entero de una semana: encender el piloto y sacar el contenido ya, sin esperar al reloj',
    ambito: 'proyecto',
    riesgo: 'reversible',
    args: {},
    ejemplo: 'haz el contenido de la semana y publícalo en las redes',
  },
  {
    tipo: 'ajustes',
    titulo: 'Cambiar ajustes',
    descripcion:
      'cambiar la ficha del proyecto: tono, temas vetados, zona horaria, horizonte del piloto; NO el nivel de publicar',
    ambito: 'proyecto',
    riesgo: 'reversible',
    args: {
      tono: { tipo: { tipo: 'texto' }, obligatorio: false, anclado: true },
      temasVetados: { tipo: { tipo: 'lista', de: 'texto' }, obligatorio: false, anclado: true },
      zonaHoraria: { tipo: { tipo: 'texto' }, obligatorio: false, anclado: true },
      horizonteDias: numeroOpcional(1, 180, 'el horizonte del piloto en días'),
    },
    ejemplo: 'cambia el tono a más cercano',
  },
  {
    tipo: 'presupuesto',
    titulo: 'Presupuesto',
    descripcion: 'fijar el límite de gasto mensual del proyecto',
    ambito: 'proyecto',
    riesgo: 'reversible',
    args: {
      limiteEuros: {
        tipo: { tipo: 'numero', min: 0, max: 100000 },
        obligatorio: true,
        anclado: true,
      },
    },
    ejemplo: 'pon un límite de 50 euros al mes',
  },
  {
    tipo: 'crear_fuente',
    titulo: 'Añadir fuente',
    descripcion: 'añadir una fuente nueva para investigar; no la activa ni la quita',
    ambito: 'proyecto',
    riesgo: 'reversible',
    args: {
      url: textoAnclado('la URL de la fuente'),
    },
    ejemplo: 'añade esta fuente: https://ejemplo.com/blog',
  },
  {
    tipo: 'activar_fuente',
    titulo: 'Activar o desactivar fuente',
    descripcion: 'encender o apagar una fuente que ya existe, sin borrarla',
    ambito: 'proyecto',
    riesgo: 'reversible',
    args: {
      nombre: textoAnclado('la fuente a activar o desactivar'),
      encender: { tipo: { tipo: 'booleano' }, obligatorio: true },
    },
    ejemplo: 'apaga esa fuente',
  },
  {
    tipo: 'programar_publicacion',
    titulo: 'Programar publicación',
    descripcion: 'cambiar la hora a la que sale una pieza ya preparada',
    ambito: 'proyecto',
    riesgo: 'reversible',
    args: {
      cuando: textoAnclado('la nueva fecha u hora'),
    },
    ejemplo: 'programa esa pieza para mañana a las 9',
  },
  {
    tipo: 'sincronizar_drive',
    titulo: 'Sincronizar Drive',
    descripcion: 'volver a leer las carpetas de Drive conectadas ahora mismo',
    ambito: 'proyecto',
    riesgo: 'reversible',
    args: {},
    ejemplo: 'sincroniza el drive',
  },
  {
    tipo: 'añadir_carpeta',
    titulo: 'Añadir carpeta de Drive',
    descripcion: 'conectar una carpeta de Drive nueva para leer material de ahí',
    ambito: 'proyecto',
    riesgo: 'reversible',
    args: {
      folderId: textoAnclado('el identificador o enlace de la carpeta'),
    },
    ejemplo: 'añade esta carpeta de Drive',
  },
  {
    tipo: 'analizar_enlace',
    titulo: 'Analizar enlace',
    descripcion: 'estudiar una URL suelta (propia, de un competidor o de referencia)',
    ambito: 'proyecto',
    riesgo: 'reversible',
    args: {
      url: textoAnclado('la URL a analizar'),
    },
    ejemplo: 'analiza este enlace: https://instagram.com/otra_cuenta',
  },

  // --- Confirmar siempre: borrar, desconectar, decidir, publicar, parar todo. ---
  {
    tipo: 'quitar_fuente',
    titulo: 'Quitar fuente',
    descripcion: 'BORRAR una fuente; a diferencia de activar/desactivar, no se puede deshacer',
    ambito: 'proyecto',
    riesgo: 'confirmar',
    args: {
      nombre: textoAnclado('la fuente a quitar'),
    },
    ejemplo: 'quita esa fuente',
  },
  {
    tipo: 'quitar_carpeta',
    titulo: 'Quitar carpeta de Drive',
    descripcion: 'BORRAR una carpeta de Drive conectada',
    ambito: 'proyecto',
    riesgo: 'confirmar',
    args: {
      folderId: textoAnclado('la carpeta a quitar'),
    },
    ejemplo: 'quita esa carpeta de Drive',
  },
  {
    tipo: 'desconectar',
    titulo: 'Desconectar cuenta',
    descripcion: 'quitar el acceso OAuth ya dado a una red social',
    ambito: 'proyecto',
    riesgo: 'confirmar',
    args: {
      plataforma: {
        tipo: { tipo: 'enum', valores: PLATAFORMAS_CONECTABLES },
        obligatorio: true,
        anclado: true,
      },
    },
    ejemplo: 'desconecta instagram',
  },
  {
    tipo: 'decidir_aprobacion',
    titulo: 'Decidir una aprobación',
    descripcion: 'aprobar o rechazar una pieza pendiente de publicar',
    ambito: 'proyecto',
    riesgo: 'confirmar',
    args: {
      decision: { tipo: { tipo: 'enum', valores: ['aprobar', 'rechazar'] }, obligatorio: true },
    },
    ejemplo: 'aprueba esa pieza',
  },
  {
    tipo: 'decidir_idea',
    titulo: 'Decidir una idea',
    descripcion: 'aprobar o rechazar una idea de contenido antes de escribirla',
    ambito: 'proyecto',
    riesgo: 'confirmar',
    args: {
      decision: { tipo: { tipo: 'enum', valores: ['aprobar', 'rechazar'] }, obligatorio: true },
    },
    ejemplo: 'rechaza esa idea',
  },
  {
    tipo: 'decidir_guion',
    titulo: 'Decidir un guion',
    descripcion: 'aprobar o rechazar un guion ya escrito',
    ambito: 'proyecto',
    riesgo: 'confirmar',
    args: {
      decision: { tipo: { tipo: 'enum', valores: ['aprobar', 'rechazar'] }, obligatorio: true },
    },
    ejemplo: 'aprueba ese guion',
  },
  {
    tipo: 'cancelar_publicacion',
    titulo: 'Cancelar publicación',
    descripcion: 'quitar del calendario una pieza ya programada',
    ambito: 'proyecto',
    riesgo: 'confirmar',
    args: {},
    ejemplo: 'cancela esa publicación',
  },
  {
    tipo: 'nivel_publicar',
    titulo: 'Cambiar el nivel de publicar',
    descripcion: 'subir o bajar cuánta autonomía tiene el sistema para publicar solo',
    ambito: 'proyecto',
    riesgo: 'confirmar',
    args: {
      nivel: { tipo: { tipo: 'numero', min: 0, max: 3 }, obligatorio: true, anclado: true },
    },
    ejemplo: 'sube el nivel de publicar a automático',
  },
  {
    tipo: 'parar_todo',
    titulo: 'Parar todo',
    descripcion: 'pausar TODOS los proyectos a la vez; no es pausar uno solo',
    ambito: 'global',
    riesgo: 'confirmar',
    args: {
      motivo: { tipo: { tipo: 'texto' }, obligatorio: false, anclado: true },
    },
    ejemplo: 'para todo',
  },
]

/** Busca una ficha por su tipo. `undefined` si no existe: el catálogo es cerrado. */
export function buscarFicha(tipo: string): FichaCatalogo | undefined {
  return CATALOGO.find((f) => f.tipo === tipo)
}

/** Los tipos que SIEMPRE piden confirmación, sea cual sea su origen. */
const TIPOS_CONFIRMAR = new Set(CATALOGO.filter((f) => f.riesgo === 'confirmar').map((f) => f.tipo))

/**
 * Si una orden necesita la tarjeta «Hazlo / Cambiar / Descartar» antes de
 * ejecutarse.
 *
 * Dos motivos, y basta uno: que alguno de sus pasos sea de los que siempre
 * confirman (borrar, desconectar, decidir, publicar, parar todo), o que la
 * orden tenga más de un paso — una orden compuesta se equivoca de más
 * maneras que una suelta, y ahí no basta con que cada paso por separado
 * parezca inocuo.
 */
export function necesitaConfirmacion(orden: { pasos: readonly { tipo: string }[] }): boolean {
  if (orden.pasos.length > 1) return true
  return orden.pasos.some((p) => TIPOS_CONFIRMAR.has(p.tipo))
}
