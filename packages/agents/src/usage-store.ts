import type { ProviderUsage, ProviderUsageStore } from '@contentos/adapters'
import { diaDeCuota } from '@contentos/core'
import type { Db } from '@contentos/db'

/**
 * Recuento de cuotas gratuitas respaldado por la base de datos.
 *
 * Es de SISTEMA y cruza proyectos a propósito: la cuota gratuita es de la
 * CLAVE, no de la marca. Contarla por proyecto haría que el router creyera
 * tener cuota disponible cuando en realidad ya se agotó, y cada petición se
 * llevaría un 429 el resto del día.
 */
export class DbUsageStore implements ProviderUsageStore {
  constructor(private readonly db: Db) {}

  /** Una sola definición de «hoy» para toda la tabla: ver `diaDeCuota`. */
  private hoy(): string {
    return diaDeCuota()
  }

  async usedToday(provider: string): Promise<ProviderUsage> {
    const row = await this.db.withSystem((sql) =>
      sql.maybeOne<{
        requests: number
        input_tokens: string
        output_tokens: string
        errors: number
      }>(
        `select requests, input_tokens, output_tokens, errors
           from provider_usage where provider = $1 and day = $2`,
        [provider, this.hoy()],
      ),
    )
    return {
      requests: row?.requests ?? 0,
      inputTokens: Number(row?.input_tokens ?? 0),
      outputTokens: Number(row?.output_tokens ?? 0),
      errors: row?.errors ?? 0,
    }
  }

  async record(provider: string, usage: Partial<ProviderUsage>): Promise<void> {
    await this.db.withSystem((sql) =>
      sql.query(
        `insert into provider_usage (provider, day, requests, input_tokens, output_tokens, errors)
         values ($1, $2, $3, $4, $5, $6)
         on conflict (provider, day) do update
            set requests      = provider_usage.requests + excluded.requests,
                input_tokens  = provider_usage.input_tokens + excluded.input_tokens,
                output_tokens = provider_usage.output_tokens + excluded.output_tokens,
                errors        = provider_usage.errors + excluded.errors`,
        [
          provider,
          this.hoy(),
          usage.requests ?? 0,
          usage.inputTokens ?? 0,
          usage.outputTokens ?? 0,
          usage.errors ?? 0,
        ],
      ),
    )
  }

  /** Para el panel: qué se ha consumido hoy, por proveedor. */
  async todaySnapshot(): Promise<
    {
      provider: string
      requests: number
      inputTokens: number
      outputTokens: number
      errors: number
    }[]
  > {
    const rows = await this.db.withSystem((sql) =>
      sql.query<{
        provider: string
        requests: number
        input_tokens: string
        output_tokens: string
        errors: number
      }>(
        `select provider, requests, input_tokens, output_tokens, errors
           from provider_usage where day = $1 order by requests desc`,
        [this.hoy()],
      ),
    )
    return rows.map((r) => ({
      provider: r.provider,
      requests: r.requests,
      inputTokens: Number(r.input_tokens),
      outputTokens: Number(r.output_tokens),
      errors: r.errors,
    }))
  }
}
