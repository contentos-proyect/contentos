import type { Availability, Cuenta, PublishRequest, PublishResult, Publisher } from './ports'

/**
 * Publica en ninguna parte, y lo hace bien.
 *
 * No es un doble de pruebas: es el destino por defecto del sistema. Sin
 * ninguna cuenta conectada, todo el camino —aprobar, verificar la cuenta,
 * enviar, reconciliar— se puede recorrer entero y dejar registro. Eso permite
 * dos cosas que importan:
 *
 * - Probar el circuito completo el día que se conecte una cuenta de verdad, en
 *   vez de estrenar el código más irreversible del sistema contra el público.
 * - Que el fallo por defecto sea "no se publicó" y no "se publicó donde no
 *   tocaba". Si falta configuración, lo peor que pasa es que no salga nada.
 *
 * Implementa `findByIdempotency` de verdad porque puede: lleva su propio
 * registro. Las plataformas reales rara vez pueden, y ahí está el problema.
 */
export class DryRunPublisher implements Publisher {
  readonly platform: string
  private readonly enviados = new Map<string, PublishResult>()
  private contador = 0

  constructor(
    platform = 'dry-run',
    private readonly cuenta: Cuenta = {
      externalAccountId: 'dry-run-account',
      handle: '@ensayo',
      displayName: 'Cuenta de ensayo',
    },
  ) {
    this.platform = platform
  }

  async isAvailable(): Promise<Availability> {
    return { ok: true }
  }

  async whoami(): Promise<Cuenta> {
    return this.cuenta
  }

  async publish(req: PublishRequest): Promise<PublishResult> {
    // Si ya se envió con esta marca, se devuelve lo mismo. Un ensayo que
    // duplica no serviría para ensayar precisamente lo que más importa.
    const previo = this.enviados.get(req.idempotencyKey)
    if (previo) return previo

    this.contador++
    const resultado: PublishResult = {
      externalId: `dryrun-${this.contador}-${req.idempotencyKey.slice(0, 8)}`,
      url: null,
      visibility: req.visibility ?? 'private',
    }
    this.enviados.set(req.idempotencyKey, resultado)
    return resultado
  }

  async findByIdempotency(key: string): Promise<PublishResult | null> {
    return this.enviados.get(key) ?? null
  }

  /**
   * El ensayo no inventa métricas.
   *
   * Sería trivial devolver números bonitos y haría la demo más lucida. También
   * haría que el motor de aprendizaje sacara conclusiones de datos falsos, y
   * esas conclusiones acabarían cambiando cómo escribe el sistema de verdad.
   * `null` es la respuesta honesta: publicado en ninguna parte, visto por
   * nadie.
   */
  async metrics(): Promise<null> {
    return null
  }

  /** Lo enviado en este proceso, para poder mirarlo desde fuera. */
  get historial(): readonly PublishResult[] {
    return [...this.enviados.values()]
  }
}

/**
 * Una plataforma declarada pero sin implementar.
 *
 * Existe para que el sistema sepa que YouTube, TikTok o Instagram son destinos
 * posibles y lo diga con un motivo concreto, en vez de fallar con "plataforma
 * desconocida" cuando alguien intente usarlos. Lo que falta no es código: son
 * credenciales OAuth y una auditoría de la plataforma.
 *
 * `findByIdempotency` devuelve `undefined` a propósito —"no se puede saber"—
 * porque es la respuesta honesta hasta que exista una implementación probada
 * contra la API real. Con ese valor, el motor nunca reintenta solo.
 */
export class NoConectado implements Publisher {
  constructor(
    readonly platform: string,
    private readonly motivo: string,
  ) {}

  async isAvailable(): Promise<Availability> {
    return { ok: false, reason: this.motivo }
  }

  async whoami(): Promise<Cuenta> {
    throw new Error(`${this.platform} no está conectado: ${this.motivo}`)
  }

  async publish(): Promise<PublishResult> {
    throw new Error(`${this.platform} no está conectado: ${this.motivo}`)
  }

  async findByIdempotency(): Promise<undefined> {
    return undefined
  }

  async metrics(): Promise<undefined> {
    return undefined
  }
}

export interface PublishStack {
  publishers: Publisher[]
  /** `true` solo si hay al menos un destino real conectado. */
  enVivo: boolean
}

const PENDIENTES: Record<string, string> = {
  // YouTube ya tiene adaptador real (`youtube.ts`), pero no se puede construir
  // aquí: necesita la credencial DEL PROYECTO, y esto solo ve el entorno. Lo
  // arma el cableado por proyecto; esta fila es lo que responde mientras no
  // haya cuenta conectada, y por eso dice qué falta en vez de «no existe».
  // Ojo: con el pestillo apagado no responde esta fila sino el modo ensayo
  // (`resolverPublisher` en agents), porque entonces la cuenta sí puede estar
  // conectada y mandar a conectarla otra vez sería mentir.
  youtube: 'falta conectar la cuenta de Google en «Conexiones», aceptando el acceso a YouTube',
  instagram: 'falta la app de Meta y la revisión de permisos',
  facebook: 'falta la app de Meta y la revisión de permisos',
  tiktok: 'falta pasar la auditoría de TikTok; hasta entonces solo borrador',
  x: 'pendiente de decidir si el coste de la API compensa',
}

/**
 * Arma los destinos disponibles.
 *
 * Sin credenciales devuelve el ensayo más los declarados-sin-conectar. Nunca
 * devuelve una lista vacía: un sistema sin destinos no puede probarse, y no
 * poder probarse es lo que garantiza que el estreno salga mal.
 */
export function buildPublishStack(
  env: Record<string, string | undefined> = process.env,
): PublishStack {
  const publishers: Publisher[] = [new DryRunPublisher()]
  for (const [plataforma, motivo] of Object.entries(PENDIENTES)) {
    publishers.push(new NoConectado(plataforma, motivo))
  }
  // El día que exista un adaptador real, aquí se antepone al declarado. El
  // pestillo es el mismo patrón de siempre: tener la variable no basta.
  const enVivo = env['PUBLISH_LIVE'] === 'true'
  return { publishers, enVivo }
}
