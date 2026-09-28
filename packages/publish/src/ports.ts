/**
 * Publicar es la única acción de todo el sistema que NO se puede deshacer.
 *
 * Un render malo se borra, un hallazgo equivocado se corrige, un guion se
 * reescribe. Un vídeo publicado en la cuenta equivocada ya lo ha visto alguien.
 * Todo lo que hay en este fichero está escrito desde esa asimetría.
 *
 * De ahí salen las tres reglas que el resto del código solo obedece:
 *
 * 1. **Nunca se publica sin permiso** (ADR-0013). La capacidad PUBLISH no sube
 *    de nivel de autonomía por buen comportamiento.
 * 2. **Nunca se reintenta a ciegas.** Si no se puede averiguar si el intento
 *    anterior llegó, se para y se pregunta. Publicar dos veces es peor que no
 *    publicar.
 * 3. **La cuenta pertenece al proyecto, no al sistema.** Se comprueba antes de
 *    cada envío, no al conectarla.
 */

export interface Availability {
  ok: boolean
  reason?: string
}

export interface Cuenta {
  /** Identificador de la cuenta EN la plataforma, no en ContentOS. */
  externalAccountId: string
  handle?: string
  displayName?: string
}

export interface PublishRequest {
  /** Marca única de este intento. Es lo que permite reconciliar sin duplicar. */
  idempotencyKey: string
  title: string
  description?: string | null
  hashtags?: readonly string[]
  /** Ruta local del archivo a subir, si la plataforma lo requiere. */
  mediaPath?: string | null
  /**
   * Imágenes que la plataforma DESCARGA por su cuenta, en orden: una para un
   * post, varias para un carrusel. Son URLs firmadas y con caducidad
   * (`core/medios.ts`): Instagram no acepta subidas, pide dónde ir a buscarlas.
   */
  imagenes?: readonly string[]
  /**
   * La URL pública y firmada del vídeo de `mediaPath`, para la plataforma que
   * tampoco acepta que se le suba un vídeo y solo sabe ir a buscarlo (Reels de
   * Instagram, vídeo de Facebook). YouTube no la usa: a esa sube los bytes
   * directamente con `ArchivoLocal`. `null` cuando no se pudo firmar —falta
   * `CONTENTOS_URL` o la clave maestra— para que el publicador lo diga en vez
   * de intentar descargar de una URL que no existe.
   */
  videoUrl?: string | null
  /** Publicación programada. `null` = ahora. */
  scheduledFor?: Date | null
  /**
   * Estado inicial en la plataforma. Varias exigen empezar en privado hasta
   * pasar su revisión, y forzar `public` ahí es la vía rápida a una cuenta
   * suspendida.
   */
  visibility?: 'public' | 'unlisted' | 'private'
  signal?: AbortSignal
}

export interface PublishResult {
  externalId: string
  url?: string | null
  /** Estado real en la plataforma, que puede no ser el pedido. */
  visibility?: string
}

/**
 * Un destino de publicación.
 *
 * `findByIdempotency` es el método que decide si un reintento es seguro, y por
 * eso puede devolver `undefined`: significa "esta plataforma NO me deja saber
 * si mi intento anterior llegó". No es lo mismo que `null` —"no llegó"— y
 * confundirlos es exactamente cómo se publica dos veces.
 */
export interface Publisher {
  readonly platform: string
  isAvailable(): Promise<Availability>
  /** Quién es realmente la cuenta conectada, preguntado a la plataforma. */
  whoami(): Promise<Cuenta>
  publish(req: PublishRequest): Promise<PublishResult>
  /**
   * Busca un envío previo por su marca.
   *
   * - `PublishResult` → llegó; no hay que reenviar.
   * - `null`          → no llegó; reenviar es seguro.
   * - `undefined`     → NO SE PUEDE SABER. Ni reenviar ni descartar: preguntar.
   */
  findByIdempotency(key: string): Promise<PublishResult | null | undefined>
  /**
   * Cómo le está yendo a algo ya publicado.
   *
   * Misma disciplina de tres estados que `findByIdempotency`:
   * - `Metricas` → esto es lo que hay.
   * - `null`     → la plataforma responde pero no tiene datos todavía.
   * - `undefined`→ esta plataforma NO sabe decirlo.
   *
   * La diferencia importa para el aprendizaje: "cero visitas" es un dato del
   * que se aprende, "no lo sé" es una fila que no debe entrar en ninguna media.
   */
  metrics?(externalId: string): Promise<Metricas | null | undefined>
}

/**
 * Lo que una plataforma sabe decir de una publicación ya subida.
 *
 * Todo opcional porque cada plataforma da lo suyo: YouTube no tiene "saves",
 * Instagram no da retención por segundo, y X no da casi nada. Inventar un cero
 * donde la plataforma no informa haría que el análisis aprendiera que esa
 * métrica es siempre mala.
 */
export interface Metricas {
  views?: number
  reach?: number
  likes?: number
  comments?: number
  shares?: number
  saves?: number
  /** Segundos vistos de media. */
  avgWatchS?: number
  /** Porción del vídeo vista de media, 0..1. */
  retention?: number
  ctr?: number
  followersDelta?: number
  /** La respuesta cruda, para no tener que migrar antes de saber qué importa. */
  raw?: Record<string, unknown>
}

export type VeredictoReintento =
  | { accion: 'ya_publicado'; resultado: PublishResult }
  | { accion: 'reenviar' }
  | { accion: 'preguntar'; motivo: string }

/**
 * Qué hacer con un envío que se quedó a medias.
 *
 * Se separa de quien la ejecuta porque es la decisión más delicada del sistema
 * y merece poder probarse sola, sin base de datos y sin red.
 */
export async function decidirReintento(
  publisher: Publisher,
  idempotencyKey: string,
): Promise<VeredictoReintento> {
  let encontrado: PublishResult | null | undefined
  try {
    encontrado = await publisher.findByIdempotency(idempotencyKey)
  } catch (err) {
    // Un fallo al CONSULTAR no autoriza a reenviar: si la consulta falla, no
    // se sabe nada, y no saber nada obliga a preguntar.
    return {
      accion: 'preguntar',
      motivo: `no se pudo comprobar si el envío anterior llegó: ${
        err instanceof Error ? err.message : String(err)
      }`,
    }
  }

  if (encontrado === undefined) {
    return {
      accion: 'preguntar',
      motivo: `${publisher.platform} no permite comprobar si el envío anterior llegó`,
    }
  }
  if (encontrado === null) return { accion: 'reenviar' }
  return { accion: 'ya_publicado', resultado: encontrado }
}

/**
 * Comprueba que la cuenta conectada sigue siendo la que el proyecto registró.
 *
 * Se pregunta a la plataforma en cada envío y no se confía en lo guardado: un
 * token puede haberse reasignado a otra cuenta sin que nadie lo note, y el
 * síntoma sería publicar el contenido de una marca en el canal de otra — el
 * fallo exacto que todo el aislamiento del sistema existe para impedir.
 */
export async function verificarCuenta(
  publisher: Publisher,
  esperado: string,
): Promise<{ ok: true; cuenta: Cuenta } | { ok: false; motivo: string }> {
  let cuenta: Cuenta
  try {
    cuenta = await publisher.whoami()
  } catch (err) {
    return {
      ok: false,
      motivo: `no se pudo verificar la cuenta: ${err instanceof Error ? err.message : String(err)}`,
    }
  }
  if (cuenta.externalAccountId !== esperado) {
    return {
      ok: false,
      motivo:
        `la credencial apunta a la cuenta ${cuenta.externalAccountId}` +
        `${cuenta.handle ? ` (${cuenta.handle})` : ''} y este canal es ${esperado}`,
    }
  }
  return { ok: true, cuenta }
}

/** Texto final que se envía, con las etiquetas pegadas donde toca. */
export function componerDescripcion(
  description: string | null | undefined,
  hashtags: readonly string[] = [],
): string {
  const cuerpo = (description ?? '').trim()
  if (hashtags.length === 0) return cuerpo
  const etiquetas = hashtags.map((h) => (h.startsWith('#') ? h : `#${h}`)).join(' ')
  return cuerpo ? `${cuerpo}\n\n${etiquetas}` : etiquetas
}
