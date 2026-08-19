import type { JsonObject, JsonValue } from './json.js'
import type { ProjectId } from './ids.js'

/** Inyectable: sin esto no se pueden probar backoffs ni caducidades. */
export interface Clock {
  now(): Date
  sleep(ms: number, signal?: AbortSignal): Promise<void>
}

export const systemClock: Clock = {
  now: () => new Date(),
  sleep: (ms, signal) =>
    new Promise((resolve, reject) => {
      const t = setTimeout(resolve, ms)
      signal?.addEventListener('abort', () => {
        clearTimeout(t)
        reject(new Error('abortado'))
      })
    }),
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface Logger {
  log(level: LogLevel, message: string, fields?: JsonObject): void
  child(fields: JsonObject): Logger
}

// ---------------------------------------------------------------------------
// Modelos de lenguaje
// ---------------------------------------------------------------------------

export const MODEL_TASKS = [
  'extract',
  'classify',
  'dedupe',
  'summarize',
  'analyze',
  'write',
  'strategy',
  'learn',
] as const
export type ModelTask = (typeof MODEL_TASKS)[number]

export const MODEL_TIERS = ['fast', 'balanced', 'deep'] as const
export type ModelTier = (typeof MODEL_TIERS)[number]

/** Qué nivel pide cada tarea. Clasificar con el modelo caro es tirar dinero. */
export const TASK_TIER: Record<ModelTask, ModelTier> = {
  extract: 'fast',
  classify: 'fast',
  dedupe: 'fast',
  summarize: 'balanced',
  analyze: 'balanced',
  write: 'balanced',
  strategy: 'deep',
  learn: 'deep',
}

export interface ModelMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface CompletionRequest {
  task: ModelTask
  messages: readonly ModelMessage[]
  maxOutputTokens?: number
  temperature?: number
  /** Si se indica, el proveedor debe devolver JSON que valide contra él. */
  jsonSchema?: JsonObject
  signal?: AbortSignal
}

export interface CompletionResult {
  text: string
  usage: { inputTokens: number; outputTokens: number }
  provider: string
  model: string
  /** 0 en los proveedores de nivel gratuito. */
  costCents: number
  free: boolean
}

/**
 * Un proveedor de modelo. `free` no es decorativo: el router lo usa para no
 * tocar nada de pago salvo autorización explícita (ADR-0014).
 */
export interface ModelProvider {
  readonly name: string
  readonly free: boolean
  readonly tiers: readonly ModelTier[]
  /** ¿Tiene credenciales y está listo? Sin esto el router lo salta. */
  isConfigured(): boolean
  /** Peticiones que aún caben hoy en la cuota gratuita, o null si no hay límite conocido. */
  remainingToday?(): number | null
  complete(req: CompletionRequest): Promise<CompletionResult>
}

// ---------------------------------------------------------------------------
// Almacenamiento de objetos
// ---------------------------------------------------------------------------

export interface StoredObject {
  key: string
  bytes: number
  contentType: string
}

export interface Storage {
  readonly name: string
  put(key: string, body: Uint8Array | ReadableStream, contentType: string): Promise<StoredObject>
  get(key: string): Promise<Uint8Array>
  delete(key: string): Promise<void>
  /** URL firmada y temporal. Varias plataformas descargan el medio en vez de aceptarlo subido. */
  signedUrl(key: string, ttlSeconds: number): Promise<string>
  exists(key: string): Promise<boolean>
}

// ---------------------------------------------------------------------------
// Red
// ---------------------------------------------------------------------------

export interface FetchResult {
  status: number
  headers: Readonly<Record<string, string>>
  body: string
  /** Del ETag / Last-Modified, para el planificador adaptativo. */
  etag: string | null
  lastModified: string | null
  /** true si el servidor respondió 304: no hubo descarga y no hubo coste. */
  notModified: boolean
}

export interface FetchOptions {
  etag?: string | null
  lastModified?: string | null
  timeoutMs?: number
  signal?: AbortSignal
}

/**
 * Toda salida a internet pasa por aquí. Es donde vive la lista blanca de
 * dominios: un "envía esto a evil.example" no llega a salir (ADR-0009 §4).
 */
export interface HttpFetcher {
  fetch(url: string, opts?: FetchOptions): Promise<FetchResult>
}

// ---------------------------------------------------------------------------
// Secretos
// ---------------------------------------------------------------------------

export interface SecretResolver {
  /** Devuelve el valor en claro. Nunca debe entrar en el contexto de un modelo. */
  resolve(projectId: ProjectId, provider: string, label: string): Promise<string>
  store(projectId: ProjectId, provider: string, label: string, value: string): Promise<void>
}

// ---------------------------------------------------------------------------
// Eventos
// ---------------------------------------------------------------------------

export interface DomainEvent {
  kind: string
  severity: LogLevel
  summary: string
  data?: JsonValue
  subjectType?: string
  subjectId?: string
}
