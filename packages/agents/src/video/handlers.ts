import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { ContentOsError, type JsonObject } from '@contentos/core'
import { guardarObjeto, leerObjeto, r2Configurado, TOPE_OBJETO_EXTERNO } from '@contentos/db'
import type { StepHandler } from '@contentos/engine'
import {
  chooseProvider,
  esVozElevenLabs,
  proveedoresDeLaVoz,
  quotaKeyOf,
  type QuotaStore,
  type SpeechProvider,
  type TranscriptionProvider,
  type TranscriptWord,
} from '@contentos/media'
import {
  ASPECTS,
  alinearNarracion,
  chooseRenderer,
  edlFingerprint,
  newsDigestEdl,
  parseEdl,
  scriptEdl,
  type Aspect,
  type Edl,
  type Fondo,
  type Narracion,
  type ScriptScene,
  type VideoRenderer,
} from '@contentos/video'
import { leerId } from '../salidas'

/**
 * El mismo techo que impone la tabla `objects` (8 MB por fila, migración
 * 0016). Se comprueba aquí también, y no solo dejando fallar el insert, porque
 * un render que no cabe hay que marcarlo `failed` con su propio motivo — no
 * basta con dejar que la base devuelva un error genérico.
 */
const TECHO_ALMACEN = 8 * 1024 * 1024
/** El objetivo del render sin R2: un margen bajo el techo, que el caudal es una media. */
const PESO_OBJETIVO = Math.floor(TECHO_ALMACEN * 0.92)

export interface VideoDeps {
  /** Motores disponibles, en orden de preferencia. */
  renderers: VideoRenderer[]
  /** Donde se escriben los MP4. */
  outDir: string
  /** Carpeta pública compartida con los assets. */
  publicDir: string
  /** Directorio de trabajo para auxiliares. */
  workDir: string
}

/**
 * Convierte los hallazgos recientes en un timeline.
 *
 * Este paso cierra el bucle de la fase 2: lo que el agente investigador
 * encontró mientras nadie miraba se convierte en una pieza publicable. No
 * gasta ni un token: es una plantilla aplicada a datos que ya están en la base.
 */
export function createVideoPlanDigest(): StepHandler {
  return async (ctx) => {
    const horas = Number(ctx.params['hours'] ?? 24)
    const maximo = Math.min(8, Number(ctx.params['maxItems'] ?? 5))
    const formatos = (
      Array.isArray(ctx.params['formats']) ? ctx.params['formats'] : ['9:16']
    ).filter((f): f is Aspect => ASPECTS.includes(f as Aspect))

    const desde = new Date(Date.now() - horas * 3600_000)

    const hallazgos = await ctx.db.run((sql) =>
      sql.query<{ title: string; url: string | null; source_label: string | null }>(
        `select k.title, k.url, s.label as source_label
           from knowledge_items k
           left join sources s on s.id = k.source_id
          where k.observed_at >= $1
            and (k.expires_at is null or k.expires_at > now())
          order by k.evidence_count desc, k.relevance desc nulls last, k.observed_at desc
          limit $2`,
        [desde, maximo],
      ),
    )

    if (hallazgos.length === 0) {
      // Sin material no se inventa un vídeo. Se dice y se sigue.
      return {
        creado: false,
        motivo: 'sin hallazgos en la ventana',
        edlId: null,
        items: 0,
        durationMs: 0,
      }
    }

    const proyecto = await ctx.db.run((sql) =>
      sql.maybeOne<{ name: string; slug: string }>(
        `select p.name, p.slug from projects p where p.id = $1`,
        [ctx.scope.projectId],
      ),
    )
    const nombre = proyecto?.name ?? 'Proyecto'
    const fecha = new Date().toISOString().slice(0, 10)

    const config = await ctx.db.run((sql) =>
      sql.maybeOne<{ config: JsonObject }>(`select config from project_config limit 1`),
    )
    const identidad = (config?.config?.['identity'] ?? {}) as JsonObject
    const tema = (config?.config?.['video'] ?? {}) as JsonObject

    const edl = newsDigestEdl({
      slug: `${proyecto?.slug ?? 'proyecto'}-${fecha}`,
      headline:
        typeof identidad['videoHeadline'] === 'string'
          ? identidad['videoHeadline']
          : `${nombre} · lo que encontré hoy`,
      items: hallazgos.map((h) => ({
        title: h.title,
        source: h.source_label ?? undefined,
        url: h.url ?? undefined,
      })),
      formats: formatos.length > 0 ? formatos : ['9:16'],
      ...(typeof tema['primary'] === 'string' ? { theme: { primary: tema['primary'] } } : {}),
    })

    const fila = await ctx.db.run((sql) =>
      sql.one<{ id: string }>(
        `insert into video_edls (project_id, slug, title, spec, spec_hash, duration_ms, source, run_id)
         values ($1,$2,$3,$4,$5,$6,'agent:digest',$7)
         returning id`,
        [
          ctx.scope.projectId,
          edl.slug,
          edl.title,
          JSON.stringify(edl),
          edlFingerprint(edl, edl.formats[0] as Aspect),
          edl.durationMs,
          ctx.scope.runId,
        ],
      ),
    )

    await ctx.emit({
      kind: 'video.planned',
      severity: 'info',
      summary: `Timeline preparado con ${hallazgos.length} hallazgos (${Math.round(edl.durationMs / 1000)}s)`,
      data: { edlId: fila.id, items: hallazgos.length, formats: edl.formats },
      subjectType: 'video_edl',
      subjectId: fila.id,
    })

    return {
      creado: true,
      motivo: null,
      edlId: fila.id,
      items: hallazgos.length,
      durationMs: edl.durationMs,
    }
  }
}

// ---------------------------------------------------------------------------
// Del guion al timeline
// ---------------------------------------------------------------------------

/** Lo que el modelo escribió como sección, tal y como sale de `scripts.sections`. */
interface SeccionGuardada {
  heading?: unknown
  text?: unknown
  atS?: unknown
  image?: unknown
}

interface CitaGuardada {
  text?: unknown
  knowledgeItemId?: unknown
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const VACIO_GUION = (motivo: string) => ({
  creado: false,
  motivo,
  edlId: null,
  scriptId: null,
  escenas: 0,
  durationMs: 0,
})

/**
 * Convierte un guion escrito en un timeline.
 *
 * Este paso es el tramo que faltaba entre la fase 5 y la 6. El sistema sabía
 * escribir un guion y sabía renderizar un vídeo, pero no había ningún camino del
 * uno al otro: `publications.media_path` no lo rellenaba nadie y el adaptador de
 * YouTube se quedaba sin archivo que subir. Aquí es donde las dos mitades se
 * tocan, y la columna `video_edls.script_id` (migración 0020) es la prueba.
 *
 * No gasta ni un token, igual que el resumen de hallazgos, y por el mismo
 * motivo: `scripts.sections` se guarda como `[{heading, text}]` desde el
 * principio para que esto sea un reparto y no una segunda redacción.
 *
 * Es idempotente. Un guion que ya tiene timeline no genera otro: devuelve el que
 * hay. El reloj llama a esto a diario y un vídeo duplicado por cada vuelta sería
 * un render duplicado y, al final, un envío duplicado.
 */
export interface VozDeps {
  /** Proveedores de voz, en orden de preferencia. Sin ninguno, vídeo sin voz. */
  voz?: SpeechProvider[]
  /** Para saber cuándo suena cada palabra de la voz (subtítulos a tiempo). */
  transcripcion?: TranscriptionProvider[]
  /** El mismo contador de la capa gratuita que usan el resto de pasos de medios. */
  quota?: QuotaStore
  /** El pestillo del dinero: sin él, solo proveedores gratuitos. */
  allowPaid?: boolean
  /**
   * El pestillo solo de la voz. Abierto, manda el orden declarado: la voz de
   * pago ya contratada va delante de la gratuita, que queda de respaldo.
   */
  allowPaidVoz?: boolean
}

export function createVideoPlanFromScript(deps: VozDeps = {}): StepHandler {
  return async (ctx) => {
    const scriptId = leerId(
      ctx.params['scriptId'] ?? ctx.input['scriptId'],
      ctx.outputs,
      'scriptId',
    )
    const guion = await ctx.db.run((sql) =>
      scriptId
        ? sql.maybeOne<FilaGuion>(SELECT_GUION + ` where id = $1`, [scriptId])
        : sql.maybeOne<FilaGuion>(
            SELECT_GUION +
              ` where status in ('draft', 'approved') order by created_at desc limit 1`,
          ),
    )
    if (!guion) return VACIO_GUION('no hay guion del que hacer vídeo')
    if (guion.status === 'rejected') return VACIO_GUION('el guion está rechazado')

    // Ya hay uno. Se devuelve su id igualmente: el paso de render que viene
    // detrás lo necesita, y decir "no he creado nada" sin decir cuál es el que
    // ya estaba dejaría la cadena rota justo cuando todo está bien.
    const existente = await ctx.db.run((sql) =>
      sql.maybeOne<{ id: string; duration_ms: number }>(
        `select id, duration_ms from video_edls
          where script_id = $1 order by created_at desc limit 1`,
        [guion.id],
      ),
    )
    if (existente) {
      return {
        creado: false,
        motivo: 'este guion ya tenía timeline',
        edlId: existente.id,
        scriptId: guion.id,
        escenas: 0,
        durationMs: existente.duration_ms,
      }
    }

    const secciones = Array.isArray(guion.sections) ? (guion.sections as SeccionGuardada[]) : []
    if (secciones.length === 0) return VACIO_GUION('el guion no tiene secciones')

    const escenas = await construirEscenas(ctx, secciones, guion.citations)

    const formatos = (
      Array.isArray(ctx.params['formats']) ? ctx.params['formats'] : ['9:16']
    ).filter((f): f is Aspect => ASPECTS.includes(f as Aspect))

    const proyecto = await ctx.db.run((sql) =>
      sql.maybeOne<{ slug: string }>(`select slug from projects where id = $1`, [
        ctx.scope.projectId,
      ]),
    )
    const config = await ctx.db.run((sql) =>
      sql.maybeOne<{ config: JsonObject }>(`select config from project_config limit 1`),
    )
    const tema = (config?.config?.['video'] ?? {}) as JsonObject

    const estudio = ctx.input['modo'] === 'tema' || ctx.input['modo'] === 'guion'
    if (estudio && typeof ctx.input['formato'] === 'string') {
      formatos.splice(0, formatos.length, ctx.input['formato'] as Aspect)
    }
    const fondos = ctx.input['material'] === 'texto' ? [] : await fotosDeLaMarca(ctx)
    const planos = ctx.input['material'] === 'texto' ? [] : planosDelMaterial(ctx.outputs)
    const musica =
      estudio && ctx.input['musica'] === false ? null : await musicaDeLaMarca(ctx, guion.id)
    if (estudio && ctx.input['material'] !== 'texto' && !fondos.length && !planos.some(Boolean)) {
      throw new ContentOsError(
        'No hay imágenes ni clips disponibles. Sube material a la Biblioteca, configura los bancos libres o elige solo texto',
        { class: 'terminal' },
      )
    }
    if (estudio && ctx.input['musica'] === true && !musica) {
      throw new ContentOsError(
        'No hay música en la Biblioteca. Sube una pista con música en el nombre, o desmarca esa opción',
        { class: 'terminal' },
      )
    }
    // La voz se apaga por proyecto con `video.voz: false`, y nunca tumba el
    // paso: sin voz, el vídeo sale como antes, a ritmo de lectura.
    const narracion =
      (estudio ? ctx.input['voz'] : tema['voz']) === false
        ? null
        : await narrar(
            ctx,
            estudio ? { ...deps, voz: proveedoresDeLaVoz(deps.voz ?? [], ctx.input['voz']) } : deps,
            guion,
            escenas,
            typeof (estudio ? ctx.input['voz'] : tema['voz']) === 'string'
              ? String(estudio ? ctx.input['voz'] : tema['voz'])
              : null,
          )
    if (estudio && ctx.input['voz'] !== false && !narracion) {
      throw new ContentOsError(
        `No se pudo generar la voz elegida. Comprueba la conexión y la cuota de ${esVozElevenLabs(ctx.input['voz']) ? 'ElevenLabs' : 'Cloudflare'}, o elige sin narración`,
        { class: 'needs_auth' },
      )
    }

    // El id del guion entra en el slug porque el nombre del archivo sale de ahí:
    // dos timelines con el mismo slug escribirían el mismo MP4 y el segundo se
    // llevaría por delante al primero sin que nada avisara.
    const edl = scriptEdl({
      slug: sanear(`${proyecto?.slug ?? 'proyecto'}-${guion.id.slice(0, 8)}`),
      hook: guion.hook,
      scenes: escenas,
      ...(guion.cta ? { cta: guion.cta } : {}),
      formats: formatos.length > 0 ? formatos : ['9:16'],
      ...(typeof tema['primary'] === 'string' ? { theme: { primary: tema['primary'] } } : {}),
      ...(narracion ? { narracion } : {}),
      ...(fondos.length > 0 ? { fondos } : {}),
      ...(planos.some(Boolean) ? { planos } : {}),
      ...(musica ? { music: musica } : {}),
    })
    if (estudio && ctx.input['subtitulos'] === false) {
      edl.layers = edl.layers.filter((l) => l.kind !== 'captions')
    }

    const fila = await ctx.db.run((sql) =>
      sql.one<{ id: string }>(
        `insert into video_edls
           (project_id, script_id, slug, title, spec, spec_hash, duration_ms, source, run_id)
         values ($1,$2,$3,$4,$5,$6,$7,'agent:script',$8)
         returning id`,
        [
          ctx.scope.projectId,
          guion.id,
          edl.slug,
          edl.title,
          JSON.stringify(edl),
          edlFingerprint(edl, edl.formats[0] as Aspect),
          edl.durationMs,
          ctx.scope.runId,
        ],
      ),
    )

    await ctx.emit({
      kind: 'video.planned',
      severity: 'info',
      summary: `Timeline del guion con ${escenas.length} escenas (${Math.round(edl.durationMs / 1000)}s)`,
      data: { edlId: fila.id, scriptId: guion.id, escenas: escenas.length, formats: edl.formats },
      subjectType: 'video_edl',
      subjectId: fila.id,
    })

    return {
      creado: true,
      motivo: null,
      edlId: fila.id,
      scriptId: guion.id,
      escenas: escenas.length,
      durationMs: edl.durationMs,
    }
  }
}

/** Prefijo de un medio guardado en `objects`; el render lo baja a disco. */
const PREFIJO_OBJETO = 'objeto:'

/** Las escenas que caben en un vídeo; el mismo tope que aplica `scriptEdl`. */
const MAX_ESCENAS = 12

type Ctx = Parameters<StepHandler>[0]

/**
 * Las fotos de la marca para los fondos: las originales de la Biblioteca (no
 * las derivadas, que son recortes de esas mismas) y las generadas por la IA de
 * imagen, las más recientes primero.
 * Sin ninguna, fondo liso como hasta ahora.
 */
async function fotosDeLaMarca(ctx: Ctx): Promise<Fondo[]> {
  const filas = await ctx.db.run((sql) =>
    sql.query<{ storage_key: string; kind: string; duration_ms: number | null }>(
      // Primero lo PROPIO (fotos subidas, de Drive o generadas): es la marca.
      // Detrás, el material libre de la Biblioteca (0030), clips antes que
      // fotos: un plano en movimiento se nota mucho menos automático.
      `select storage_key, kind, duration_ms from assets
        where storage_key is not null and source_asset_id is null
          and status <> 'failed'
          and (kind = 'image' or (kind = 'video' and (origin = 'external' or $1::boolean)))
          and (not $1::boolean or origin <> 'external')
          -- Ni rótulos ni lienzos: llevan su propio texto y, de fondo, se
          -- pisarían con los subtítulos.
          and coalesce(generator, '') not like 'ffmpeg-%'
        order by (origin = 'external'), (kind = 'image'), created_at desc
        limit 12`,
      [ctx.input['material'] === 'biblioteca'],
    ),
  )
  return filas.map((f) =>
    f.kind === 'video'
      ? {
          src: `${PREFIJO_OBJETO}${f.storage_key}`,
          tipo: 'video' as const,
          durationMs: f.duration_ms,
        }
      : `${PREFIJO_OBJETO}${f.storage_key}`,
  )
}

/**
 * Los planos que `library.stock` eligió para ESTE guion, uno por bloque, si el
 * paso de material corrió antes del montaje.
 */
function planosDelMaterial(outputs: Ctx['outputs']): (Fondo | undefined)[] {
  const salida = outputs['material']
  if (!salida || typeof salida !== 'object' || Array.isArray(salida)) return []
  const lista = (salida as Record<string, unknown>)['planos']
  if (!Array.isArray(lista)) return []
  const planos: (Fondo | undefined)[] = []
  for (const p of lista) {
    const x = (p ?? {}) as Record<string, unknown>
    const escena = typeof x['escena'] === 'number' ? x['escena'] : -1
    if (escena < 0 || escena > MAX_ESCENAS + 1 || typeof x['key'] !== 'string') continue
    if (planos[escena]) continue
    planos[escena] =
      x['tipo'] === 'video'
        ? {
            src: `${PREFIJO_OBJETO}${x['key']}`,
            tipo: 'video',
            durationMs: typeof x['durationMs'] === 'number' ? x['durationMs'] : null,
          }
        : `${PREFIJO_OBJETO}${x['key']}`
  }
  return planos
}

/**
 * La música: un audio de la Biblioteca con «música» o «music» en el nombre.
 * Por nombre y no por ser audio a secas, para no poner de fondo una nota de voz
 * que alguien subió como material. Con varias, cada guion toma siempre la
 * misma (por su id): repetir el render no cambia la canción.
 */
async function musicaDeLaMarca(ctx: Ctx, scriptId: string): Promise<string | null> {
  const filas = await ctx.db.run((sql) =>
    sql.query<{ storage_key: string }>(
      `select storage_key from assets
        where kind = 'audio' and storage_key is not null and status <> 'failed'
          and coalesce(filename, '') ~* '(m[uú]sica|music)'
        order by created_at`,
    ),
  )
  if (filas.length === 0) return null
  const indice = Number.parseInt(scriptId.replace(/-/g, '').slice(0, 8), 16) % filas.length
  return `${PREFIJO_OBJETO}${filas[indice]!.storage_key}`
}

/**
 * La voz en off del guion: sintetizada, guardada en `objects` y alineada.
 *
 * Se narra TODO de una vez —portada, escenas y cierre— porque las partes
 * sueltas suenan a frases pegadas y gastan una petición cada una. Luego el
 * transcriptor dice cuándo sonó cada palabra, y con eso se sabe dónde empieza
 * cada escena y cuándo resaltar cada palabra del subtítulo. Si el transcriptor
 * falla, se reparte por caracteres sobre la duración, que en una voz sintética
 * se aleja poco.
 *
 * Cualquier fallo devuelve `null` y un aviso: un vídeo sin voz es peor, pero
 * sigue siendo un vídeo; un paso caído no es ninguno.
 */
async function narrar(
  ctx: Ctx,
  deps: VozDeps,
  guion: FilaGuion,
  escenas: ScriptScene[],
  voz: string | null,
): Promise<Narracion | null> {
  const proveedores = deps.voz ?? []
  if (proveedores.length === 0 || escenas.length === 0) return null

  // Cada parte acaba en puntuación para que la voz haga la pausa entre bloques.
  const cerrar = (t: string) => {
    const limpio = t.replace(/\s+/g, ' ').trim()
    return /[.!?…:;]$/.test(limpio) ? limpio : `${limpio}.`
  }
  const nEscenas = Math.min(MAX_ESCENAS, escenas.length)
  const partes = [
    guion.hook,
    ...escenas.slice(0, nEscenas).map((e) => e.text),
    ...(guion.cta ? [guion.cta] : []),
  ].map(cerrar)
  const texto = partes.join(' ')

  // El selector de siempre (privacidad, dinero, cuota); si el elegido falla,
  // se prueba el siguiente sin él.
  const politica = { allowPaid: deps.allowPaid ?? false }
  const politicaVoz = deps.allowPaidVoz ? { allowPaid: true, respetarOrden: true } : politica
  let sintesis: Awaited<ReturnType<SpeechProvider['synthesize']>> | null = null
  const fallos: string[] = []
  let restantes = [...proveedores]
  while (!sintesis && restantes.length > 0) {
    const eleccion = await chooseProvider(restantes, politicaVoz, deps.quota)
    if (!eleccion) {
      fallos.push('ningún proveedor de voz disponible (credenciales, pestillo o cuota del día)')
      break
    }
    const p = eleccion.provider
    restantes = restantes.filter((r) => r !== p)
    try {
      sintesis = await p.synthesize({ text: texto, voice: voz, signal: ctx.signal })
      await deps.quota?.record(quotaKeyOf(p), { requests: 1 })
    } catch (err) {
      if (ctx.signal.aborted) throw err
      await deps.quota?.record(quotaKeyOf(p), { errors: 1 })
      fallos.push(`${p.name}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  if (!sintesis) {
    await ctx.emit({
      kind: 'video.voz_omitida',
      severity: 'warn',
      summary: 'El vídeo sale sin voz: ningún proveedor de voz respondió',
      data: { fallos: fallos.map((f) => f.slice(0, 200)) },
    })
    return null
  }
  // Salió con voz, pero no con la que iba primero. Se dice: un cambio de voz a
  // mitad de mes sin explicación parece un error, y suele ser falta de créditos.
  if (fallos.length > 0) {
    await ctx.emit({
      kind: 'video.voz_respaldo',
      severity: 'warn',
      summary: `El vídeo salió con la voz de respaldo (${sintesis.usage.provider})`,
      data: { proveedor: sintesis.usage.provider, fallos: fallos.map((f) => f.slice(0, 200)) },
    })
  }
  const audio = sintesis.value

  await ctx.spend({
    category: 'api',
    provider: sintesis.usage.provider,
    units: sintesis.usage.units,
    unitType: 'requests',
    costCents: sintesis.usage.costCents,
    free: sintesis.usage.free,
    meta: { paso: 'video.voz', caracteres: texto.length },
  })

  const objeto = await ctx.db.run((sql) =>
    guardarObjeto(sql, ctx.scope.projectId, {
      body: audio.bytes,
      mimeType: audio.mimeType,
      carpeta: 'audio',
      origin: 'generated',
    }),
  )

  let durationMs = audio.durationMs
  let palabras: TranscriptWord[] = []
  const transcriptor = await chooseProvider(
    deps.transcripcion ?? [],
    { ...politica, bytes: audio.bytes.byteLength },
    deps.quota,
    (p, b) => b <= p.maxBytes,
  )
  if (transcriptor) {
    const p = transcriptor.provider
    const ruta = join(tmpdir(), `contentos-voz-${objeto.key.replace(/[^a-z0-9]/gi, '')}.mp3`)
    try {
      await writeFile(ruta, audio.bytes)
      const t = await p.transcribe({
        filePath: ruta,
        languageHint: 'es',
        wordTimestamps: true,
        signal: ctx.signal,
      })
      await deps.quota?.record(quotaKeyOf(p), { requests: 1 })
      palabras = t.value.words ?? []
      if (!durationMs && t.value.durationMs > 0) durationMs = t.value.durationMs
      await ctx.spend({
        category: 'transcription',
        provider: t.usage.provider,
        model: t.value.model,
        units: t.usage.units,
        unitType: 'seconds',
        costCents: t.usage.costCents,
        free: t.usage.free,
        meta: { paso: 'video.voz' },
      })
    } catch (err) {
      if (ctx.signal.aborted) throw err
      await deps.quota?.record(quotaKeyOf(p), { errors: 1 }).catch(() => {})
      // Sin tiempos por palabra: se reparte por caracteres (ver arriba).
    } finally {
      await rm(ruta, { force: true }).catch(() => {})
    }
  }
  // Sin duración no hay forma de sincronizar nada: mejor sin voz que desfasado.
  if (!durationMs || durationMs <= 0) {
    await ctx.emit({
      kind: 'video.voz_omitida',
      severity: 'warn',
      summary: 'El vídeo sale sin voz: no se pudo medir cuánto dura',
      data: { proveedor: sintesis.usage.provider },
    })
    return null
  }

  const { tramos, cues } = alinearNarracion(partes, durationMs, palabras)
  return {
    src: `${PREFIJO_OBJETO}${objeto.key}`,
    durationMs,
    tramos,
    // Subtítulos solo de las escenas: la portada y el cierre ya salen en grande.
    cues: cues.slice(1, 1 + nEscenas).flat(),
  }
}

/**
 * Baja a la carpeta pública los medios del EDL guardados en `objects`
 * (`objeto:<clave>` → `objetos/<clave>`) para que el motor los lea como
 * cualquier otro archivo. El corredor de GitHub empieza cada vez con el disco
 * vacío: sin esto, la voz y las fotos de la marca no llegarían al render. Un
 * objeto que ya no existe se quita del EDL —mejor un vídeo sin esa foto que un
 * render caído— y se devuelve en `ausentes`.
 */
export async function materializarObjetos(
  ctx: Pick<Ctx, 'db'>,
  edl: Edl,
  publicDir: string,
): Promise<{ edl: Edl; ausentes: string[] }> {
  const ausentes: string[] = []
  const capas: Edl['layers'] = []
  for (const capa of edl.layers) {
    if (!('src' in capa) || !capa.src.startsWith(PREFIJO_OBJETO)) {
      capas.push(capa)
      continue
    }
    const key = capa.src.slice(PREFIJO_OBJETO.length)
    const relativa = `objetos/${key}`
    const destino = join(publicDir, relativa)
    // La clave lleva el hash del contenido: si el fichero ya está, es el mismo.
    const yaEsta = await access(destino).then(
      () => true,
      () => false,
    )
    if (!yaEsta) {
      const objeto = await ctx.db.run((sql) => leerObjeto(sql, key))
      if (!objeto) {
        ausentes.push(key)
        continue
      }
      await mkdir(dirname(destino), { recursive: true })
      await writeFile(destino, objeto.body)
    }
    capas.push({ ...capa, src: relativa })
  }
  return { edl: { ...edl, layers: capas }, ausentes }
}

interface FilaGuion {
  id: string
  hook: string
  sections: unknown
  cta: string | null
  citations: unknown
  status: string
}

const SELECT_GUION = `select id, hook, sections, cta, citations, status from scripts`

/** Un slug que el esquema del EDL acepte: minúsculas, dígitos y guiones. */
function sanear(texto: string): string {
  const limpio = texto
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '')
  return limpio || 'video'
}

/**
 * Las secciones del guion, con la atribución puesta donde toca.
 *
 * La fuente no viaja en la sección —`scripts.sections` guarda `{heading, text}`—
 * sino en `citations`, que ata cada afirmación con el hallazgo que la respalda.
 * Aquí se juntan las dos cosas: la sección que contiene el texto de una cita
 * hereda la etiqueta de SU fuente, y eso acaba pintado en pantalla.
 *
 * Es el mismo principio que sostiene el resumen de hallazgos: un dato en
 * pantalla sin decir de dónde sale no es investigación. La diferencia es que
 * aquí la atribución ya existía en la base y solo había que llevarla al vídeo.
 */
async function construirEscenas(
  ctx: Parameters<StepHandler>[0],
  secciones: SeccionGuardada[],
  citations: unknown,
): Promise<ScriptScene[]> {
  const citas = (Array.isArray(citations) ? (citations as CitaGuardada[]) : [])
    .map((c) => ({
      texto: typeof c.text === 'string' ? c.text.trim() : '',
      id: typeof c.knowledgeItemId === 'string' ? c.knowledgeItemId : '',
    }))
    .filter((c) => c.texto.length > 3 && UUID.test(c.id))

  // Un uuid inventado por el modelo no resuelve, y eso no es un error: es
  // exactamente lo que la comprobación de guardrails ya anotó. Aquí solo
  // significa que esa sección sale sin rótulo de fuente.
  const etiquetas = new Map<string, string>()
  if (citas.length > 0) {
    const filas = await ctx.db.run((sql) =>
      sql.query<FilaFuente>(
        `select k.id, s.label, k.url, s.uri, k.title
           from knowledge_items k
           left join sources s on s.id = k.source_id
          where k.id = any($1::uuid[])`,
        [[...new Set(citas.map((c) => c.id))]],
      ),
    )
    for (const f of filas) {
      const etiqueta = rotuloDeFuente(f)
      if (etiqueta) etiquetas.set(f.id, etiqueta)
    }
  }

  return secciones
    .filter((s): s is SeccionGuardada & { text: string } => typeof s.text === 'string' && !!s.text)
    .map((s) => {
      const cita = citas.find(
        (c) => etiquetas.has(c.id) && s.text.toLowerCase().includes(c.texto.toLowerCase()),
      )
      return {
        ...(typeof s.heading === 'string' && s.heading ? { heading: s.heading } : {}),
        text: s.text,
        ...(typeof s.atS === 'number' && Number.isFinite(s.atS) ? { atS: s.atS } : {}),
        ...(typeof s.image === 'string' && s.image ? { image: s.image } : {}),
        ...(cita ? { source: etiquetas.get(cita.id)! } : {}),
      }
    })
}

interface FilaFuente {
  id: string
  label: string | null
  url: string | null
  uri: string | null
  title: string | null
}

/** Más que esto ya no es un rótulo de fuente: es un párrafo encima del vídeo. */
const MAX_ROTULO_FUENTE = 40

/**
 * Lo que se escribe en pantalla como fuente: el nombre de la fuente si lo
 * tiene; si no, el dominio («hola.com»), y solo como último recurso el título,
 * recortado. Antes caía directamente al título del artículo, y en el primer
 * vídeo narrado de producción (29/09/2026) salieron tres líneas de titular
 * debajo de los subtítulos.
 */
export function rotuloDeFuente(f: Omit<FilaFuente, 'id'>): string | null {
  const nombre = f.label?.trim()
  if (nombre) return recortar(nombre, MAX_ROTULO_FUENTE)
  for (const enlace of [f.url, f.uri]) {
    if (!enlace) continue
    try {
      const host = new URL(enlace).hostname.replace(/^www\./, '')
      if (host) return host
    } catch {
      // No es una URL (una fuente manual, un fichero): se prueba lo siguiente.
    }
  }
  const titulo = f.title?.trim()
  return titulo ? recortar(titulo, MAX_ROTULO_FUENTE) : null
}

function recortar(texto: string, max: number): string {
  if (texto.length <= max) return texto
  const corte = texto.slice(0, max - 1)
  const espacio = corte.lastIndexOf(' ')
  return `${(espacio > max / 2 ? corte.slice(0, espacio) : corte).replace(/[\s,.;:–-]+$/, '')}…`
}

/**
 * Renderiza un timeline a todos sus formatos.
 *
 * El motor NO está codificado: se deduce de lo que el EDL pide y de lo que hay
 * disponible (ADR-0018). Si el elegido no cubre algo, se renderiza igual y se
 * anota qué faltó — un vídeo sin la palabra resaltada sigue siendo un vídeo.
 */
export function createVideoRender(deps: VideoDeps): StepHandler {
  return async (ctx) => {
    // Se busca en todas las salidas y no solo en la del paso llamado `plan`:
    // ahora hay DOS pasos que producen timeline —el resumen de hallazgos y el
    // guion— y viven en workflows donde el de arriba se llama distinto.
    const edlId = leerId(ctx.params['edlId'], ctx.outputs, 'edlId')

    if (!edlId) {
      return {
        renderizados: 0,
        motivo: 'sin timeline que renderizar',
        motor: null,
        missing: [],
        formatos: [],
      }
    }

    const fila = await ctx.db.run((sql) =>
      sql.maybeOne<{ spec: unknown; slug: string }>(
        `select spec, slug from video_edls where id = $1`,
        [edlId],
      ),
    )
    if (!fila) {
      throw new ContentOsError(`No existe el timeline ${edlId}`, { class: 'terminal' })
    }

    const bajado = await materializarObjetos(ctx, parseEdl(fila.spec), deps.publicDir)
    const edl: Edl = bajado.edl
    if (bajado.ausentes.length > 0) {
      if (ctx.input['modo'] === 'tema' || ctx.input['modo'] === 'guion') {
        throw new ContentOsError(
          'Falta un archivo del montaje en la Biblioteca. Recupéralo antes de reintentar',
          { class: 'terminal' },
        )
      }
      await ctx.emit({
        kind: 'video.medio_ausente',
        severity: 'warn',
        summary: `${bajado.ausentes.length} medio(s) del vídeo ya no están en la Biblioteca; sale sin ellos`,
        data: { ausentes: bajado.ausentes.slice(0, 20) },
        subjectType: 'video_edl',
        subjectId: edlId,
      })
    }
    const eleccion = await chooseRenderer(deps.renderers, edl)
    if (!eleccion) {
      throw new ContentOsError(
        'Ningún motor de vídeo disponible. Comprueba FFmpeg (`npm i ffmpeg-static -w @contentos/video`) o Remotion.',
        { class: 'needs_auth' },
      )
    }

    await mkdir(deps.outDir, { recursive: true })
    const resultados: { aspect: string; bytes: number; renderer: string }[] = []

    for (const aspect of edl.formats) {
      if (ctx.signal.aborted) break

      const nombre = `${edl.slug}-${aspect.replace(':', 'x')}.mp4`
      const salida = join(deps.outDir, nombre)
      if (ctx.input['modo'] === 'tema' || ctx.input['modo'] === 'guion') {
        const listo = await ctx.db.run((sql) =>
          sql.maybeOne<{ bytes: string; renderer: string }>(
            `select r.bytes::text as bytes,r.renderer from video_renders r join objects o on o.key=r.object_key
            where r.edl_id=$1 and r.aspect=$2 and r.status='done'`,
            [edlId, aspect],
          ),
        )
        if (listo) {
          resultados.push({ aspect, bytes: Number(listo.bytes), renderer: listo.renderer })
          continue
        }
      }

      const registro = await ctx.db.run((sql) =>
        sql.one<{ id: string }>(
          `insert into video_renders (project_id, edl_id, aspect, status, renderer)
           values ($1,$2,$3,'rendering',$4)
           on conflict (edl_id, aspect) do update
              set status = 'rendering', renderer = excluded.renderer, error = null,
                  finished_at = null
           returning id`,
          [ctx.scope.projectId, edlId, aspect, eleccion.renderer.name],
        ),
      )

      // Sin R2 el vídeo vive en Postgres y debe caber: se limita el peso de
      // entrada, en vez de renderizar cuatro minutos para descartarlo después.
      const sinR2 = !r2Configurado()
      const renderizar = (maxBytes?: number) =>
        eleccion.renderer.render({
          edl,
          aspect,
          outputPath: salida,
          workDir: deps.workDir,
          signal: ctx.signal,
          ...(maxBytes ? { maxBytes } : {}),
        })

      let r: Awaited<ReturnType<VideoRenderer['render']>>
      try {
        r = await renderizar(sinR2 ? PESO_OBJETIVO : undefined)
        if (sinR2 && r.bytes > TECHO_ALMACEN) {
          r = await renderizar(Math.floor((PESO_OBJETIVO / r.bytes) * PESO_OBJETIVO * 0.9))
        }
      } catch (err) {
        const error =
          err instanceof ContentOsError
            ? err.toShape()
            : { message: String(err), class: 'retryable' }
        await ctx.db.run((sql) =>
          sql.query(
            `update video_renders set status = 'failed', error = $2, finished_at = now() where id = $1`,
            [registro.id, JSON.stringify(error)],
          ),
        )
        // Un formato que falla no invalida los que ya salieron bien.
        await ctx.emit({
          kind: 'video.render_failed',
          severity: 'error',
          summary: `Falló el render ${aspect} de "${edl.slug}"`,
          data: error as JsonObject,
        })
        continue
      }

      // El render en sí salió bien. Guardarlo es harina de otro costal: si no
      // cabe en `objects` (8 MB, migración 0016), tener el MP4 en el disco de
      // un runner de GitHub Actions que se borra al terminar el job equivale a
      // no tenerlo. Eso no es «un formato que falló» —es el vídeo entero que
      // no queda en ningún sitio— así que aquí SÍ se deja caer el paso entero
      // en vez de seguir con el siguiente formato como si nada.
      if (r.bytes <= (r2Configurado() ? TOPE_OBJETO_EXTERNO : TECHO_ALMACEN)) {
        try {
          const cuerpo = await readFile(r.outputPath)
          const objeto = await ctx.db.run((sql) =>
            guardarObjeto(sql, ctx.scope.projectId, {
              body: cuerpo,
              mimeType: 'video/mp4',
              carpeta: 'video',
              origin: 'generated',
            }),
          )

          await ctx.db.run((sql) =>
            sql.query(
              `update video_renders
                  set status = 'done', output_path = $2, object_key = $3, bytes = $4,
                      width = $5, height = $6, elapsed_ms = $7, engine_version = $8,
                      missing = $9, finished_at = now()
                where id = $1`,
              [
                registro.id,
                r.outputPath,
                objeto.key,
                r.bytes,
                r.width,
                r.height,
                r.elapsedMs,
                r.engineVersion,
                eleccion.missing,
              ],
            ),
          )

          // Ya está en la base. El fichero del disco era el paso intermedio,
          // no el destino, y no dejarlo tirado ahorra espacio en un runner que
          // de todas formas va a borrarlo al terminar el job.
          await rm(r.outputPath, { force: true }).catch(() => {})

          // Renderizado local: coste cero. Se registra igual para que el libro
          // refleje el trabajo hecho y no solo el facturado.
          await ctx.spend({
            category: 'render',
            provider: r.renderer,
            units: Math.round(r.elapsedMs / 1000),
            unitType: 'seconds',
            costCents: r.costCents,
            free: r.costCents === 0,
            meta: { aspect, bytes: r.bytes },
          })

          resultados.push({ aspect, bytes: r.bytes, renderer: r.renderer })
          continue
        } catch (err) {
          // Solo el techo de la tabla (`objects_tamano_razonable`, 0016) se
          // trata como «no cabe»: `r.bytes` es lo que dijo el motor y puede
          // quedarse corto frente al fichero real. Cualquier otro fallo —la
          // base que no responde, el disco— se propaga tal cual para que la
          // cola lo reintente, en vez de dar el vídeo por perdido con un
          // motivo falso.
          if (!/objects_tamano_razonable/.test(String((err as Error)?.message ?? err))) throw err
        }
      }

      const mb = (r.bytes / (1024 * 1024)).toFixed(1)
      const mensaje = `El vídeo pesa ${mb} MB y el almacén admite 8`
      await ctx.db.run((sql) =>
        sql.query(
          `update video_renders
              set status = 'failed', output_path = $2, bytes = $3, width = $4, height = $5,
                  elapsed_ms = $6, engine_version = $7, missing = $8,
                  error = $9, finished_at = now()
            where id = $1`,
          [
            registro.id,
            r.outputPath,
            r.bytes,
            r.width,
            r.height,
            r.elapsedMs,
            r.engineVersion,
            eleccion.missing,
            JSON.stringify({ message: mensaje, class: 'terminal' }),
          ],
        ),
      )
      throw new ContentOsError(mensaje, { class: 'terminal' })
    }

    if (resultados.length > 0) {
      await ctx.emit({
        kind: 'video.rendered',
        severity: 'info',
        summary:
          `${resultados.length} formato(s) de "${edl.slug}" con ${eleccion.renderer.name}` +
          (eleccion.missing.length > 0 ? ` · sin: ${eleccion.missing.join(', ')}` : ''),
        data: { resultados, motor: eleccion.renderer.name, razon: eleccion.reason },
        subjectType: 'video_edl',
        subjectId: edlId,
      })
    }

    if (!resultados.length && (ctx.input['modo'] === 'tema' || ctx.input['modo'] === 'guion')) {
      throw new ContentOsError(
        'No se pudo renderizar el vídeo. Revisa el motor y reintenta este encargo',
        { class: 'retryable' },
      )
    }
    return {
      renderizados: resultados.length,
      motivo: null,
      motor: eleccion.renderer.name,
      missing: eleccion.missing,
      formatos: resultados.map((r) => r.aspect),
    }
  }
}
