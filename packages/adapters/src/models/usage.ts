/**
 * Recuento de uso por proveedor y día.
 *
 * Es lo que impide quemar la cuota gratuita del primer proveedor y llevarse un
 * 429 en cada petición del resto del día. La cuota es de la CLAVE, no del
 * proyecto, así que este recuento es de sistema y cruza proyectos a propósito.
 */
export interface ProviderUsage {
  requests: number
  inputTokens: number
  outputTokens: number
  errors: number
}

export interface ProviderUsageStore {
  usedToday(provider: string): Promise<ProviderUsage>
  record(provider: string, usage: Partial<ProviderUsage>): Promise<void>
}

/** Implementación en memoria: pruebas y arranque sin base de datos. */
export class MemoryUsageStore implements ProviderUsageStore {
  private readonly data = new Map<string, ProviderUsage>()

  private key(provider: string): string {
    return `${provider}:${new Date().toISOString().slice(0, 10)}`
  }

  async usedToday(provider: string): Promise<ProviderUsage> {
    return (
      this.data.get(this.key(provider)) ?? {
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
        errors: 0,
      }
    )
  }

  async record(provider: string, usage: Partial<ProviderUsage>): Promise<void> {
    const current = await this.usedToday(provider)
    this.data.set(this.key(provider), {
      requests: current.requests + (usage.requests ?? 0),
      inputTokens: current.inputTokens + (usage.inputTokens ?? 0),
      outputTokens: current.outputTokens + (usage.outputTokens ?? 0),
      errors: current.errors + (usage.errors ?? 0),
    })
  }
}
