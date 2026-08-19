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
    const utilizables: ModelProvider[] = []
    for (const p of this.providers) {
      if (!p.isConfigured()) continue
      if (!p.free && !this.allowPaid) continue
      const limite = p.remainingToday?.() ?? null
      if (limite !== null) {
        const usado = await this.usage.usedToday(p.name)
        if (usado.requests >= limite) continue
      }
      utilizables.push(p)
    }

    // Gratis primero siempre; dentro de cada grupo, los que cubren el nivel
    // pedido antes que los que solo llegan por degradación.
    const orden = DEGRADACION[tier]
    return utilizables.sort((a, b) => {
      if (a.free !== b.free) return a.free ? -1 : 1
      const ra = Math.min(...a.tiers.map((t) => orden.indexOf(t)).filter((i) => i >= 0), 99)
      const rb = Math.min(...b.tiers.map((t) => orden.indexOf(t)).filter((i) => i >= 0), 99)
      return ra - rb
    })
  }

  async complete(req: CompletionRequest): Promise<CompletionResult> {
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
      if (intentos >= this.maxAttempts) break
      intentos++
      try {
        const result = await provider.complete(req)
        await this.usage.record(provider.name, {
          requests: 1,
          inputTokens: result.usage.inputTokens,
          outputTokens: result.usage.outputTokens,
        })
        return result
      } catch (err) {
        const error =
          err instanceof ContentOsError
            ? err
            : new ContentOsError(String(err), { class: 'retryable' })
        await this.usage.record(provider.name, { requests: 1, errors: 1 })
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

    throw (
      ultimo ??
      new ContentOsError('Todos los proveedores fallaron', {
        class: 'retryable',
        detail: { tarea: req.task },
      })
    )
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
    const result = await this.complete({ ...req, jsonSchema: req.jsonSchema ?? {} })
    const crudo = extraerJson(result.text)
    if (crudo === null) {
      throw new ContentOsError('El modelo no devolvió JSON reconocible', {
        class: 'retryable',
        provider: result.provider,
        detail: { muestra: result.text.slice(0, 200) },
      })
    }
    return { value: parse(crudo), result }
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
