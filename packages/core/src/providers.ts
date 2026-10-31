/**
 * Catálogo único de proveedores.
 *
 * ContentOS habla con proveedores desde tres sitios distintos: el router de
 * modelos (`packages/adapters`), la pila multimedia (`packages/media`) y el
 * lector de capturas (`apps/web/lib/vision.ts`). Cada uno sabe construir los
 * suyos, y ninguno sabía qué hay en total: el panel de Configuración mostraba
 * los dos primeros y nadie notó que faltaba el tercero, así que cuatro
 * proveedores estaban trabajando sin aparecer en la pantalla cuyo único
 * trabajo es decir qué hay conectado.
 *
 * Esta ficha no construye nada ni llama a nadie. Declara qué existe, qué sabe
 * hacer cada uno, qué variables lo encienden y si está construido o solo
 * previsto. Quien decide sigue siendo cada constructor, y quien comprueba de
 * verdad si responde es el `isAvailable()` de cada adaptador: esto es el
 * inventario, no el estado.
 *
 * `apps/web/lib/catalogo.test.ts` compara esta lista con los tres
 * constructores reales y falla si se separan. Un catálogo escrito a mano sin esa
 * prueba envejece en silencio, que es exactamente lo que pasó antes.
 *
 * Fuera de aquí, a propósito: los canales de publicación (`packages/publish`),
 * que no son proveedores de IA, tienen su propio registro de salud y entran
 * cuando Meta esté conectado de verdad.
 */

export type Capacidad =
  | 'texto'
  | 'vision'
  | 'imagen'
  | 'transcribir'
  | 'ocr'
  | 'video'
  | 'generar-video'
  | 'voz'
  | 'almacenar'

export const CAPACIDAD_ES: Record<Capacidad, string> = {
  texto: 'escribir y clasificar',
  vision: 'entender imágenes y vídeo',
  imagen: 'generar imágenes',
  transcribir: 'transcribir audio',
  ocr: 'leer texto de imágenes',
  video: 'montar vídeo',
  'generar-video': 'crear vídeo desde un texto o una imagen',
  voz: 'poner voz',
  almacenar: 'guardar ficheros con URL pública',
}

/**
 * Qué cuesta usarlo.
 *
 * `cupo-gratuito` y `gratis` no son lo mismo: el primero se agota y el segundo
 * no. `depende` es para las pasarelas que configura quien usa el sistema, donde
 * el precio lo pone un tercero que no podemos conocer desde aquí.
 */
export type Coste = 'gratis' | 'cupo-gratuito' | 'de-pago' | 'depende'

export type EstadoProveedor = 'listo' | 'sin-credenciales' | 'de-pago-cerrado' | 'sin-construir'

export interface FichaProveedor {
  /** El mismo identificador con el que lo registra el código que lo construye. */
  id: string
  nombre: string
  capacidades: Capacidad[]
  coste: Coste
  /** Variables de entorno que hay que poner. TODAS, no una cualquiera. */
  claves: string[]
  /** Si hay código que lo use hoy. `false` = previsto y decidido, no escrito. */
  implementado: boolean
  /** Documentación oficial consultada. */
  doc: string
  /**
   * Otros nombres con los que el mismo proveedor se registra en otras capas: el
   * lector de capturas lo llama «Gemini» y el router `gemini`, y Cloudflare se
   * registra tres veces porque hace tres cosas con el mismo contador.
   */
  alias?: string[]
  /** Lo que hay que saber antes de encenderlo: privacidad, cupos, trampas. */
  aviso?: string
  /**
   * Qué hueco cubre que no cubra ya otro. Vacío significa que duplica algo que
   * ya existe, y entonces `aviso` explica por qué aun así está o no está.
   */
  aporta?: string
}

/**
 * Ordenado por coste, como la cadena real: primero lo que no cuesta nunca,
 * después los cupos gratuitos, al final lo de pago y lo que no está construido.
 */
export const CATALOGO: FichaProveedor[] = [
  {
    id: 'ollama',
    nombre: 'Ollama en local',
    capacidades: ['texto'],
    coste: 'gratis',
    claves: ['OLLAMA_BASE_URL'],
    implementado: true,
    doc: 'https://ollama.com',
    aviso:
      'Exige el ordenador de Alberto encendido, y ese ordenador no es el sustrato de cómputo de ContentOS: sirve para probar sin gastar cupo, no para producción.',
    aporta: 'El único que no manda nada a ninguna parte.',
  },
  {
    id: 'gemini',
    nombre: 'Google AI Studio (Gemini)',
    capacidades: ['texto', 'vision', 'ocr'],
    coste: 'cupo-gratuito',
    claves: ['GOOGLE_AI_API_KEY'],
    implementado: true,
    doc: 'https://ai.google.dev/gemini-api/docs',
    alias: ['google-ai-studio', 'gemini-ocr'],
    aviso:
      'El cupo gratuito es por día Y por modelo, y su 429 del día es idéntico al del minuto salvo por el quotaId del cuerpo: confundirlos cuesta minutos de espera por análisis.',
    aporta: 'El que mejor lee cifras pequeñas en capturas de pantalla.',
  },
  {
    id: 'groq',
    nombre: 'Groq',
    capacidades: ['texto', 'transcribir'],
    coste: 'cupo-gratuito',
    claves: ['GROQ_API_KEY'],
    implementado: true,
    doc: 'https://console.groq.com/docs',
    alias: ['groq-whisper'],
    aviso:
      'Fuera del lector de capturas desde el sexto análisis: su qwen se inventó la cuenta en las tres lecturas que hizo. Sigue siendo el más rápido en texto y el Whisper gratuito.',
    aporta: 'Transcripción gratuita y la respuesta más rápida en texto.',
  },
  {
    id: 'mistral',
    nombre: 'Mistral',
    capacidades: ['texto', 'vision'],
    coste: 'cupo-gratuito',
    claves: ['MISTRAL_API_KEY'],
    implementado: true,
    doc: 'https://docs.mistral.ai',
    aviso:
      'En el plan gratuito «Experiment», Mistral puede entrenar con lo que se le manda. Sus 429 son por segundo, no por día: se esperan 3 s, no 15.',
    aporta: 'Texto de reserva detrás de Groq y segundo lector de capturas, con cupo diario amplio.',
  },
  {
    id: 'openrouter-free',
    nombre: 'OpenRouter (rutas :free)',
    capacidades: ['texto', 'vision'],
    coste: 'cupo-gratuito',
    claves: ['OPENROUTER_API_KEY'],
    implementado: true,
    doc: 'https://openrouter.ai/docs',
    alias: ['openrouter'],
    aviso:
      'Solo modelos con sufijo :free que declaren aceptar imágenes, y solo conocidos: uno cualquiera (ling-3.0-flash-vl) inventó dos cuentas y un «KIDS - MEXICO» leyendo capturas de una tienda de Barinas.',
    aporta: 'Muchos modelos sin abrir una cuenta en cada empresa.',
  },
  {
    id: 'cloudflare',
    nombre: 'Cloudflare Workers AI',
    capacidades: ['transcribir', 'imagen', 'vision', 'voz'],
    coste: 'cupo-gratuito',
    claves: ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN'],
    implementado: true,
    doc: 'https://developers.cloudflare.com/workers-ai',
    alias: ['cloudflare-whisper', 'cloudflare-flux', 'cloudflare-aura', 'cloudflare-melotts'],
    aviso:
      '10.000 neuronas diarias compartidas entre TODOS sus usos: transcribir, generar imagen y leer capturas descuentan del mismo contador. Como lector de capturas es de respaldo: llama-4-scout inventó cuentas y cifras en cuatro lecturas.',
    aporta: 'Hoy el único proveedor que genera imágenes.',
  },
  {
    id: 'pasarela',
    nombre: 'Pasarela OpenAI-compatible',
    capacidades: ['texto', 'vision'],
    coste: 'depende',
    claves: ['AI_GATEWAY_BASE_URL', 'AI_GATEWAY_API_KEY'],
    implementado: true,
    doc: 'Ver .env.example: la documentación es la del intermediario que se elija',
    aviso:
      'No se escribe un adaptador para ninguna pasarela concreta y es deliberado: su catálogo cambia sin avisar y sin documentación oficial estable no hay nada que verificar. PRIVACIDAD: lo que se manda por una pasarela de terceros sale del proyecto, y varias advierten que en su ruta gratuita conservan las peticiones y entrenan con ellas.',
    aporta: 'Aprovechar una ruta gratuita nueva el día que aparece, sin tocar código.',
  },
  {
    id: 'deepseek',
    nombre: 'DeepSeek',
    capacidades: ['texto', 'vision'],
    coste: 'de-pago',
    claves: ['DEEPSEEK_API_KEY'],
    implementado: true,
    doc: 'https://api-docs.deepseek.com',
    aviso:
      'Verificado el 12 de septiembre de 2026: NO hay plan gratuito. El modelo deepseek-flash acepta imágenes y cuesta 0,15 $/M de entrada y 0,60 $/M de salida en horas valle (más fuera de ellas); deepseek-v4-pro no lee imágenes. Con el pestillo cerrado, tener la clave puesta no gasta nada.',
    aporta:
      'Un millón de tokens de contexto con visión por un precio bajo, si se abre el pestillo.',
  },
  {
    id: 'openai',
    nombre: 'OpenAI',
    capacidades: ['texto'],
    coste: 'de-pago',
    claves: ['OPENAI_API_KEY'],
    implementado: true,
    doc: 'https://platform.openai.com/docs',
    aviso:
      'Registrado para que el sistema sepa que existe. El router lo ignora con el pestillo cerrado.',
    aporta: '',
  },
  {
    id: 'anthropic',
    nombre: 'Anthropic',
    capacidades: ['texto'],
    coste: 'de-pago',
    claves: ['ANTHROPIC_API_KEY'],
    implementado: true,
    doc: 'https://docs.claude.com',
    aviso:
      'Registrado para que el sistema sepa que existe. El router lo ignora con el pestillo cerrado.',
    aporta: '',
  },
  {
    id: 'ffmpeg',
    nombre: 'FFmpeg',
    capacidades: ['video'],
    coste: 'gratis',
    claves: [],
    implementado: true,
    doc: 'https://ffmpeg.org/documentation.html',
    aviso:
      'No se registra como proveedor porque es un binario, no una API: quien comprueba si está es MediaProbe.',
    aporta: 'Sonda, corta, concatena y subtitula sin pedir permiso a nadie ni gastar un céntimo.',
  },
  {
    id: 'remotion',
    nombre: 'Remotion',
    capacidades: ['video'],
    coste: 'gratis',
    claves: [],
    implementado: true,
    doc: 'https://remotion.dev/docs',
    aviso:
      'Ya instalado (4.0.515) y usado por packages/video. Su licencia es gratuita para uso individual y equipos pequeños.',
    aporta: 'Plantillas de vídeo en React, con el mismo lenguaje que la web.',
  },
  {
    id: 'cloudinary',
    nombre: 'Cloudinary',
    capacidades: ['almacenar', 'imagen'],
    coste: 'cupo-gratuito',
    claves: ['CLOUDINARY_URL'],
    implementado: false,
    doc: 'https://cloudinary.com/documentation',
    aviso:
      'Decidido y no construido. Es el candidato por el almacén, no por el vídeo. Desde ADR-0024 las imágenes generadas sí se guardan —en la base, servidas con sesión—, así que lo que sigue sin existir es lo otro: una URL PÚBLICA que una API de publicación pueda recoger, y sitio para ficheros grandes.',
    aporta: 'Una URL pública para un fichero, que hoy no da nadie.',
  },
  {
    id: 'openrouter-media',
    nombre: 'OpenRouter · generación de vídeo e imagen',
    capacidades: ['generar-video', 'imagen'],
    coste: 'cupo-gratuito',
    claves: ['OPENROUTER_API_KEY'],
    implementado: false,
    doc: 'https://openrouter.ai/docs',
    aviso:
      'Sin construir y sin verificar su forma. En septiembre de 2026 OpenRouter publica rutas :free de Seedance 2.0, Wan 2.6, Kling 3.0, Veo 3.1 Lite y Sora 2 Pro, pero generar vídeo no se pide por /chat/completions y no se escribe un adaptador contra una API que no se ha leído. Es el primer candidato porque la clave YA está puesta: taparía el hueco sin añadir ni una cuenta ni un euro.',
    aporta: 'Crear vídeo e imagen sin pagar y sin abrir cuenta en nadie nuevo.',
  },
  {
    id: 'fal',
    nombre: 'fal.ai',
    capacidades: ['generar-video', 'imagen'],
    coste: 'cupo-gratuito',
    claves: ['FAL_KEY'],
    implementado: false,
    doc: 'https://docs.fal.ai',
    aviso:
      'Sin construir y SIN VERIFICAR contra su documentación oficial: lo que se sabe (MiniMax H3 Max con texto-a-vídeo e imagen-a-vídeo, cinco generaciones diarias gratuitas en su sandbox, precios promocionales hasta el 14/09/2026) viene de un resumen, no de su página. Antes de integrarlo hay que leerlo. Segundo candidato, detrás de OpenRouter, porque exige una cuenta más.',
    aporta: 'Una capa unificada sobre muchos generadores, en vez de un adaptador por modelo.',
  },
  {
    id: 'elevenlabs',
    nombre: 'ElevenLabs',
    capacidades: ['voz'],
    coste: 'de-pago',
    claves: ['ELEVENLABS_API_KEY', 'ALLOW_PAID_VOICE'],
    implementado: true,
    doc: 'https://elevenlabs.io/docs/api-reference/text-to-speech/convert',
    aviso:
      'De pago: gasta créditos del plan contratado. Con los créditos agotados, los vídeos siguen con la voz gratuita de Cloudflare (Aura) y se avisa.',
    aporta: 'Voz en off de más calidad, con Aura de respaldo.',
  },
  {
    id: 'gpt-live-1',
    nombre: 'OpenAI GPT-Live-1',
    capacidades: ['voz'],
    coste: 'de-pago',
    claves: ['OPENAI_API_KEY'],
    implementado: false,
    doc: 'https://platform.openai.com/docs',
    aviso:
      'Sin construir. Anunciado el 10/09/2026 a 0,05 $/minuto, tarifa sin verificar contra la página oficial de precios. Cubriría el hueco de la voz y, de paso, el de hablarle al sistema en vez de escribirle. No es prioritario: sin plan de contenido no hay nada que locutar.',
    aporta: 'Una alternativa más para la voz, sin construir.',
  },
  {
    id: 'shotstack',
    nombre: 'Shotstack',
    capacidades: ['video'],
    coste: 'de-pago',
    claves: [],
    implementado: false,
    doc: 'https://shotstack.io/docs',
    aviso:
      'No se integra: monta vídeo, que es exactamente lo que ya hacen FFmpeg y Remotion gratis y en nuestra propia máquina. Pagaría por duplicar una capacidad y añadiría una cola ajena, un proveedor de pago y un punto de fallo más.',
    aporta: '',
  },
  {
    id: 'creatomate',
    nombre: 'Creatomate',
    capacidades: ['video'],
    coste: 'de-pago',
    claves: [],
    implementado: false,
    doc: 'https://creatomate.com/docs',
    aviso:
      'No se integra, por lo mismo que Shotstack: duplica FFmpeg y Remotion a cambio de dinero.',
    aporta: '',
  },
  {
    id: 'json2video',
    nombre: 'JSON2Video',
    capacidades: ['video'],
    coste: 'de-pago',
    claves: [],
    implementado: false,
    doc: 'https://json2video.com/docs',
    aviso:
      'No se integra, por lo mismo que Shotstack: duplica FFmpeg y Remotion a cambio de dinero.',
    aporta: '',
  },
  {
    id: 'capcut',
    nombre: 'CapCut',
    capacidades: ['video'],
    coste: 'depende',
    claves: [],
    implementado: false,
    doc: 'Sin documentación pública de API (comprobado el 12 de septiembre de 2026)',
    aviso:
      'No se integra: no hay API pública verificable. Lo que circula son automatizaciones de su interfaz, y no se construye contra una API que no se puede leer.',
    aporta: '',
  },
]

/** Lo que falta, dicho en voz alta. Lo muestra el panel de Configuración. */
export interface Hueco {
  /** La capacidad que falta, o algo que no es un proveedor. */
  que: Capacidad | 'metricas'
  /** Cómo se llama esto para quien lo lee en la pantalla de Configuración. */
  titulo: string
  falta: string
  /** Si espera algo de fuera que ContentOS no puede resolver por su cuenta. */
  bloqueadoPor?: string
}

export const HUECOS: Hueco[] = [
  {
    que: 'almacenar',
    titulo: 'Guardar ficheros con URL pública',
    falta:
      'Lo pequeño ya se guarda: las imágenes generadas viven en la base direccionadas por su contenido y se sirven desde la propia aplicación (ADR-0024). Lo que falta es la URL PÚBLICA —es lo que piden las APIs de publicación para recoger una imagen— y sitio para lo grande: un vídeo no cabe ahí. Candidato decidido y sin construir: Cloudinary.',
  },
  {
    que: 'imagen',
    titulo: 'Editar y componer imágenes',
    falta:
      'Generar ya funciona de punta a punta: paso, workflow y biblioteca. Lo que no hay es editar, recortar ni componer —texto sobre la imagen, marca de agua, carrusel—, y un motor de imagen de verdad necesita esas tres cosas.',
  },
  {
    que: 'generar-video',
    titulo: 'Crear vídeo desde un texto',
    falta:
      'Nadie crea un plano desde un texto o una imagen. FFmpeg y Remotion montan lo que se les da, que no es lo mismo. Hay dos candidatos sin verificar (las rutas :free de OpenRouter y fal.ai) y ninguno construido.',
  },
  {
    que: 'metricas',
    titulo: 'Métricas reales y aprendizaje',
    falta:
      'Las métricas reales y el aprendizaje que depende de ellas están escritos y vacíos. Sin datos de plataforma, lo que el sistema aprende sale de capturas y no de resultados.',
    bloqueadoPor:
      'La app de Meta y el OAuth de Instagram: hacen falta una app aprobada y el dominio verificado.',
  },
]

/**
 * La ficha de un proveedor por cualquiera de sus nombres.
 *
 * Sin distinguir mayúsculas a propósito: el lector de capturas registra
 * «Gemini» y el router «gemini». Son la misma cuenta y la misma clave, y que
 * una mayúscula decidiera si se reconocen o no es justo el error que este
 * catálogo existe para impedir.
 */
export const fichaDe = (id: string): FichaProveedor | undefined => {
  const buscado = id.toLowerCase()
  return CATALOGO.find(
    (f) =>
      f.id.toLowerCase() === buscado || (f.alias ?? []).some((a) => a.toLowerCase() === buscado),
  )
}

export const conCapacidad = (c: Capacidad): FichaProveedor[] =>
  CATALOGO.filter((f) => f.capacidades.includes(c))

/**
 * En qué estado está una ficha con un entorno dado. No llama a nadie: dice si
 * se puede intentar, no si responde.
 */
export function estadoDe(
  f: FichaProveedor,
  env: Record<string, string | undefined> = {},
  allowPaid = env['ALLOW_PAID_MODELS'] === 'true',
): EstadoProveedor {
  if (!f.implementado) return 'sin-construir'
  if (f.claves.some((k) => !env[k])) return 'sin-credenciales'
  if (f.coste === 'de-pago' && !allowPaid) return 'de-pago-cerrado'
  return 'listo'
}
