import 'server-only'
import type { ProjectId } from '@contentos/core'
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
}

export const CONFIG_POR_DEFECTO: ProjectConfig = {
  identity: {
    name: '',
    type: '',
    description: '',
    goals: '',
    audience: '',
    market: '',
    lang: 'es',
  },
  brand: { logoUrl: '', colors: [], visualStyle: '', tone: '' },
  content: { topics: [], bannedTopics: [], references: [] },
  voice: { forbidden: [], maxHookChars: 90, lang: 'español' },
  research: { enabled: false, baseIntervalSeconds: 900 },
  // Leer va solo; escribir va solo; publicar pide permiso. Es el reparto que
  // deja al sistema trabajar de noche sin poder meter la pata en público.
  autonomy: { READ: 3, WRITE: 3, PUBLISH: 1 },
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

  const autonomy: Record<string, number> = { ...CONFIG_POR_DEFECTO.autonomy }
  for (const [k, v] of Object.entries(au)) {
    if (typeof v === 'number' && v >= 0 && v <= 3) autonomy[k] = v
  }

  return {
    identity: {
      name: txt(id, 'name'),
      type: txt(id, 'type'),
      description: txt(id, 'description'),
      goals: txt(id, 'goals'),
      audience: txt(id, 'audience'),
      market: txt(id, 'market'),
      lang: txt(id, 'lang', 'es'),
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
