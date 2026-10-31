import 'server-only'
import {
  creditosDeElevenLabs,
  vocesDeElevenLabs,
  type CreditosElevenLabs,
  type VozElevenLabs,
} from '@contentos/media'

export type EstadoElevenLabs =
  | { estado: 'sin-clave' }
  | { estado: 'error'; motivo: string }
  | {
      estado: 'ok'
      /** Con la clave y el pestillo abierto: los vídeos gastan créditos. */
      activa: boolean
      voces: VozElevenLabs[]
      /** `null` si la clave no tiene permiso para leer la cuenta. */
      creditos: CreditosElevenLabs | null
    }

/**
 * Cómo está ElevenLabs, sin gastar créditos: solo consulta voces y saldo.
 *
 * Nunca lanza. Una pantalla no puede caerse porque ElevenLabs no conteste, y un
 * error suyo no se enseña tal cual: basta con decir qué hay que mirar.
 */
export async function estadoElevenLabs(): Promise<EstadoElevenLabs> {
  const clave = process.env['ELEVENLABS_API_KEY']?.trim()
  if (!clave) return { estado: 'sin-clave' }

  const [voces, creditos] = await Promise.allSettled([
    vocesDeElevenLabs(clave),
    creditosDeElevenLabs(clave),
  ])
  if (voces.status === 'rejected') {
    return {
      estado: 'error',
      motivo:
        'ElevenLabs rechazó la clave o no responde. Comprueba que está bien copiada y que tiene permiso para leer voces.',
    }
  }
  return {
    estado: 'ok',
    activa: process.env['ALLOW_PAID_VOICE'] === 'true',
    voces: voces.value,
    creditos: creditos.status === 'fulfilled' ? creditos.value : null,
  }
}
