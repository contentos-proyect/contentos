import type { Logger, ModelProvider } from '@contentos/core'
import { GoogleAiStudioProvider } from './google'
import { OpenAiCompatProvider } from './openai-compat'
import { ModelRouter } from './router'
import type { ProviderUsageStore } from './usage'

/**
 * Construye la cadena de proveedores desde el entorno.
 *
 * El orden de esta lista ES la política de coste: primero lo que no cuesta
 * nada nunca (Ollama en local), luego los niveles gratuitos con cuota, y al
 * final los de pago — que quedan bloqueados salvo pestillo explícito.
 *
 * ⚠️ Los límites diarios son estimaciones conservadoras, no datos verificados.
 * Los proveedores cambian sus cuotas gratuitas sin avisar. Si el router empieza
 * a saltar un proveedor antes de tiempo, revisa su documentación y ajusta.
 */
export interface EnvLike {
  [key: string]: string | undefined
}

export function buildProviders(env: EnvLike = process.env): ModelProvider[] {
  const providers: ModelProvider[] = []

  // 1 · Ollama en local. Gratis del todo y sin cuota; solo exige el PC encendido.
  const ollamaUrl = env['OLLAMA_BASE_URL']
  if (ollamaUrl) {
    providers.push(
      new OpenAiCompatProvider({
        name: 'ollama',
        baseUrl: `${ollamaUrl.replace(/\/$/, '')}/v1`,
        model: env['OLLAMA_MODEL'] ?? 'llama3.2',
        free: true,
        tiers: ['fast', 'balanced'],
        dailyLimit: null,
        requiresKey: false,
        timeoutMs: 120_000,
      }),
    )
  }

  // 2 · Google AI Studio. La cuota gratuita más generosa y sin tarjeta.
  if (env['GOOGLE_AI_API_KEY']) {
    providers.push(
      new GoogleAiStudioProvider({
        apiKey: env['GOOGLE_AI_API_KEY'],
        model: env['GOOGLE_AI_MODEL'] ?? 'gemini-flash-latest',
        tiers: ['fast', 'balanced', 'deep'],
        dailyLimit: Number(env['GOOGLE_AI_DAILY_LIMIT'] ?? 1000),
      }),
    )
  }

  // 3 · Groq. Muy rápido, nivel gratuito, sin tarjeta.
  if (env['GROQ_API_KEY']) {
    providers.push(
      new OpenAiCompatProvider({
        name: 'groq',
        baseUrl: 'https://api.groq.com/openai/v1',
        apiKey: env['GROQ_API_KEY'],
        model: env['GROQ_MODEL'] ?? 'llama-3.3-70b-versatile',
        free: true,
        tiers: ['fast', 'balanced'],
        dailyLimit: Number(env['GROQ_DAILY_LIMIT'] ?? 1000),
      }),
    )
  }

  // 4 · OpenRouter, solo modelos con sufijo :free.
  if (env['OPENROUTER_API_KEY']) {
    const model = env['OPENROUTER_MODEL'] ?? 'meta-llama/llama-3.3-70b-instruct:free'
    providers.push(
      new OpenAiCompatProvider({
        name: 'openrouter-free',
        baseUrl: 'https://openrouter.ai/api/v1',
        apiKey: env['OPENROUTER_API_KEY'],
        model,
        // Si alguien pone un modelo sin :free, deja de considerarse gratuito y
        // pasa a estar sujeto al pestillo. Es justo lo que debe ocurrir.
        free: model.endsWith(':free'),
        tiers: ['fast', 'balanced'],
        dailyLimit: Number(env['OPENROUTER_DAILY_LIMIT'] ?? 50),
      }),
    )
  }

  // 5 · De PAGO. Se registran para que el sistema sepa que existen, pero el
  //     router los ignora salvo ALLOW_PAID_MODELS=true.
  if (env['OPENAI_API_KEY']) {
    providers.push(
      new OpenAiCompatProvider({
        name: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: env['OPENAI_API_KEY'],
        model: env['OPENAI_MODEL'] ?? 'gpt-4o-mini',
        free: false,
        tiers: ['fast', 'balanced', 'deep'],
        dailyLimit: null,
        costPerMTokenInCents: 15,
        costPerMTokenOutCents: 60,
      }),
    )
  }

  if (env['ANTHROPIC_API_KEY']) {
    providers.push(
      new OpenAiCompatProvider({
        name: 'anthropic',
        baseUrl: 'https://api.anthropic.com/v1',
        apiKey: env['ANTHROPIC_API_KEY'],
        model: env['ANTHROPIC_MODEL'] ?? 'claude-sonnet-5',
        free: false,
        tiers: ['balanced', 'deep'],
        dailyLimit: null,
        costPerMTokenInCents: 300,
        costPerMTokenOutCents: 1500,
      }),
    )
  }

  return providers
}

export interface RouterFromEnvOptions {
  env?: EnvLike
  usage?: ProviderUsageStore
  logger?: Logger
}

export function createRouter(opts: RouterFromEnvOptions = {}): ModelRouter {
  const env = opts.env ?? process.env
  return new ModelRouter({
    providers: buildProviders(env),
    ...(opts.usage ? { usage: opts.usage } : {}),
    ...(opts.logger ? { logger: opts.logger } : {}),
    // Comparación estricta contra la cadena exacta: cualquier otra cosa
    // ('1', 'yes', 'TRUE') deja el pestillo cerrado. Ante la duda, no se gasta.
    allowPaid: env['ALLOW_PAID_MODELS'] === 'true',
  })
}
