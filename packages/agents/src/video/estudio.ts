import { ContentOsError, parseWorkflowSpec, type JsonObject } from '@contentos/core'
import type { StepHandler } from '@contentos/engine'
import { guardarObjeto, huellaDe } from '@contentos/db'
import { chooseProvider, esVozElevenLabs, proveedoresDeLaVoz, quotaKeyOf } from '@contentos/media'
import { detectaSecreto } from '../gino/orden'
import { createContentScript, leerIdentidad, type ContentDeps } from '../content/handlers'
import { bloquea, revisarGuion, palabrasProhibidas, type GuionCrudo } from '../content/guardrails'
import type { VozDeps } from './handlers'

export const VOCES_ESTUDIO = [
  'aquila',
  'alvaro',
  'carina',
  'celeste',
  'diana',
  'estrella',
  'javier',
  'nestor',
  'selena',
  'sirio',
] as const
/** Una voz de Aura de la lista, o una de la cuenta de ElevenLabs. */
export function esVozDelEstudio(v: unknown): v is string {
  return VOCES_ESTUDIO.includes(v as (typeof VOCES_ESTUDIO)[number]) || esVozElevenLabs(v)
}
export const ESTILOS_ESTUDIO = {
  claro: 'Claro y directo',
  cercano: 'Cercano y conversacional',
  dinamico: 'Dinámico, sin exagerar ni prometer viralidad',
} as const
export interface EncargoVideo extends JsonObject {
  texto: string
  modo: 'tema' | 'guion'
  durationS: number
  estilo: keyof typeof ESTILOS_ESTUDIO
  voz: string | false
  subtitulos: boolean
  musica: boolean
  material: 'biblioteca' | 'libre' | 'texto'
  formato: '9:16' | '1:1' | '16:9'
  plataformas: string[]
}

/** Se usa tanto al recibir el formulario como dentro del worker. */
export function validarEncargoVideo(raw: Record<string, unknown>): EncargoVideo {
  const texto = typeof raw['texto'] === 'string' ? raw['texto'].trim() : ''
  if (!texto || texto.length > 4000)
    throw new Error('Escribe un tema o guion de hasta 4000 caracteres')
  if (detectaSecreto(texto)) throw new Error('No incluyas contraseñas ni claves en el encargo')
  if (raw['modo'] !== 'tema' && raw['modo'] !== 'guion')
    throw new Error('Elige tema o guion propio')
  if (![15, 30, 45, 60].includes(Number(raw['durationS'])))
    throw new Error('Elige 15, 30, 45 o 60 segundos')
  if (!Object.hasOwn(ESTILOS_ESTUDIO, String(raw['estilo'])))
    throw new Error('Elige un estilo de la lista')
  if (raw['voz'] !== false && !esVozDelEstudio(raw['voz']))
    throw new Error('Elige una voz de la lista o sin narración')
  if (!['biblioteca', 'libre', 'texto'].includes(String(raw['material'])))
    throw new Error('Elige el material del vídeo')
  if (!['9:16', '1:1', '16:9'].includes(String(raw['formato'])))
    throw new Error('Elige un formato de la lista')
  if (typeof raw['subtitulos'] !== 'boolean' || typeof raw['musica'] !== 'boolean')
    throw new Error('Opciones de audio y subtítulos inválidas')
  const plataformas = raw['plataformas']
  if (
    !Array.isArray(plataformas) ||
    plataformas.length > 4 ||
    plataformas.some((p) => !['youtube', 'instagram', 'facebook', 'tiktok'].includes(p))
  )
    throw new Error('Destinos inválidos')
  return {
    texto,
    modo: raw['modo'],
    durationS: Number(raw['durationS']),
    estilo: raw['estilo'] as EncargoVideo['estilo'],
    voz: raw['voz'] as string | false,
    subtitulos: raw['subtitulos'],
    musica: raw['musica'],
    material: raw['material'] as EncargoVideo['material'],
    formato: raw['formato'] as EncargoVideo['formato'],
    plataformas: [...new Set(plataformas)],
  }
}

export function separarEncargos(texto: string, modo: 'tema' | 'guion'): string[] {
  if (texto.length > 20_000) throw new Error('El lote es demasiado largo')
  const partes = texto
    .split(modo === 'tema' ? /\r?\n/ : /\r?\n\s*---\s*\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (!partes.length || partes.length > 5) throw new Error('Introduce entre uno y cinco vídeos')
  if (new Set(partes.map((s) => s.toLowerCase())).size !== partes.length)
    throw new Error('Hay temas o guiones repetidos en el lote')
  return partes
}

export function createEstudioGuion(deps: ContentDeps = {}): StepHandler {
  return async (ctx) => {
    const encargo = validarEncargoVideo(ctx.input)
    const existente = await ctx.db.run((sql) =>
      sql.maybeOne<{ id: string; status: string }>(
        'select id,status from scripts where run_id=$1 order by created_at limit 1',
        [ctx.scope.runId],
      ),
    )
    if (existente) {
      if (existente.status === 'rejected')
        throw new ContentOsError('El guion no pasó la revisión. Revísalo en Contenido', {
          class: 'terminal',
        })
      return { scriptId: existente.id }
    }
    if (encargo.modo === 'guion') {
      const frases = encargo.texto
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
      const guion: GuionCrudo = {
        hook: frases[0]!.slice(0, 180),
        sections: [
          { text: [frases[0]!.slice(180), ...frases.slice(1)].join(' ').trim() || encargo.texto },
        ],
        citations: [],
      }
      const id = await leerIdentidad(ctx)
      const problemas = revisarGuion(guion, new Set(), id.voz)
      if (
        bloquea(problemas) ||
        palabrasProhibidas(guion, id.voz).length ||
        id.temasVetados.some((tema) => encargo.texto.toLowerCase().includes(tema.toLowerCase()))
      )
        throw new ContentOsError(
          'El guion contiene palabras prohibidas o cifras sin respaldo. Revísalo antes de montar',
          { class: 'terminal' },
        )
      const fila = await ctx.db.run((sql) =>
        sql.one<{ id: string }>(
          `insert into scripts(project_id,hook,sections,citations,duration_s,status,run_id) values($1,$2,$3,'[]',$4,'draft',$5) returning id`,
          [
            ctx.scope.projectId,
            guion.hook,
            JSON.stringify(guion.sections),
            encargo.durationS,
            ctx.scope.runId,
          ],
        ),
      )
      return { scriptId: fila.id }
    }
    const palabras =
      encargo.texto
        .toLowerCase()
        .match(/[\p{L}]{4,}/gu)
        ?.filter(
          (p) =>
            ![
              'para',
              'como',
              'sobre',
              'desde',
              'entre',
              'esta',
              'este',
              'estas',
              'estos',
              'quiero',
              'video',
              'vídeo',
              'hacer',
            ].includes(p),
        )
        .slice(0, 20) ?? []
    const hallazgos = await ctx.db.run((sql) =>
      sql.query<{ id: string }>(
        `select id from knowledge_items where (expires_at is null or expires_at>now()) and exists(select 1 from unnest($1::text[]) as t(palabra) where strpos(lower(title||' '||coalesce(summary,'')),t.palabra)>0) order by relevance desc nulls last,observed_at desc limit 8`,
        [palabras],
      ),
    )
    if (!hallazgos.length)
      throw new ContentOsError(
        'No hay investigación que respalde este tema. Añade fuentes e investígalo, o utiliza un guion propio',
        { class: 'terminal' },
      )
    const idea = await ctx.db.run(async (sql) => {
      const prev = await sql.maybeOne<{ id: string }>(
        'select id from content_ideas where run_id=$1 limit 1',
        [ctx.scope.runId],
      )
      return (
        prev ??
        sql.one<{ id: string }>(
          `insert into content_ideas(project_id,title,angle,evidence,run_id) values($1,$2,$3,$4,$5) returning id`,
          [
            ctx.scope.projectId,
            encargo.texto,
            ESTILOS_ESTUDIO[encargo.estilo],
            hallazgos.map((h) => h.id),
            ctx.scope.runId,
          ],
        )
      )
    })
    const resultado = await createContentScript(deps)({
      ...ctx,
      params: { ...ctx.params, ideaId: idea.id, durationS: encargo.durationS },
    })
    const r = resultado as JsonObject
    if (!r['scriptId'] || r['rechazado'])
      throw new ContentOsError(
        String(r['motivo'] ?? 'El guion no pasó la revisión. Consulta Contenido'),
        { class: 'terminal' },
      )
    await ctx.db.run((sql) =>
      sql.query('update scripts set run_id=$2 where id=$1', [r['scriptId'], ctx.scope.runId]),
    )
    return resultado
  }
}

export function createMuestraVoz(deps: VozDeps = {}): StepHandler {
  return async (ctx) => {
    const voz = ctx.input['voz']
    if (!esVozDelEstudio(voz)) throw new ContentOsError('Voz desconocida', { class: 'terminal' })
    // No sustituir la voz elegida por otra: la muestra debe sonar a ESA voz.
    const elegido = await chooseProvider(
      proveedoresDeLaVoz(deps.voz ?? [], voz),
      { allowPaid: deps.allowPaidVoz ?? false },
      deps.quota,
    )
    if (!elegido)
      throw new ContentOsError(
        esVozElevenLabs(voz)
          ? 'Esta voz requiere ELEVENLABS_API_KEY y ALLOW_PAID_VOICE=true en Vercel'
          : 'La voz requiere Cloudflare configurado y cuota gratuita disponible',
        { class: 'needs_auth' },
      )
    const p = elegido.provider
    const r = await p.synthesize({
      text: 'Hola, soy la voz de tu próximo vídeo. En ContentOS, tú eliges el tema y revisas el resultado.',
      voice: voz as string,
      signal: ctx.signal,
    })
    await deps.quota?.record(quotaKeyOf(p), { requests: 1 })
    await ctx.spend({
      category: 'api',
      provider: p.name,
      units: r.usage.units,
      unitType: 'requests',
      costCents: r.usage.costCents,
      free: r.usage.free,
    })
    const objeto = await ctx.db.run((sql) =>
      guardarObjeto(sql, ctx.scope.projectId, {
        body: r.value.bytes,
        mimeType: r.value.mimeType,
        carpeta: 'audio',
        origin: 'generated',
      }),
    )
    // Un activo mantiene la muestra referenciada: la limpieza no debe borrarla como huérfana.
    await ctx.db.run((sql) =>
      sql.query(
        `insert into assets(project_id,kind,origin,path,filename,bytes,checksum,storage_key,status) values($1,'audio','generated',$2,$3,$4,$5,$2,'ready') on conflict(project_id,checksum) do nothing`,
        [
          ctx.scope.projectId,
          objeto.key,
          `Muestra de voz ${voz}`,
          objeto.bytes,
          Buffer.from(huellaDe(r.value.bytes), 'hex'),
        ],
      ),
    )
    return { objectKey: objeto.key, voz: String(voz) }
  }
}

export const ESTUDIO_WORKFLOW = parseWorkflowSpec({
  key: 'video.studio',
  version: 1,
  description: 'Prepara un vídeo por encargo, sin publicar',
  concurrency: { key: 'project', limit: 1 },
  steps: [
    { key: 'guion', uses: 'studio.script', timeoutS: 240, retries: 0 },
    {
      key: 'material',
      uses: 'library.stock',
      needs: ['guion'],
      with: { modo: 'guion' },
      timeoutS: 240,
      retries: 0,
    },
    { key: 'textos', uses: 'content.social', needs: ['guion'], timeoutS: 240, retries: 1 },
    {
      key: 'video',
      uses: 'video.plan_script',
      needs: ['guion', 'material'],
      timeoutS: 120,
      retries: 1,
    },
    {
      key: 'render',
      uses: 'video.render',
      needs: ['video'],
      lane: 'heavy',
      timeoutS: 900,
      retries: 1,
    },
    {
      key: 'revision',
      uses: 'studio.verify',
      needs: ['video', 'render'],
      lane: 'heavy',
      timeoutS: 150,
      retries: 0,
    },
  ],
})
export const MUESTRA_VOZ_WORKFLOW = parseWorkflowSpec({
  key: 'voice.preview',
  version: 1,
  description: 'Muestra breve de voz, sin publicar',
  steps: [{ key: 'voz', uses: 'studio.voice', timeoutS: 45, retries: 0 }],
})
