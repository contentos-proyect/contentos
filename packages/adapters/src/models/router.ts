import {
  ContentOsError,
  TASK_TIER,
  type CompletionRequest,
  type CompletionResult,
  type Logger,
  type ModelProvider,
  type ModelTier,
} from '@contentos/core'
import { MemoryUsageStore, type ProviderUsageStore } from './usage'

/**
 * Router de modelos con prioridad de coste cero (ADR-0014).
 *
 * Reglas, por orden de importancia:
 *
 *   1. Un proveedor de PAGO no se usa jamás salvo que `allowPaid` sea true.
 *      Tener la clave configurada NO basta: el pestillo es aparte, para que
 *      gastar dinero sea siempre un acto deliberado y no un descuido.
 *   2. Se prueba lo gratuito en orden y se cae al siguiente ante un 429.
 *      Encadenar niveles gratuitos da continuidad y, de regalo, tolerancia
 *      a fallos.
 *   3. Sin ningún proveedor configurado, el sistema no revienta: lo dice
 *      claramente y el resto sigue funcionando.
 */
export interface RouterOptions {
  providers: ModelProvider[]
  usage?: ProviderUsageStore
  /** El pestillo del dinero. Solo `true` explícito lo abre. */
  allowPaid?: boolean
  logger?: Logger
  /** Reintentos totales a lo largo de toda la cadena. */
  maxAttempts?: number
}

/**
 * Cuánto pide esperar el router a la cola cuando ha fallado la cadena entera.
 *
 * El 27/09/2026, en el mismo minuto, Groq devolvió un JSON inválido, Gemini un
 * 503 y OpenRouter se quedó sin cuota. La cola reintentó a los ~2 s —el backoff
 * del primer intento— contra el mismo apagón, y la pieza murió sin su texto con
 * el vídeo ya encargado. Cuando no queda proveedor al que saltar, lo único útil
 * es dejar pasar el chaparrón; la cola respeta `retryAfterMs` (`engine/queue`).
 */
export const ESPERA_SI_CAE_LA_CADENA_MS = 5 * 60_000

/** Orden de respaldo: si nadie cubre el nivel pedido, se prueba hacia abajo. */
const DEGRADACION: Record<ModelTier, ModelTier[]> = {
  deep: ['deep', 'balanced', 'fast'],
  balanced: ['balanced', 'fast', 'deep'],
  fast: ['fast', 'balanced', 'deep'],
}

export class ModelRouter {
  private readonly providers: ModelProvider[]
  private readonly usage: ProviderUsageStore
  private readonly allowPaid: boolean
  private readonly logger: Logger | undefined
  private readonly maxAttempts: number

  constructor(opts: RouterOptions) {
    this.providers = opts.providers
    this.usage = opts.usage ?? new MemoryUsageStore()
    this.allowPaid = opts.allowPaid === true
    this.logger = opts.logger
    this.maxAttempts = opts.maxAttempts ?? 4
  }

  /** Proveedores utilizables ahora mismo, en el orden en que se probarán. */
  async candidatos(tier: ModelTier): Promise<ModelProvider[]> {
    const utilizables: { provider: ModelProvider; degradado: boolean }[] = []
    for (const p of this.providers) {
      if (!p.isConfigured()) continue
      if (!p.free && !this.allowPaid) continue
      const usado = await this.usage.usedToday(p.name)
      const limite = p.remainingToday?.() ?? null
      if (limite !== null && usado.requests >= limite) continue
      // Un proveedor que hoy falla casi siempre (>=5 errores y >=70% de sus
      // peticiones) se relega al final: no se descarta del todo porque puede
      // recuperarse, pero probarlo primero solo malgasta los reintentos de
      // cadena en un fallo que ya sabemos casi seguro.
      const degradado = usado.errors >= 5 && usado.errors / usado.requests >= 0.7
      utilizables.push({ provider: p, degradado })
    }

    // Gratis primero siempre; dentro de cada grupo, los que cubren el nivel
    // pedido antes que los que solo llegan por degradación, y entre esos, los
    // que no están fallando hoy antes que los que sí.
    const orden = DEGRADACION[tier]
    return utilizables
      .sort((a, b) => {
        if (a.provider.free !== b.provider.free) return a.provider.free ? -1 : 1
        if (a.degradado !== b.degradado) return a.degradado ? 1 : -1
        const ra = Math.min(
          ...a.provider.tiers.map((t) => orden.indexOf(t)).filter((i) => i >= 0),
          99,
        )
        const rb = Math.min(
          ...b.provider.tiers.map((t) => orden.indexOf(t)).filter((i) => i >= 0),
          99,
        )
        return ra - rb
      })
      .map((u) => u.provider)
  }

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    return (await this.completarValidado(req, (result) => result)).value
  }

  private async completarValidado<T>(
    req: CompletionRequest,
    validar: (result: CompletionResult) => T,
  ): Promise<{ value: T; result: CompletionResult }> {
    const tier = TASK_TIER[req.task]
    const cadena = await this.candidatos(tier)

    if (cadena.length === 0) {
      throw new ContentOsError(
        'No hay ningún proveedor de modelo disponible. Configura al menos una clave gratuita ' +
          '(GOOGLE_AI_API_KEY, GROQ_API_KEY u OPENROUTER_API_KEY) o levanta Ollama en local. ' +
          'Ver .env.example.',
        { class: 'needs_auth', detail: { tarea: req.task, nivel: tier } },
      )
    }

    let ultimo: ContentOsError | null = null
    let intentos = 0

    for (const provider of cadena) {
      if (req.signal?.aborted)
        throw new ContentOsError('Petición de modelo cancelada', { class: 'retryable' })
      if (intentos >= this.maxAttempts) break
      intentos++
      let resultado: CompletionResult | undefined
      try {
        const result = await provider.complete(req)
        resultado = result
        // La validación forma parte del intento: HTTP 200 no garantiza una salida útil.
        const value = validar(result)
        await this.usage.record(provider.name, {
          requests: 1,
          inputTokens: result.usage.inputTokens,
          outputTokens: result.usage.outputTokens,
        })
        return { value, result }
      } catch (err) {
        const error =
          err instanceof ContentOsError
            ? err
            : new ContentOsError(String(err), { class: 'retryable' })
        await this.usage.record(provider.name, {
          requests: 1,
          ...(resultado
            ? {
                inputTokens: resultado.usage.inputTokens,
                outputTokens: resultado.usage.outputTokens,
              }
            : {}),
          errors: 1,
          lastError: sanearMensajeDeError(provider.name, error),
        })
        ultimo = error
        this.logger?.log('warn', `Proveedor ${provider.name} falló, probando el siguiente`, {
          provider: provider.name,
          clase: error.class,
          mensaje: error.message,
        })
        // Un error terminal es culpa de la petición, no del proveedor: cambiar
        // de proveedor daría exactamente el mismo fallo.
        if (error.class === 'terminal') throw error
      }
    }

    if (ultimo) {
      throw new ContentOsError(ultimo.message, {
        class: ultimo.class,
        provider: ultimo.provider,
        status: ultimo.status,
        retryAfterMs: Math.max(ultimo.retryAfterMs ?? 0, ESPERA_SI_CAE_LA_CADENA_MS),
        detail: ultimo.detail,
        cause: ultimo,
      })
    }
    throw new ContentOsError('Todos los proveedores fallaron', {
      class: 'retryable',
      retryAfterMs: ESPERA_SI_CAE_LA_CADENA_MS,
      detail: { tarea: req.task },
    })
  }

  /**
   * Completa y devuelve JSON validado por el llamante.
   *
   * Los modelos pequeños envuelven el JSON en vallas de markdown o lo preceden
   * de un «Claro, aquí tienes». Extraer el primer objeto equilibrado es más
   * fiable que confiar en que obedezcan, y sale mucho más barato que reintentar.
   */
  async completeJson<T>(
    req: CompletionRequest,
    parse: (value: unknown) => T,
  ): Promise<{ value: T; result: CompletionResult }> {
    return this.completarValidado({ ...req, jsonSchema: req.jsonSchema ?? {} }, (result) => {
      try {
        const crudo = extraerJson(result.text)
        if (crudo === null) throw new Error('JSON ausente')
        return parse(crudo)
      } catch {
        // No persistir salida cruda: podría contener datos privados o instrucciones externas.
        throw new ContentOsError('El modelo no devolvió JSON válido para el esquema', {
          class: 'retryable',
          provider: result.provider,
        })
      }
    })
  }

  descripcion(): string {
    const libres = this.providers.filter((p) => p.isConfigured() && p.free).map((p) => p.name)
    const pago = this.providers.filter((p) => p.isConfigured() && !p.free).map((p) => p.name)
    if (libres.length === 0 && pago.length === 0) return 'sin proveedores configurados'
    const partes = [libres.length > 0 ? `gratis: ${libres.join(', ')}` : null]
    if (pago.length > 0) {
      partes.push(
        this.allowPaid
          ? `de pago activos: ${pago.join(', ')}`
          : `de pago BLOQUEADOS: ${pago.join(', ')}`,
      )
    }
    return partes.filter(Boolean).join(' · ')
  }
}

/**
 * Reduce un error de proveedor a un motivo legible y seguro de persistir.
 *
 * Sin esto, `provider_usage.last_error` se queda para siempre en NULL y nadie
 * se entera de que un proveedor lleva días fallando el 90% de sus llamadas
 * hasta que alguien va a mirar los logs uno a uno. El mensaje se acota a 300
 * caracteres y se le quita cualquier cosa con pinta de secreto (claves de
 * API, cabeceras de autenticación) antes de guardarlo, porque esta tabla es
 * de sistema y la puede leer cualquier panel de diagnóstico.
 */
export function sanearMensajeDeError(provider: string, error: ContentOsError): string {
  const cruda = `${provider}${error.status ? ` (${error.status})` : ''} [${error.class}]: ${error.message}`
  const sinSecretos = cruda
    .replace(/\b(api[_-]?key|authorization)\s*[:=]\s*\S+/gi, '$1=[oculto]')
    .replace(/\bBearer\s+\S+/gi, 'Bearer [oculto]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, 'sk-[oculto]')
    .replace(/\bAIza[A-Za-z0-9_-]{10,}/g, 'AIza[oculto]')
    .replace(/\bgsk_[A-Za-z0-9_-]{8,}/g, 'gsk_[oculto]')
    // Cualquier otro token largo (20+ caracteres alfanuméricos seguidos) que
    // no haya caído en los patrones anteriores: mejor de más que dejar pasar
    // una clave con un prefijo que no habíamos previsto.
    .replace(/\b[A-Za-z0-9_-]{20,}\b/g, '[token-oculto]')
  return sinSecretos.slice(0, 300)
}

/** Extrae el primer objeto o array JSON equilibrado del texto. */
export function extraerJson(texto: string): unknown | null {
  const limpio = texto.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')
  try {
    return JSON.parse(limpio.trim())
  } catch {
    // sigue con la búsqueda del bloque equilibrado
  }

  for (const [abre, cierra] of [
    ['{', '}'],
    ['[', ']'],
  ] as const) {
    const inicio = limpio.indexOf(abre)
    if (inicio === -1) continue
    let nivel = 0
    let enCadena = false
    let escapado = false
    for (let i = inicio; i < limpio.length; i++) {
      const c = limpio[i]
      if (escapado) {
        escapado = false
        continue
      }
      if (c === '\\') {
        escapado = true
        continue
      }
      if (c === '"') enCadena = !enCadena
      if (enCadena) continue
      if (c === abre) nivel++
      else if (c === cierra) {
        nivel--
        if (nivel === 0) {
          try {
            return JSON.parse(limpio.slice(inicio, i + 1))
          } catch {
            break
          }
        }
      }
    }
  }
  return null
}
