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
  //
  // El 26/09/2026 se cambió el modelo por defecto a 'openai/gpt-oss-120b' dando
  // por retirado a 'llama-3.3-70b-versatile' por un 404 del 16/09. Era falso:
  // producción no tiene GROQ_MODEL y ese mismo día hizo 51 peticiones con él y
  // dos errores. Y gpt-oss, que razona antes de contestar, devolvió JSON vacío
  // («json_validate_failed») y tumbó los textos del primer plan. Se vuelve al que
  // funciona; si algún día desaparece de verdad, `descubrirModelo` del adaptador
  // ya elige otro solo al ver el 404.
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

  // 3b · Mistral, plan gratuito «Experiment»: cupo amplio y pocas peticiones
  //      por segundo. Ya leía capturas (`apps/web/lib/vision.ts`), pero en
  //      texto no estaba. El 28–29/09/2026 era el único proveedor con clave que
  //      no fallaba: Gemini daba 503 a 10 de cada 14 peticiones, OpenRouter 429
  //      a todas, y dos ciclos del plan murieron en los textos para redes.
  if (env['MISTRAL_API_KEY']) {
    providers.push(
      new OpenAiCompatProvider({
        name: 'mistral',
        baseUrl: 'https://api.mistral.ai/v1',
        apiKey: env['MISTRAL_API_KEY'],
        model: env['MISTRAL_MODEL'] ?? 'mistral-small-latest',
        free: true,
        tiers: ['fast', 'balanced'],
        dailyLimit: Number(env['MISTRAL_DAILY_LIMIT'] ?? 1000),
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

  // 5 · Pasarela OpenAI-compatible puesta a mano. Cualquier intermediario que
  //     hable el formato de OpenAI entra por aquí sin tocar código. No hay
  //     adaptador para ninguna en concreto a propósito: su catálogo cambia sin
  //     avisar y sin documentación oficial estable no hay nada que verificar.
  //     Por eso el modelo es obligatorio: no se inventa un identificador que no
  //     se ha podido comprobar.
  const pasarela = env['AI_GATEWAY_BASE_URL']
  if (pasarela && env['AI_GATEWAY_API_KEY'] && env['AI_GATEWAY_MODEL']) {
    providers.push(
      new OpenAiCompatProvider({
        name: env['AI_GATEWAY_NAME'] ?? 'pasarela',
        baseUrl: pasarela.replace(/\/$/, ''),
        apiKey: env['AI_GATEWAY_API_KEY'],
        model: env['AI_GATEWAY_MODEL'],
        // Se presume gratuita porque la configura quien la usa; si la suya
        // cobra, AI_GATEWAY_PAID=true la mete bajo el pestillo como a las demás.
        free: env['AI_GATEWAY_PAID'] !== 'true',
        tiers: ['fast', 'balanced'],
        dailyLimit: Number(env['AI_GATEWAY_DAILY_LIMIT'] ?? 100),
      }),
    )
  }

  // 6 · De PAGO. Se registran para que el sistema sepa que existen, pero el
  //     router los ignora salvo ALLOW_PAID_MODELS=true.
  if (env['DEEPSEEK_API_KEY']) {
    providers.push(
      new OpenAiCompatProvider({
        name: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        apiKey: env['DEEPSEEK_API_KEY'],
        model: env['DEEPSEEK_MODEL'] ?? 'deepseek-flash',
        free: false,
        tiers: ['fast', 'balanced', 'deep'],
        dailyLimit: null,
        // Tarifa de horas valle publicada el 12/09/2026. Fuera de ellas cobra
        // más, así que el libro de costes calcula un suelo, no el gasto exacto.
        costPerMTokenInCents: 15,
        costPerMTokenOutCents: 60,
      }),
    )
  }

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
