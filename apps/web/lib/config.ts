import 'server-only'
import { ZONA_HORARIA_POR_DEFECTO, zonaHorariaValida, type ProjectId } from '@contentos/core'
import { db } from './engine'

/**
 * La ficha de un proyecto.
 *
 * Este objeto es el CONTRATO entre lo que Alberto rellena en la interfaz y lo
 * que los agentes leen para trabajar. Las rutas importan: `identity.name` y
 * `voice.forbidden` no son nombres bonitos, son exactamente lo que consultan
 * los manejadores de contenido. Cambiarlas aquí sin cambiarlas allí haría que
 * la interfaz pareciera funcionar y los agentes siguieran a ciegas.
 *
 * Se guarda en `project_config_revisions`, que es append-only: cada cambio es
 * una revisión nueva con su motivo y su autor. Sin ese historial no habría
 * forma de responder «¿por qué este proyecto empezó a hablar así?» cuando el
 * Learning Agent lleve meses ajustando la voz.
 */
export interface ProjectConfig {
  identity: {
    name: string
    /** Marca personal, negocio, medio, afición… Orienta el tono por defecto. */
    type: string
    description: string
    goals: string
    audience: string
    market: string
    lang: string
    /**
     * Zona horaria IANA del proyecto (`Europe/Madrid`, `America/Caracas`…).
     *
     * Es la mitad que le faltaba a `content_plan_slots.hour` (RETOMAR §14,
     * E1): esa hora se guarda «en la zona del proyecto», y sin saber cuál es
     * esa zona no hay forma de convertirla en el instante real que se manda a
     * `publications.scheduled_for`. `packages/agents` no puede importar de
     * aquí —los paquetes no dependen de la web—, así que lee la MISMA columna
     * (`project_config.config->'identity'->>'zonaHoraria'`) con su propio
     * código y el mismo valor por defecto (`zonaHorariaDelProyecto` en
     * `packages/agents/src/config-proyecto.ts`). Cambiar el defecto aquí sin
     * cambiarlo allí volvería a desincronizar lo que la pantalla promete de lo
     * que el motor ejecuta.
     */
    zonaHoraria: string
  }
  brand: {
    logoUrl: string
    /** Colores en hex. El primero manda. */
    colors: string[]
    visualStyle: string
    tone: string
  }
  content: {
    topics: string[]
    /** Temas que este proyecto no toca. */
    bannedTopics: string[]
    references: string[]
  }
  /** Reglas duras que aplican los guardarraíles al revisar un guion. */
  voice: {
    forbidden: string[]
    maxHookChars: number
    lang: string
  }
  research: {
    enabled: boolean
    baseIntervalSeconds: number
  }
  /**
   * Nivel de autonomía por acción (0-3).
   *
   * No es un interruptor global: investigar puede ir solo mientras publicar
   * sigue pidiendo permiso. Mezclarlos obligaría a elegir entre un sistema
   * inútil y uno que publica sin mirar.
   */
  autonomy: Record<string, number>
  /**
   * El piloto automático.
   *
   * `horizonteDias` es cuántos días trata de cubrir el plan cuando el sistema
   * trabaja solo: cualquier entero entre uno y ciento ochenta. No decide SI el
   * piloto está encendido —eso lo dice la programación `plan`
   * (`lib/piloto.ts`)— solo con qué horizonte trabaja la próxima vez que trace
   * uno nuevo. Cambiarlo no toca el plan vigente: `plan.draft` es idempotente y
   * no reescribe uno que ya cubre hoy (ver el comentario de `createPlanDraft`).
   */
  piloto: {
    horizonteDias: number
    /**
     * Cuándo termina la campaña que pidió GINO, como fecha local
     * (`YYYY-MM-DD`) en la zona del proyecto. `null` = sin campaña con fecha
     * de fin (el piloto encendido a mano, o desde Ajustes, no la lleva).
     * La revisa `packages/agents/src/avisos/revisar.ts` para apagar sola la
     * programación `plan` el día que se cumple.
     */
    finCampana: string | null
  }
  /**
   * Lo que lee el motor de vídeo. `voz` es la del proyecto (una de ElevenLabs
   * con prefijo `eleven:`, o un nombre de Aura), y `false` la apaga.
   * `paraNinos` declara cada subida a YouTube como contenido para niños.
   */
  video?: { voz?: string | false; primary?: string; paraNinos?: boolean }
}

/** El horizonte del piloto es libre: cualquier entero de 1 a 180 días. */
export const HORIZONTE_PILOTO_MIN = 1
export const HORIZONTE_PILOTO_MAX = 180

/** Si un número es un horizonte de piloto válido. */
export function horizontePilotoValido(n: number): boolean {
  return Number.isInteger(n) && n >= HORIZONTE_PILOTO_MIN && n <= HORIZONTE_PILOTO_MAX
}

/** Los presets que ofrece el selector de Ajustes; un número libre también vale. */
export const HORIZONTES_PILOTO_VALIDOS = [1, 3, 5, 7, 10, 30, 60] as const

export const CONFIG_POR_DEFECTO: ProjectConfig = {
  identity: {
    name: '',
    type: '',
    description: '',
    goals: '',
    audience: '',
    market: '',
    lang: 'es',
    zonaHoraria: ZONA_HORARIA_POR_DEFECTO,
  },
  brand: { logoUrl: '', colors: [], visualStyle: '', tone: '' },
  content: { topics: [], bannedTopics: [], references: [] },
  voice: { forbidden: [], maxHookChars: 90, lang: 'español' },
  research: { enabled: false, baseIntervalSeconds: 900 },
  // Leer va solo; escribir va solo; publicar pide permiso. Es el reparto que
  // deja al sistema trabajar de noche sin poder meter la pata en público.
  autonomy: { READ: 3, WRITE: 3, PUBLISH: 1 },
  // Una semana: ni tan corto que el plan esté trazando huecos todos los días,
  // ni tan largo que treinta días de calendario esperen a un proyecto que
  // todavía se está afinando.
  piloto: { horizonteDias: 7, finCampana: null },
}

type Profundo = Record<string, unknown>

/** Mezcla lo guardado sobre los valores por defecto, sin perder claves nuevas. */
export function normalizarConfig(bruto: unknown): ProjectConfig {
  const c = (bruto ?? {}) as Profundo
  const sec = (k: keyof ProjectConfig) => (c[k] ?? {}) as Profundo
  const txt = (o: Profundo, k: string, def = '') =>
    typeof o[k] === 'string' ? (o[k] as string) : def
  const lista = (o: Profundo, k: string) =>
    Array.isArray(o[k]) ? (o[k] as unknown[]).filter((v): v is string => typeof v === 'string') : []
  const num = (o: Profundo, k: string, def: number) =>
    typeof o[k] === 'number' && Number.isFinite(o[k]) ? (o[k] as number) : def

  const id = sec('identity')
  const br = sec('brand')
  const co = sec('content')
  const vo = sec('voice')
  const re = sec('research')
  const au = sec('autonomy')
  const pi = sec('piloto')

  const autonomy: Record<string, number> = { ...CONFIG_POR_DEFECTO.autonomy }
  for (const [k, v] of Object.entries(au)) {
    if (typeof v === 'number' && v >= 0 && v <= 3) autonomy[k] = v
  }

  // Cualquier entero de 1 a 180 vale; lo que no lo sea —fila vieja, o escrita a
  // mano con un número raro— cae al de siete días.
  const horizontePedido = num(pi, 'horizonteDias', 7)
  const horizonteDias = horizontePilotoValido(horizontePedido) ? horizontePedido : 7
  const finCampanaBruto = pi['finCampana']
  const finCampana =
    typeof finCampanaBruto === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(finCampanaBruto)
      ? finCampanaBruto
      : null

  return {
    identity: {
      name: txt(id, 'name'),
      type: txt(id, 'type'),
      description: txt(id, 'description'),
      goals: txt(id, 'goals'),
      audience: txt(id, 'audience'),
      market: txt(id, 'market'),
      lang: txt(id, 'lang', 'es'),
      // Cualquier texto que no sea una zona IANA de verdad —vacío, «Lima»,
      // una fila vieja de antes de que existiera este campo— cae al defecto.
      // Lo valida `Intl.DateTimeFormat`, no una lista propia (ver `zona.ts`).
      zonaHoraria: zonaHorariaValida(txt(id, 'zonaHoraria'))
        ? txt(id, 'zonaHoraria')
        : ZONA_HORARIA_POR_DEFECTO,
    },
    brand: {
      logoUrl: txt(br, 'logoUrl'),
      colors: lista(br, 'colors'),
      visualStyle: txt(br, 'visualStyle'),
      tone: txt(br, 'tone'),
    },
    content: {
      topics: lista(co, 'topics'),
      bannedTopics: lista(co, 'bannedTopics'),
      references: lista(co, 'references'),
    },
    voice: {
      forbidden: lista(vo, 'forbidden'),
      maxHookChars: num(vo, 'maxHookChars', 90),
      lang: txt(vo, 'lang', 'español'),
    },
    research: {
      enabled: re['enabled'] === true,
      baseIntervalSeconds: num(re, 'baseIntervalSeconds', 900),
    },
    autonomy,
    piloto: { horizonteDias, finCampana },
    ...(c['video'] && typeof c['video'] === 'object'
      ? { video: c['video'] as NonNullable<ProjectConfig['video']> }
      : {}),
  }
}

export async function leerConfig(projectId: ProjectId): Promise<ProjectConfig> {
  const database = await db()
  const fila = await database.withProject(projectId, (sql) =>
    sql.maybeOne<{ config: unknown }>(`select config from project_config limit 1`),
  )
  return normalizarConfig(fila?.config)
}

/**
 * Guarda una revisión nueva. Nunca hace UPDATE.
 *
 * `motivo` y `autor` son obligatorios a propósito: el día que el sistema
 * empiece a cambiarse la estrategia solo, la pregunta que va a importar no es
 * «¿qué dice la configuración?» sino «¿quién la cambió y por qué?».
 */
export async function guardarConfig(
  projectId: ProjectId,
  config: ProjectConfig,
  motivo: string,
  autor = 'user:alberto',
): Promise<number> {
  const database = await db()
  return database.withProject(projectId, async (sql) => {
    const fila = await sql.one<{ revision: number }>(
      `insert into project_config_revisions (project_id, revision, config, reason, changed_by)
       select $1,
              coalesce((select max(revision) from project_config_revisions where project_id = $1), 0) + 1,
              $2, $3, $4
       returning revision`,
      [projectId, JSON.stringify(config), motivo, autor],
    )
    return fila.revision
  })
}

/** Convierte un textarea de líneas o una lista separada por comas en array. */
export function aLista(bruto: FormDataEntryValue | null): string[] {
  return String(bruto ?? '')
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 40)
}

export const NIVELES_AUTONOMIA: { valor: number; nombre: string; explica: string }[] = [
  { valor: 0, nombre: 'Solo propone', explica: 'Te lo deja preparado y no hace nada más.' },
  { valor: 1, nombre: 'Pide permiso', explica: 'Lo prepara entero y espera tu visto bueno.' },
  { valor: 2, nombre: 'Actúa y avisa', explica: 'Lo hace solo y te lo cuenta después.' },
  { valor: 3, nombre: 'Actúa solo', explica: 'Lo hace sin avisar. Queda en el registro.' },
]

/** Los presets del selector de Ajustes. Un número libre (1-180) también vale. */
export const HORIZONTES_PILOTO: {
  valor: (typeof HORIZONTES_PILOTO_VALIDOS)[number]
  nombre: string
}[] = [
  { valor: 1, nombre: 'Un día' },
  { valor: 3, nombre: 'Tres días' },
  { valor: 5, nombre: 'Cinco días' },
  { valor: 7, nombre: 'Una semana' },
  { valor: 10, nombre: 'Diez días' },
  { valor: 30, nombre: 'Un mes' },
  { valor: 60, nombre: 'Dos meses' },
]

export const ACCIONES_AUTONOMIA: { clave: string; nombre: string; explica: string }[] = [
  { clave: 'READ', nombre: 'Investigar', explica: 'Buscar fuentes, leer y guardar hallazgos.' },
  {
    clave: 'WRITE',
    nombre: 'Crear y editar',
    explica: 'Ideas, guiones, textos y montaje de vídeo.',
  },
  {
    clave: 'PUBLISH',
    nombre: 'Publicar',
    explica: 'Mandar contenido a una red social. Irreversible.',
  },
]
