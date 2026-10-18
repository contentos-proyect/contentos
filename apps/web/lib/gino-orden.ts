import 'server-only'
import { randomUUID } from 'node:crypto'
import { isRedirectError } from 'next/dist/client/components/redirect-error'
import { getURLFromRedirectError } from 'next/dist/client/components/redirect'
import {
  fechaLocalDeHoy,
  fichaDe,
  zonaHorariaValida,
  ZONA_HORARIA_POR_DEFECTO,
  type ProjectId,
} from '@contentos/core'
import {
  buscarFicha,
  detectaSecreto,
  enmascararSecretos,
  preguntaAbierta,
  entenderConModelo,
  necesitaConfirmacion,
  suficiente,
  sumarDias,
  VIDEO_WORKFLOW,
  type ContextoOrden,
  type Intencion,
  type Orden,
  type PasoOrden,
} from '@contentos/agents'
import { createRun, tick } from '@contentos/engine'
import {
  addSourceAction,
  deleteSourceAction,
  toggleResearchAction,
  toggleSourceAction,
} from '../app/actions'
import { analizarEnlaceAction } from '../app/acciones-enlaces'
import {
  añadirCarpetaAction,
  adaptarImagenAction,
  cancelarPublicacionAction,
  crearContenidoAction,
  decidirAction,
  decidirGuionAction,
  decidirIdeaAction,
  desconectarAction,
  encargateAction,
  generarImagenAction,
  guardarAjustesAction,
  guardarPresupuestoAction,
  pararTodoAction,
  pausarProyectoAction,
  planificarAction,
  programarAction,
  quitarCarpetaAction,
  reanudarProyectoAction,
  rotularImagenAction,
  sincronizarDriveAction,
} from '../app/acciones'
import type { Usuario } from './auth'
import { db, engineDeps, latido, modelRouter } from './engine'
import { guardarConfig, horizontePilotoValido, leerConfig, type ProjectConfig } from './config'
import { encenderPiloto } from './piloto'
import { responderLectura } from './gino'
import { consultaInformativa } from './gino-consulta'
import { encolarEstudio } from './estudio'
import { validarEncargoVideo } from '@contentos/agents'
import {
  avisos,
  estadoGeneral,
  findProjectBySlug,
  listProjects,
  ultimaImagenOriginal,
  ultimoGuionMontable,
  turnosGinoGlobales,
  type ProjectSummary,
} from './queries'

/**
 * GINO · ejecuta y recuerda.
 *
 * `packages/agents/src/gino/orden.ts` entiende la frase contra el catálogo
 * cerrado; esto es lo que pasa DESPUÉS: dónde vive la conversación
 * (`gino_turnos`, global — vive antes incluso de elegir proyecto), cuándo se
 * contesta al momento y cuándo hace falta la tarjeta «Hazlo / Cambiar /
 * Descartar», y cómo cada paso de una orden confirmada se convierte en la
 * MISMA llamada que ya haría un botón de la pantalla: se construye el
 * `FormData` que esa acción espera y se la llama desde aquí, para no tener
 * dos caminos —uno para el clic, otro para la frase— que un día digan cosas
 * distintas.
 */

// ---------------------------------------------------------------------------
// Tipos
// ---------------------------------------------------------------------------

export interface RespuestaGino {
  modo?: 'consulta'
  titular: string
  lineas: string[]
  enlace: { href: string; texto: string } | null
  /** Cuando GINO necesita saber de qué proyecto se habla. */
  proyectos?: { slug: string; name: string }[]
  /** El turno guardado como 'propuesta': lo necesita la tarjeta para confirmar o descartar. */
  turnoId?: string
  /** Los pasos de la propuesta, en español llano, para pintar la tarjeta. */
  pasos?: string[]
}

export interface PasoResultado {
  tipo: string
  ok: boolean
  motivo: string
}

interface TurnoFila {
  id: string
  user_id: string
  project_id: string | null
  pregunta: string
  respuesta: RespuestaGino
  orden: Orden | null
  estado: string
}

// ---------------------------------------------------------------------------
// Guardar y leer turnos
// ---------------------------------------------------------------------------

async function guardarTurno(campos: {
  usuario: Usuario
  proyectoId: ProjectId | null
  pregunta: string
  respuesta: RespuestaGino
  orden: Orden | null
  estado: 'respondido' | 'propuesta' | 'hecha' | 'fallida'
  resultado?: PasoResultado[]
}): Promise<string> {
  const database = await db()
  const fila = await database.withSystem((sql) =>
    sql.one<{ id: string }>(
      `insert into gino_turnos (user_id, project_id, pregunta, respuesta, orden, estado, resultado)
       values ($1,$2,$3,$4,$5,$6,$7)
       returning id`,
      [
        campos.usuario.id,
        campos.proyectoId,
        campos.pregunta.slice(0, 2000),
        JSON.stringify(campos.respuesta),
        campos.orden ? JSON.stringify(campos.orden) : null,
        campos.estado,
        campos.resultado ? JSON.stringify(campos.resultado) : null,
      ],
    ),
  )
  return fila.id
}

async function leerTurnoPropio(usuario: Usuario, turnoId: string): Promise<TurnoFila | null> {
  const database = await db()
  return database.withSystem((sql) =>
    sql.maybeOne<TurnoFila>(
      `select id, user_id, project_id, pregunta, respuesta, orden, estado
         from gino_turnos where id = $1 and user_id = $2`,
      [turnoId, usuario.id],
    ),
  )
}

/** Los últimos turnos, como contexto para «sí, y también a las 6». */
async function turnosPrevios(usuario: Usuario): Promise<ContextoOrden['turnosPrevios']> {
  const turnos = await turnosGinoGlobales(usuario.id, 6)
  return turnos.map((t) => ({
    pregunta: t.pregunta,
    respuesta: typeof t.respuesta['titular'] === 'string' ? t.respuesta['titular'] : '',
  }))
}

// ---------------------------------------------------------------------------
// Describir una orden en español llano, para la tarjeta
// ---------------------------------------------------------------------------

export function describirPaso(paso: PasoOrden): string {
  const ficha = buscarFicha(paso.tipo)
  const titulo = ficha?.titulo ?? paso.tipo
  switch (paso.tipo) {
    case 'crear_videos':
      return `Preparar vídeos sobre: ${(paso.args['temas'] as string[] | undefined)?.join('; ') ?? ''}. Vertical, 30 s objetivo, sin voz ni música, material propio. No publica`
    case 'crear_proyecto':
      return `Crear el proyecto «${String(paso.args['nombre'] ?? '')}»`
    case 'competidores':
      return `Guardar como competencia: ${(paso.args['cuentas'] as string[] | undefined)?.join(', ') ?? ''}`
    case 'referencias':
      return `Guardar como referencia: ${(paso.args['enlaces'] as string[] | undefined)?.join(', ') ?? ''}`
    case 'investigar':
      return 'Encender la investigación'
    case 'campana': {
      const dias = Number(paso.args['dias'] ?? 0)
      const horas = paso.args['horas'] as number[] | undefined
      return `Poner el piloto automático ${dias} día(s)${horas?.length ? `, publicando a las ${horas.join('h, ')}h` : ''}`
    }
    case 'conectar':
      return `Dar acceso a ${String(paso.args['plataforma'] ?? '')}`
    default:
      return titulo
  }
}

export interface CampanaDeArgs {
  dias: number
  horas: number[]
  piezasPorSemana: number | null
  plataformas: string[]
}

/** Los argumentos crudos del paso `campana`, validados. `null` si el número de días no vale. */
export function campanaDeArgs(args: Record<string, unknown>): CampanaDeArgs | null {
  const dias = Number(args['dias'] ?? 7)
  if (!horizontePilotoValido(dias)) return null
  return {
    dias,
    horas: (args['horas'] as number[] | undefined) ?? [],
    piezasPorSemana: typeof args['piezasPorSemana'] === 'number' ? args['piezasPorSemana'] : null,
    plataformas: (args['plataformas'] as string[] | undefined) ?? [],
  }
}

/** El día en que termina una campaña de `dias` días, empezando hoy en su zona. */
export function finDeCampana(dias: number, zona: string, ahora: Date = new Date()): string {
  return sumarDias(fechaLocalDeHoy(zona, ahora), dias)
}

/** El payload de cadencia que se mezcla en la programación 'plan'; `null` si no hay nada que cambiar. */
export function payloadDeCadencia(
  horas: number[],
  piezasPorSemana: number | null,
  plataformas: string[],
): { hours?: number[]; piecesPerWeek?: number; platforms?: string[] } | null {
  if (horas.length === 0 && piezasPorSemana === null && plataformas.length === 0) return null
  return {
    ...(horas.length > 0 ? { hours: horas } : {}),
    ...(piezasPorSemana !== null ? { piecesPerWeek: piezasPorSemana } : {}),
    ...(plataformas.length > 0 ? { platforms: plataformas } : {}),
  }
}

// ---------------------------------------------------------------------------
// Resolver el proyecto de la orden
// ---------------------------------------------------------------------------

export interface ResolucionProyecto {
  slug: string | null
  falta: 'crea_uno' | 'elige_uno' | null
  candidatos: { slug: string; name: string }[]
}

export function resolverProyecto(
  orden: Orden,
  proyectoActual: string | undefined,
  proyectos: { slug: string; name: string }[],
): ResolucionProyecto {
  if (orden.proyecto && 'nuevo' in orden.proyecto)
    return { slug: null, falta: null, candidatos: [] }
  if (orden.proyecto && 'existente' in orden.proyecto) {
    return { slug: orden.proyecto.existente, falta: null, candidatos: [] }
  }
  if (proyectoActual && proyectos.some((p) => p.slug === proyectoActual)) {
    return { slug: proyectoActual, falta: null, candidatos: [] }
  }
  // La orden no dice a qué proyecto se refiere. Si hay uno solo, es ese; con
  // varios, hay que preguntar; sin ninguno, hace falta crear uno primero — y
  // eso solo lo resuelve un paso 'crear_proyecto' que aquí no hay.
  if (proyectos.length === 1) return { slug: proyectos[0]!.slug, falta: null, candidatos: [] }
  if (proyectos.length === 0) return { slug: null, falta: 'crea_uno', candidatos: [] }
  return { slug: null, falta: 'elige_uno', candidatos: proyectos }
}

// ---------------------------------------------------------------------------
// Lectura: al momento, sin confirmar
// ---------------------------------------------------------------------------

/** El primer paso de lectura, convertido en la `Intencion` que espera `responderLectura`. */
function intencionDeLectura(paso: PasoOrden, porque: string): Intencion {
  return {
    habilidad: paso.tipo as Intencion['habilidad'],
    confianza: 1,
    ventana: { horas: 24, etiqueta: 'en las últimas 24 horas' },
    argumento: typeof paso.args['filtro'] === 'string' ? (paso.args['filtro'] as string) : null,
    porque,
  }
}

/** El rango que pide «el martes», «esta semana», «hoy»… en la zona del proyecto. */
export function rangoDeVentana(
  texto: string | undefined,
  zona: string,
  ahora: Date,
): { desde: Date; hasta: Date; etiqueta: string } {
  const t = (texto ?? '').toLowerCase()
  const hoy = fechaLocalDeHoy(zona, ahora)
  const inicioDe = (fechaLocal: string) => new Date(`${fechaLocal}T00:00:00`)
  if (/\besta semana\b/.test(t)) {
    return { desde: inicioDe(sumarDias(hoy, -6)), hasta: ahora, etiqueta: 'esta semana' }
  }
  if (/\beste mes\b/.test(t)) {
    return { desde: inicioDe(sumarDias(hoy, -29)), hasta: ahora, etiqueta: 'este mes' }
  }
  if (/\bayer\b/.test(t)) {
    const ayer = sumarDias(hoy, -1)
    return { desde: inicioDe(ayer), hasta: inicioDe(hoy), etiqueta: 'ayer' }
  }
  const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
  const nombrado = DIAS.find((d) => t.includes(d))
  if (nombrado) {
    // El más reciente de esos días, hoy incluido.
    let candidato = hoy
    for (let i = 0; i < 7; i++) {
      if (DIAS[new Date(`${candidato}T12:00:00Z`).getUTCDay()] === nombrado) break
      candidato = sumarDias(candidato, -1)
    }
    return {
      desde: inicioDe(candidato),
      hasta: inicioDe(sumarDias(candidato, 1)),
      etiqueta: `el ${nombrado}`,
    }
  }
  if (/\bhoy\b/.test(t)) return { desde: inicioDe(hoy), hasta: ahora, etiqueta: 'hoy' }
  // Por defecto, y para «entre X e Y» —que necesitaría dos fechas concretas
  // que la orden no siempre trae—: las últimas 24 horas, igual que el resto de GINO.
  return {
    desde: new Date(ahora.getTime() - 24 * 3600_000),
    hasta: ahora,
    etiqueta: 'en las últimas 24 horas',
  }
}

/** El historial de un proyecto: eventos y ejecuciones, con hora exacta en su zona. */
async function historialDeProyecto(
  proyecto: ProjectSummary,
  paso: PasoOrden,
): Promise<RespuestaGino> {
  const config = await leerConfig(proyecto.id)
  const zona = zonaHorariaValida(config.identity.zonaHoraria)
    ? config.identity.zonaHoraria
    : ZONA_HORARIA_POR_DEFECTO
  const ahora = new Date()
  const { desde, hasta, etiqueta } = rangoDeVentana(
    typeof paso.args['ventana'] === 'string' ? (paso.args['ventana'] as string) : undefined,
    zona,
    ahora,
  )

  const database = await db()
  const [eventos, runs] = await database.withProject(proyecto.id, async (sql) => {
    const e = await sql.query<{ at: string; kind: string; summary: string }>(
      `select at, kind, summary from events where at >= $1 and at < $2 order by at desc limit 40`,
      [desde, hasta],
    )
    const r = await sql.query<{ created_at: string; workflow_key: string; status: string }>(
      `select created_at, workflow_key, status from runs
        where created_at >= $1 and created_at < $2 order by created_at desc limit 20`,
      [desde, hasta],
    )
    return [e, r] as const
  })

  const fmt = new Intl.DateTimeFormat('es', {
    timeZone: zona,
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  const filas = [
    ...eventos.map((e) => ({ at: e.at, texto: e.summary })),
    ...runs.map((r) => ({ at: r.created_at, texto: `${r.workflow_key} · ${r.status}` })),
  ]
    .sort((a, b) => (a.at < b.at ? 1 : -1))
    .slice(0, 40)
    .map((f) => `${fmt.format(new Date(f.at))} · ${f.texto}`)

  return {
    titular: filas.length === 0 ? `Nada ${etiqueta}.` : `${filas.length} cosas ${etiqueta}.`,
    lineas: filas,
    enlace: null,
  }
}

/** Sin proyecto: qué hay, qué espera, qué falla, en todos los proyectos. */
async function resumenGlobal(): Promise<RespuestaGino> {
  const [listaAvisos, estado] = await Promise.all([avisos(), estadoGeneral()])
  const errores = listaAvisos.filter((a) => a.gravedad === 'error')
  const advertencias = listaAvisos.filter((a) => a.gravedad === 'warn')
  return {
    titular: estado.motivo,
    lineas: [
      errores.length > 0
        ? `${errores.length} cosas rotas: ${errores.map((a) => a.titulo).join(' · ')}`
        : 'Nada roto.',
      advertencias.length > 0
        ? `${advertencias.length} avisos: ${advertencias.map((a) => a.titulo).join(' · ')}`
        : 'Sin avisos pendientes.',
    ],
    enlace: { href: '/', texto: 'Ver el panel' },
  }
}

// ---------------------------------------------------------------------------
// Ejecutar un paso confirmado
// ---------------------------------------------------------------------------

/** El resultado de `crearProyectoCompleto`, sacado del `redirect()` con el que siempre termina. */
async function crearProyecto(
  paso: PasoOrden,
  actor: string,
): Promise<{ ok: boolean; motivo: string; slug: string | null }> {
  const { crearProyectoCompleto } = await import('../app/actions')
  const fd = new FormData()
  fd.set('name', String(paso.args['nombre'] ?? ''))
  if (typeof paso.args['descripcion'] === 'string') fd.set('description', paso.args['descripcion'])
  void actor
  try {
    await crearProyectoCompleto(fd)
    return { ok: false, motivo: 'no redirigió: no se pudo crear el proyecto', slug: null }
  } catch (err) {
    if (!isRedirectError(err)) {
      const motivo = err instanceof Error ? err.message : String(err)
      return { ok: false, motivo, slug: null }
    }
    const url = getURLFromRedirectError(err)
    const slug = /^\/projects\/([^/?]+)/.exec(url)?.[1] ?? null
    return slug
      ? { ok: true, motivo: `Proyecto «${paso.args['nombre']}» creado`, slug }
      : { ok: false, motivo: `no se pudo leer el proyecto creado de «${url}»`, slug: null }
  }
}

/**
 * Para TODOS los proyectos de golpe. Es de `ambito: 'global'`, igual que
 * `crear_proyecto`: no hace falta ningún proyecto resuelto para ejecutarlo, así
 * que se trata aparte en `ejecutarPasos` en vez de pasar por `ejecutarPaso`
 * —que exige uno—.
 */
async function pararTodo(paso: PasoOrden): Promise<{ ok: boolean; motivo: string }> {
  const fd = new FormData()
  const motivo = typeof paso.args['motivo'] === 'string' ? (paso.args['motivo'] as string) : ''
  if (motivo) fd.set('motivo', motivo)
  try {
    await pararTodoAction(fd)
    return { ok: true, motivo: 'Todos los proyectos en pausa' }
  } catch (err) {
    return { ok: false, motivo: err instanceof Error ? err.message : String(err) }
  }
}

/** Ejecuta los pasos de una orden en orden, y para en el primer fallo. */
async function ejecutarPasos(
  orden: Orden,
  proyectoSlugInicial: string | null,
  actor: string,
  encargoId?: string,
): Promise<PasoResultado[]> {
  const resultados: PasoResultado[] = []
  let slug = proyectoSlugInicial
  let proyecto: ProjectSummary | null = slug ? await findProjectBySlug(slug) : null

  for (const paso of orden.pasos) {
    if (paso.tipo === 'crear_proyecto') {
      const r = await crearProyecto(paso, actor)
      resultados.push({ tipo: paso.tipo, ok: r.ok, motivo: r.motivo })
      if (!r.ok) break
      slug = r.slug
      proyecto = slug ? await findProjectBySlug(slug) : null
      continue
    }

    if (paso.tipo === 'parar_todo') {
      const r = await pararTodo(paso)
      resultados.push({ tipo: paso.tipo, ok: r.ok, motivo: r.motivo })
      if (!r.ok) break
      continue
    }

    if (!proyecto) {
      resultados.push({ tipo: paso.tipo, ok: false, motivo: 'no sé de qué proyecto se trata' })
      break
    }

    const r = await ejecutarPaso(paso, proyecto, actor, encargoId)
    resultados.push(r)
    if (!r.ok) break
  }
  return resultados
}

// ---------------------------------------------------------------------------
// Resolver un id que la orden no trae
// ---------------------------------------------------------------------------

/**
 * Varios pasos del catálogo hablan de «esa fuente», «esa carpeta», «esa
 * aprobación»… sin decir un id —nadie escribe un UUID en una frase—. Cada
 * función de aquí abajo elige, con una consulta razonable, A QUÉ fila se
 * refiere: la más reciente que encaja, o la que el nombre de la frase señala.
 * Ninguna inventa un id: si no encuentra nada, quien llama decide el fallo.
 */

/** «Aprueba/aprueba/decidir_idea» sin decisión reconocida: sin sí ni no, no hay nada que hacer. */
export function decisionDe(valor: unknown): 'approved' | 'rejected' | null {
  return valor === 'aprobar' ? 'approved' : valor === 'rechazar' ? 'rejected' : null
}

/** La fuente cuyo nombre o URL se parece más a `nombre`, la más reciente si hay varias. */
async function resolverFuente(
  proyecto: ProjectSummary,
  nombre: string,
): Promise<{ id: string; etiqueta: string; enabled: boolean } | null> {
  const database = await db()
  return database.withProject(proyecto.id, (sql) =>
    sql.maybeOne<{ id: string; etiqueta: string; enabled: boolean }>(
      `select id, coalesce(label, uri) as etiqueta, enabled from sources
        where lower(coalesce(label, '')) like '%' || lower($1) || '%'
           or lower(uri) like '%' || lower($1) || '%'
        order by created_at desc limit 1`,
      [nombre],
    ),
  )
}

/** La carpeta de Drive cuyo id externo o nombre se parece más a `referencia`. */
async function resolverCarpeta(
  proyecto: ProjectSummary,
  referencia: string,
): Promise<{ id: string; etiqueta: string } | null> {
  const database = await db()
  return database.withProject(proyecto.id, (sql) =>
    sql.maybeOne<{ id: string; etiqueta: string }>(
      `select id, folder_name as etiqueta from drive_folders
        where folder_id = $1 or lower(folder_name) like '%' || lower($1) || '%'
        order by created_at desc limit 1`,
      [referencia],
    ),
  )
}

/** La publicación más reciente en alguno de `estados`: la que «esa publicación» señala sin más pistas. */
async function resolverPublicacion(
  proyecto: ProjectSummary,
  estados: string[],
): Promise<{ id: string; etiqueta: string } | null> {
  const database = await db()
  return database.withProject(proyecto.id, (sql) =>
    sql.maybeOne<{ id: string; etiqueta: string }>(
      `select id, title as etiqueta from publications
        where state = any($1::text[])
        order by created_at desc limit 1`,
      [estados],
    ),
  )
}

/** La aprobación pendiente más reciente del proyecto. */
async function resolverAprobacionPendiente(
  proyecto: ProjectSummary,
): Promise<{ id: string; etiqueta: string } | null> {
  const database = await db()
  return database.withProject(proyecto.id, (sql) =>
    sql.maybeOne<{ id: string; etiqueta: string }>(
      `select id, action as etiqueta from approvals
        where status = 'pending' order by requested_at desc limit 1`,
    ),
  )
}

/** La idea propuesta (sin decidir todavía) más reciente del proyecto. */
async function resolverIdeaPendiente(
  proyecto: ProjectSummary,
): Promise<{ id: string; etiqueta: string } | null> {
  const database = await db()
  return database.withProject(proyecto.id, (sql) =>
    sql.maybeOne<{ id: string; etiqueta: string }>(
      `select id, title as etiqueta from content_ideas
        where status = 'proposed' order by created_at desc limit 1`,
    ),
  )
}

/** El último guion en borrador del proyecto: el que «ese guion» señala sin más pistas. */
async function resolverGuionBorrador(
  proyecto: ProjectSummary,
): Promise<{ id: string; etiqueta: string } | null> {
  const database = await db()
  return database.withProject(proyecto.id, (sql) =>
    sql.maybeOne<{ id: string; etiqueta: string }>(
      `select id, hook as etiqueta from scripts
        where status = 'draft' order by created_at desc limit 1`,
    ),
  )
}

/**
 * El `FormData` que `guardarAjustesAction` necesita para no borrar nada: esa
 * acción no rellena con lo anterior lo que el formulario no manda —está
 * pensada para un formulario que siempre envía la ficha entera—, así que
 * cambiar UN campo desde GINO exige mandarlos TODOS, empezando por los que
 * ya había.
 */
export function fdConfigBase(proyecto: ProjectSummary, config: ProjectConfig): FormData {
  const fd = new FormData()
  fd.set('projectId', proyecto.id)
  fd.set('slug', proyecto.slug)
  fd.set('name', config.identity.name)
  fd.set('type', config.identity.type)
  fd.set('description', config.identity.description)
  fd.set('goals', config.identity.goals)
  fd.set('audience', config.identity.audience)
  fd.set('market', config.identity.market)
  fd.set('lang', config.identity.lang)
  fd.set('zonaHoraria', config.identity.zonaHoraria)
  fd.set('logoUrl', config.brand.logoUrl)
  fd.set('colors', config.brand.colors.join(', '))
  fd.set('visualStyle', config.brand.visualStyle)
  fd.set('tone', config.brand.tone)
  fd.set('topics', config.content.topics.join(', '))
  fd.set('bannedTopics', config.content.bannedTopics.join(', '))
  fd.set('references', config.content.references.join(', '))
  fd.set('forbidden', config.voice.forbidden.join(', '))
  fd.set('maxHookChars', String(config.voice.maxHookChars))
  for (const clave of ['READ', 'WRITE', 'PUBLISH']) {
    fd.set(`autonomy.${clave}`, String(config.autonomy[clave] ?? 0))
  }
  fd.set('piloto.horizonteDiasLibre', String(config.piloto.horizonteDias))
  return fd
}

async function ejecutarPaso(
  paso: PasoOrden,
  proyecto: ProjectSummary,
  actor: string,
  encargoId?: string,
): Promise<PasoResultado> {
  const fdBase = () => {
    const fd = new FormData()
    fd.set('projectId', proyecto.id)
    fd.set('slug', proyecto.slug)
    return fd
  }

  try {
    switch (paso.tipo) {
      case 'crear_videos': {
        const temas = paso.args['temas']
        if (
          !Array.isArray(temas) ||
          !temas.length ||
          temas.length > 5 ||
          temas.some((t) => typeof t !== 'string')
        )
          return {
            tipo: paso.tipo,
            ok: false,
            motivo: 'Indica de uno a cinco temas separados por punto y coma',
          }
        const encargos = temas.map((texto) =>
          validarEncargoVideo({
            texto,
            modo: 'tema',
            durationS: 30,
            estilo: 'claro',
            voz: false,
            subtitulos: false,
            musica: false,
            material: 'biblioteca',
            formato: '9:16',
            plataformas: [],
          }),
        )
        await encolarEstudio(await db(), proyecto.id, encargoId ?? randomUUID(), encargos)
        await tick(await engineDeps(), latido({ batch: 5, lanes: ['inline'], budgetMs: 20_000 }))
        return {
          tipo: paso.tipo,
          ok: true,
          motivo: `${encargos.length} vídeo(s) en cola. Sigue el avance en Crear vídeos; no se han publicado`,
        }
      }
      case 'competidores': {
        const cuentas = (paso.args['cuentas'] as string[] | undefined) ?? []
        const config = await leerConfig(proyecto.id)
        const references = [...new Set([...config.content.references, ...cuentas])]
        await guardarConfig(
          proyecto.id,
          { ...config, content: { ...config.content, references } },
          'competencia añadida por GINO',
          actor,
        )
        return {
          tipo: paso.tipo,
          ok: true,
          motivo: `${cuentas.length} cuenta(s) guardadas como competencia`,
        }
      }

      case 'referencias': {
        const enlaces = (paso.args['enlaces'] as string[] | undefined) ?? []
        for (const enlace of enlaces) {
          const fd = fdBase()
          fd.set('url', enlace)
          fd.set('purpose', 'referencia')
          await analizarEnlaceAction(fd)
        }
        return { tipo: paso.tipo, ok: true, motivo: `${enlaces.length} enlace(s) analizados` }
      }

      case 'investigar': {
        const fd = fdBase()
        fd.set('enable', 'true')
        fd.set('intervalMin', '180')
        await toggleResearchAction(fd)
        return { tipo: paso.tipo, ok: true, motivo: 'Investigación encendida' }
      }

      case 'campana': {
        const campana = campanaDeArgs(paso.args)
        if (!campana) {
          return { tipo: paso.tipo, ok: false, motivo: 'el número de días no es válido (1-180)' }
        }
        const { dias, horas, piezasPorSemana, plataformas } = campana

        const config = await leerConfig(proyecto.id)
        const zona = zonaHorariaValida(config.identity.zonaHoraria)
          ? config.identity.zonaHoraria
          : ZONA_HORARIA_POR_DEFECTO
        const finCampana = finDeCampana(dias, zona)

        await encenderPiloto(proyecto.id, actor, dias, finCampana)

        // La cadencia (horas, piezas, plataformas) no la lee `encenderPiloto`
        // —solo sabe de días—, así que se mezcla aparte en el payload de la
        // programación 'plan': `plan.draft` la lee de ahí antes que la fija
        // del workflow (packages/agents/src/plan/handlers.ts).
        const cadence = payloadDeCadencia(horas, piezasPorSemana, plataformas)
        if (cadence) {
          const database = await db()
          await database.withProject(proyecto.id, (sql) =>
            sql.query(`update schedules set payload = payload || $1::jsonb where key = 'plan'`, [
              JSON.stringify({ cadence }),
            ]),
          )
        }
        return {
          tipo: paso.tipo,
          ok: true,
          motivo: `Piloto encendido ${dias} día(s), hasta el ${finCampana}`,
        }
      }

      case 'conectar': {
        const plataforma = String(paso.args['plataforma'] ?? '')
        return {
          tipo: paso.tipo,
          ok: true,
          motivo: `Enlace: /api/oauth/${plataforma}/start?proyecto=${proyecto.slug}`,
        }
      }

      case 'imagen': {
        const prompt = String(paso.args['prompt'] ?? '').trim()
        if (!prompt) return { tipo: paso.tipo, ok: false, motivo: 'no sé qué dibujar' }
        const fd = fdBase()
        fd.set('prompt', prompt)
        await generarImagenAction(fd)
        return { tipo: paso.tipo, ok: true, motivo: `Imagen en marcha: «${prompt}»` }
      }

      case 'adaptar': {
        const imagen = await ultimaImagenOriginal(proyecto.id)
        if (!imagen) {
          return {
            tipo: paso.tipo,
            ok: false,
            motivo: 'no hay ninguna imagen en la biblioteca que se pueda adaptar',
          }
        }
        const formatos = (paso.args['formatos'] as string[] | undefined) ?? ['9:16']
        // La acción solo acepta un formato por llamada; la orden puede pedir
        // varios a la vez («adapta a cuadrado y a historia»), así que se llama
        // una vez por formato. El original nunca se toca, así que repetir no cuesta.
        for (const formato of formatos) {
          const fd = fdBase()
          fd.set('assetId', imagen.id)
          fd.set('formato', formato)
          await adaptarImagenAction(fd)
        }
        return { tipo: paso.tipo, ok: true, motivo: `Imagen adaptada a ${formatos.join(', ')}` }
      }

      case 'rotular': {
        const titular = String(paso.args['titular'] ?? '').trim()
        if (!titular) return { tipo: paso.tipo, ok: false, motivo: 'no sé qué titular poner' }
        // Sin imagen de fondo la tarjeta sale de solo texto: no es un fallo,
        // es el mismo comportamiento que ya tiene el botón de la biblioteca.
        const imagen = await ultimaImagenOriginal(proyecto.id)
        const fd = fdBase()
        if (imagen) fd.set('assetId', imagen.id)
        fd.set('titulo', titular)
        await rotularImagenAction(fd)
        return { tipo: paso.tipo, ok: true, motivo: `Titular en marcha: «${titular}»` }
      }

      case 'escribir': {
        await crearContenidoAction(fdBase())
        return { tipo: paso.tipo, ok: true, motivo: 'Contenido en marcha: ideas, guion y textos' }
      }

      case 'montar': {
        // No hay botón de producto para esto —solo lo pedía GINO hasta hoy—,
        // así que se repite aquí el mismo par «buscar guion, lanzar `video.cycle`»
        // que ya hacía `ejecutarGino` en `app/acciones.ts`: ese camino no es una
        // acción de servidor exportada, es el ciclo del motor directamente.
        const guion = await ultimoGuionMontable(proyecto.id)
        if (!guion) {
          return {
            tipo: paso.tipo,
            ok: false,
            motivo: 'no hay ningún guion escrito que se pueda montar',
          }
        }
        const database = await db()
        await createRun(database, {
          projectId: proyecto.id,
          spec: VIDEO_WORKFLOW,
          trigger: { type: 'manual', detail: { origin: 'gino' } },
          idempotencyKey: `orden:montar:${proyecto.id}:${Date.now()}`,
        })
        await tick(
          await engineDeps(),
          latido({ batch: 5, lanes: ['inline', 'heavy'], budgetMs: 25_000 }),
        )
        return {
          tipo: paso.tipo,
          ok: true,
          motivo: guion.yaMontado
            ? 'Ese guion ya tenía vídeo: se completa el formato que faltaba'
            : 'Vídeo en marcha, montando el último guion escrito',
        }
      }

      case 'planificar': {
        await planificarAction(fdBase())
        return { tipo: paso.tipo, ok: true, motivo: 'Plan de los próximos días trazado o revisado' }
      }

      case 'pausar': {
        const motivo =
          typeof paso.args['motivo'] === 'string' ? (paso.args['motivo'] as string) : ''
        const fd = fdBase()
        if (motivo) fd.set('motivo', motivo)
        await pausarProyectoAction(fd)
        return { tipo: paso.tipo, ok: true, motivo: 'Proyecto pausado' }
      }

      case 'reanudar': {
        await reanudarProyectoAction(fdBase())
        return { tipo: paso.tipo, ok: true, motivo: 'Proyecto reanudado, con un empujón inmediato' }
      }

      case 'encargarse': {
        await encargateAction(fdBase())
        return {
          tipo: paso.tipo,
          ok: true,
          motivo:
            'Piloto encendido: revisará el historial disponible y preparará el contenido. No cambia los permisos de publicación; sigue el progreso en Actividad',
        }
      }

      case 'ajustes': {
        const config = await leerConfig(proyecto.id)
        const fd = fdConfigBase(proyecto, config)
        const cambios: string[] = []
        if (typeof paso.args['tono'] === 'string') {
          fd.set('tone', paso.args['tono'] as string)
          cambios.push('el tono')
        }
        if (Array.isArray(paso.args['temasVetados'])) {
          fd.set('bannedTopics', (paso.args['temasVetados'] as string[]).join(', '))
          cambios.push('los temas vetados')
        }
        if (
          typeof paso.args['zonaHoraria'] === 'string' &&
          zonaHorariaValida(paso.args['zonaHoraria'] as string)
        ) {
          fd.set('zonaHoraria', paso.args['zonaHoraria'] as string)
          cambios.push('la zona horaria')
        }
        if (typeof paso.args['horizonteDias'] === 'number') {
          fd.set('piloto.horizonteDiasLibre', String(paso.args['horizonteDias']))
          cambios.push('el horizonte del piloto')
        }
        if (cambios.length === 0) {
          return { tipo: paso.tipo, ok: false, motivo: 'no dijiste qué ajuste cambiar' }
        }
        fd.set('motivo', 'cambio pedido por GINO')
        await guardarAjustesAction(fd)
        return { tipo: paso.tipo, ok: true, motivo: `Ajustes actualizados: ${cambios.join(', ')}` }
      }

      case 'presupuesto': {
        const limite = Number(paso.args['limiteEuros'])
        if (!Number.isFinite(limite)) {
          return { tipo: paso.tipo, ok: false, motivo: 'no sé qué límite poner' }
        }
        const fd = fdBase()
        fd.set('limitEuros', String(limite))
        await guardarPresupuestoAction(fd)
        return { tipo: paso.tipo, ok: true, motivo: `Presupuesto mensual fijado en ${limite} €` }
      }

      case 'crear_fuente': {
        const url = String(paso.args['url'] ?? '').trim()
        if (!url) return { tipo: paso.tipo, ok: false, motivo: 'no sé qué fuente añadir' }
        const fd = fdBase()
        fd.set('uri', url)
        await addSourceAction(fd)
        return { tipo: paso.tipo, ok: true, motivo: `Fuente añadida: ${url}` }
      }

      case 'activar_fuente': {
        const nombre = String(paso.args['nombre'] ?? '').trim()
        const encender = paso.args['encender'] === true
        if (!nombre) {
          return { tipo: paso.tipo, ok: false, motivo: 'no sé qué fuente encender o apagar' }
        }
        const fuente = await resolverFuente(proyecto, nombre)
        if (!fuente) {
          return {
            tipo: paso.tipo,
            ok: false,
            motivo: `no encuentro ninguna fuente parecida a «${nombre}»`,
          }
        }
        if (fuente.enabled === encender) {
          return {
            tipo: paso.tipo,
            ok: true,
            motivo: `«${fuente.etiqueta}» ya estaba ${encender ? 'encendida' : 'apagada'}`,
          }
        }
        const fd = fdBase()
        fd.set('sourceId', fuente.id)
        await toggleSourceAction(fd)
        return {
          tipo: paso.tipo,
          ok: true,
          motivo: `«${fuente.etiqueta}» ${encender ? 'encendida' : 'apagada'}`,
        }
      }

      case 'programar_publicacion': {
        const cuando = String(paso.args['cuando'] ?? '').trim()
        if (!cuando) return { tipo: paso.tipo, ok: false, motivo: 'no sé para cuándo programarla' }
        // Mismo estado que exige `programarAction`: solo lo que aún no salió.
        const publicacion = await resolverPublicacion(proyecto, ['planned', 'approved'])
        if (!publicacion) {
          return {
            tipo: paso.tipo,
            ok: false,
            motivo: 'no hay ninguna publicación preparada que reprogramar',
          }
        }
        const fd = fdBase()
        fd.set('publicationId', publicacion.id)
        fd.set('cuando', cuando)
        await programarAction(fd)
        return {
          tipo: paso.tipo,
          ok: true,
          motivo: `«${publicacion.etiqueta}» reprogramada a ${cuando}`,
        }
      }

      case 'sincronizar_drive': {
        await sincronizarDriveAction(fdBase())
        return { tipo: paso.tipo, ok: true, motivo: 'Drive sincronizado' }
      }

      case 'añadir_carpeta': {
        const folderId = String(paso.args['folderId'] ?? '').trim()
        if (!folderId) return { tipo: paso.tipo, ok: false, motivo: 'no sé qué carpeta añadir' }
        const fd = fdBase()
        fd.set('folderId', folderId)
        await añadirCarpetaAction(fd)
        return { tipo: paso.tipo, ok: true, motivo: 'Carpeta de Drive añadida' }
      }

      case 'analizar_enlace': {
        const url = String(paso.args['url'] ?? '').trim()
        if (!url) return { tipo: paso.tipo, ok: false, motivo: 'no sé qué enlace analizar' }
        const fd = fdBase()
        fd.set('url', url)
        fd.set('purpose', 'referencia')
        await analizarEnlaceAction(fd)
        return { tipo: paso.tipo, ok: true, motivo: `Enlace analizado: ${url}` }
      }

      case 'quitar_fuente': {
        const nombre = String(paso.args['nombre'] ?? '').trim()
        if (!nombre) return { tipo: paso.tipo, ok: false, motivo: 'no sé qué fuente quitar' }
        const fuente = await resolverFuente(proyecto, nombre)
        if (!fuente) {
          return {
            tipo: paso.tipo,
            ok: false,
            motivo: `no encuentro ninguna fuente parecida a «${nombre}»`,
          }
        }
        const fd = fdBase()
        fd.set('sourceId', fuente.id)
        await deleteSourceAction(fd)
        return { tipo: paso.tipo, ok: true, motivo: `Fuente «${fuente.etiqueta}» borrada` }
      }

      case 'quitar_carpeta': {
        const referencia = String(paso.args['folderId'] ?? '').trim()
        if (!referencia) return { tipo: paso.tipo, ok: false, motivo: 'no sé qué carpeta quitar' }
        const carpeta = await resolverCarpeta(proyecto, referencia)
        if (!carpeta) {
          return {
            tipo: paso.tipo,
            ok: false,
            motivo: `no encuentro ninguna carpeta parecida a «${referencia}»`,
          }
        }
        const fd = fdBase()
        fd.set('folderId', carpeta.id)
        await quitarCarpetaAction(fd)
        return { tipo: paso.tipo, ok: true, motivo: `Carpeta «${carpeta.etiqueta}» quitada` }
      }

      case 'desconectar': {
        const plataforma = String(paso.args['plataforma'] ?? '')
        if (!plataforma)
          return { tipo: paso.tipo, ok: false, motivo: 'no sé qué cuenta desconectar' }
        const fd = fdBase()
        fd.set('provider', plataforma)
        await desconectarAction(fd)
        return { tipo: paso.tipo, ok: true, motivo: `Cuenta de ${plataforma} desconectada` }
      }

      case 'decidir_aprobacion': {
        const decision = decisionDe(paso.args['decision'])
        if (!decision) return { tipo: paso.tipo, ok: false, motivo: 'no sé si aprobar o rechazar' }
        const aprobacion = await resolverAprobacionPendiente(proyecto)
        if (!aprobacion) {
          return { tipo: paso.tipo, ok: false, motivo: 'no hay ninguna aprobación pendiente' }
        }
        const fd = fdBase()
        fd.set('approvalId', aprobacion.id)
        fd.set('decision', decision)
        await decidirAction(fd)
        return {
          tipo: paso.tipo,
          ok: true,
          motivo: `Aprobación pendiente más reciente (${aprobacion.etiqueta}) ${decision === 'approved' ? 'aprobada' : 'rechazada'}`,
        }
      }

      case 'decidir_idea': {
        const decisionBruta = decisionDe(paso.args['decision'])
        if (!decisionBruta) {
          return { tipo: paso.tipo, ok: false, motivo: 'no sé si aprobar o rechazar' }
        }
        const idea = await resolverIdeaPendiente(proyecto)
        if (!idea) {
          return { tipo: paso.tipo, ok: false, motivo: 'no hay ninguna idea pendiente de decidir' }
        }
        const fd = fdBase()
        fd.set('ideaId', idea.id)
        fd.set('decision', decisionBruta)
        await decidirIdeaAction(fd)
        return {
          tipo: paso.tipo,
          ok: true,
          motivo: `Idea más reciente («${idea.etiqueta}») ${decisionBruta === 'approved' ? 'aprobada' : 'rechazada'}`,
        }
      }

      case 'decidir_guion': {
        const decisionBruta = decisionDe(paso.args['decision'])
        if (!decisionBruta) {
          return { tipo: paso.tipo, ok: false, motivo: 'no sé si aprobar o rechazar' }
        }
        const guion = await resolverGuionBorrador(proyecto)
        if (!guion) {
          return {
            tipo: paso.tipo,
            ok: false,
            motivo: 'no hay ningún guion en borrador que decidir',
          }
        }
        const fd = fdBase()
        fd.set('scriptId', guion.id)
        fd.set('decision', decisionBruta)
        await decidirGuionAction(fd)
        return {
          tipo: paso.tipo,
          ok: true,
          motivo: `Último guion en borrador («${guion.etiqueta}») ${decisionBruta === 'approved' ? 'aprobado' : 'rechazado'}`,
        }
      }

      case 'cancelar_publicacion': {
        const publicacion = await resolverPublicacion(proyecto, [
          'planned',
          'approved',
          'awaiting_approval',
        ])
        if (!publicacion) {
          return {
            tipo: paso.tipo,
            ok: false,
            motivo: 'no hay ningún envío pendiente que cancelar',
          }
        }
        const fd = fdBase()
        fd.set('publicationId', publicacion.id)
        await cancelarPublicacionAction(fd)
        return { tipo: paso.tipo, ok: true, motivo: `Envío «${publicacion.etiqueta}» cancelado` }
      }

      case 'nivel_publicar': {
        const nivel = Number(paso.args['nivel'])
        if (!Number.isFinite(nivel) || nivel < 0 || nivel > 3) {
          return { tipo: paso.tipo, ok: false, motivo: 'el nivel tiene que ser de 0 a 3' }
        }
        const config = await leerConfig(proyecto.id)
        const fd = fdConfigBase(proyecto, config)
        fd.set('autonomy.PUBLISH', String(nivel))
        fd.set('motivo', 'nivel de publicar cambiado por GINO')
        await guardarAjustesAction(fd)
        return { tipo: paso.tipo, ok: true, motivo: `Nivel de publicar puesto en ${nivel}` }
      }

      default:
        return { tipo: paso.tipo, ok: false, motivo: 'este paso todavía no está implementado' }
    }
  } catch (err) {
    return { tipo: paso.tipo, ok: false, motivo: err instanceof Error ? err.message : String(err) }
  }
}

/** El enlace directo de «conectar», sin ejecutar nada — para pintarlo en la tarjeta o en la respuesta. */
export function enlaceDeConectar(
  plataforma: string,
  slug: string | null,
): { href: string; texto: string } {
  if (slug)
    return {
      href: `/api/oauth/${plataforma}/start?proyecto=${slug}`,
      texto: `Conectar ${plataforma}`,
    }
  return { href: '/', texto: 'Elige el proyecto y ve a Conexiones' }
}

// ---------------------------------------------------------------------------
// hablar()
// ---------------------------------------------------------------------------

export async function hablar(
  usuario: Usuario,
  texto: string,
  proyectoActual?: string,
): Promise<RespuestaGino> {
  const original = texto.trim()
  if (!original) {
    return { titular: 'Dime algo y te escucho.', lineas: [], enlace: null }
  }

  const enmascarado = enmascararSecretos(original)

  if (detectaSecreto(original)) {
    const respuesta: RespuestaGino = {
      titular: 'No guardo contraseñas ni claves en el chat.',
      lineas: [
        'Lo que pegaste lo he ocultado antes de guardarlo.',
        'Si quieres dar acceso a una cuenta, usa el enlace directo de Conexiones: ahí el permiso lo da la propia plataforma.',
      ],
      enlace: proyectoActual
        ? { href: `/projects/${proyectoActual}/conexiones`, texto: 'Ir a Conexiones' }
        : null,
    }
    const proyecto = proyectoActual ? await findProjectBySlug(proyectoActual) : null
    await guardarTurno({
      usuario,
      proyectoId: proyecto?.id ?? null,
      pregunta: enmascarado,
      respuesta,
      orden: null,
      estado: 'respondido',
    })
    return respuesta
  }

  const proyectosResumen = await listProjects()
  if (preguntaAbierta(enmascarado))
    return consultaInformativa(usuario.id, enmascarado, proyectoActual ? { proyectoActual } : {})
  const proyectos = proyectosResumen.map((p) => ({ slug: p.slug, name: p.name }))
  const contexto: ContextoOrden = {
    proyectos,
    ...(proyectoActual ? { proyectoActual } : {}),
    turnosPrevios: await turnosPrevios(usuario),
  }

  let modelo = null
  try {
    modelo = await modelRouter()
  } catch {
    modelo = null
  }

  const orden = await entenderConModelo(enmascarado, contexto, modelo)
  if (!orden || orden.pasos.length === 0) {
    return consultaInformativa(usuario.id, enmascarado, proyectoActual ? { proyectoActual } : {})
  }

  // Un saludo no necesita proyecto: con varios proyectos, resolverProyecto()
  // pediría elegir uno antes de decir «hola», y eso es peor que no entender
  // nada. `responderLectura` ni siquiera mira `proyecto` en esta rama, así que
  // basta con el primero que haya (o ninguno, si de verdad no hay ninguno).
  if (orden.pasos.length === 1 && orden.pasos[0]!.tipo === 'saludo') {
    const cualquiera = proyectos[0] ? await findProjectBySlug(proyectos[0].slug) : null
    const respuesta: RespuestaGino = cualquiera
      ? await responderLectura(cualquiera, intencionDeLectura(orden.pasos[0]!, orden.porque))
      : {
          titular: 'Hola. Dime qué necesitas y te lo cuento con lo que hay en la base.',
          lineas: ['Cuando crees el primer proyecto, te doy ejemplos que ya funcionan.'],
          enlace: null,
        }
    await guardarTurno({
      usuario,
      proyectoId: cualquiera?.id ?? null,
      pregunta: enmascarado,
      respuesta,
      orden,
      estado: 'respondido',
    })
    return respuesta
  }

  const resolucion = resolverProyecto(orden, proyectoActual, proyectos)
  if (resolucion.falta === 'elige_uno') {
    const respuesta: RespuestaGino = {
      titular: '¿De qué proyecto hablamos?',
      lineas: ['Tengo varios y la frase no dice cuál.'],
      enlace: null,
      proyectos: resolucion.candidatos,
    }
    await guardarTurno({
      usuario,
      proyectoId: null,
      pregunta: enmascarado,
      respuesta,
      orden,
      estado: 'respondido',
    })
    return respuesta
  }
  if (resolucion.falta === 'crea_uno' && !orden.pasos.some((p) => p.tipo === 'crear_proyecto')) {
    const respuesta: RespuestaGino = {
      titular: 'Todavía no hay ningún proyecto.',
      lineas: ['Dime «vamos a hacer un nuevo proyecto para…» y lo creo.'],
      enlace: null,
    }
    await guardarTurno({
      usuario,
      proyectoId: null,
      pregunta: enmascarado,
      respuesta,
      orden,
      estado: 'respondido',
    })
    return respuesta
  }

  const proyecto = resolucion.slug ? await findProjectBySlug(resolucion.slug) : null

  if (orden.soloLectura) {
    const paso = orden.pasos[0]!
    let respuesta: RespuestaGino
    if (!proyecto) {
      respuesta = await resumenGlobal()
    } else if (paso.tipo === 'historial') {
      respuesta = await historialDeProyecto(proyecto, paso)
    } else {
      const intencion = intencionDeLectura(paso, orden.porque)
      if (!suficiente(intencion)) {
        respuesta = { titular: 'No te he entendido.', lineas: [], enlace: null }
      } else {
        const r = await responderLectura(proyecto, intencion)
        respuesta = { titular: r.titular, lineas: r.lineas, enlace: r.enlace }
      }
    }
    await guardarTurno({
      usuario,
      proyectoId: proyecto?.id ?? null,
      pregunta: enmascarado,
      respuesta,
      orden,
      estado: 'respondido',
    })
    return respuesta
  }

  // A partir de aquí, la orden cambia algo.
  if (necesitaConfirmacion(orden)) {
    const pasos = orden.pasos.map(describirPaso)
    const respuesta: RespuestaGino = {
      titular: '¿Lo hago?',
      lineas: pasos,
      enlace:
        orden.pasos.some((p) => p.tipo === 'crear_videos') && proyecto
          ? {
              href: `/projects/${proyecto.slug}/crear-videos`,
              texto: 'Cambiar las opciones en Crear vídeos',
            }
          : null,
      pasos,
    }
    const turnoId = await guardarTurno({
      usuario,
      proyectoId: proyecto?.id ?? null,
      pregunta: enmascarado,
      respuesta,
      orden,
      estado: 'propuesta',
    })
    return { ...respuesta, turnoId }
  }

  // Un solo paso reversible y sin confirmar: se ejecuta al momento. 'conectar'
  // nunca ejecuta nada — solo hay que devolver el enlace, aunque sea el único
  // paso de la orden.
  if (orden.pasos.length === 1 && orden.pasos[0]!.tipo === 'conectar') {
    const plataforma = String(orden.pasos[0]!.args['plataforma'] ?? '')
    const respuesta: RespuestaGino = {
      titular: `Aquí tienes el enlace para conectar ${plataforma}.`,
      lineas: ['GINO nunca recibe contraseñas: el permiso se lo das a la plataforma directamente.'],
      enlace: enlaceDeConectar(plataforma, proyecto?.slug ?? null),
    }
    await guardarTurno({
      usuario,
      proyectoId: proyecto?.id ?? null,
      pregunta: enmascarado,
      respuesta,
      orden,
      estado: 'respondido',
    })
    return respuesta
  }

  const resultados = await ejecutarPasos(orden, proyecto?.slug ?? null, `user:${usuario.email}`)
  const ok = resultados.every((r) => r.ok)
  const respuesta: RespuestaGino = {
    titular: ok ? 'Hecho.' : 'Algo falló a mitad.',
    lineas: resultados.map(
      (r) => `${r.ok ? '✓' : '✗'} ${describirPaso({ tipo: r.tipo, args: {} })}: ${r.motivo}`,
    ),
    enlace: proyecto ? { href: `/projects/${proyecto.slug}`, texto: 'Ver el proyecto' } : null,
  }
  await guardarTurno({
    usuario,
    proyectoId: proyecto?.id ?? null,
    pregunta: enmascarado,
    respuesta,
    orden,
    estado: ok ? 'hecha' : 'fallida',
    resultado: resultados,
  })
  return respuesta
}

// ---------------------------------------------------------------------------
// ejecutar(): confirmar una propuesta guardada
// ---------------------------------------------------------------------------

export interface ResultadoEjecucion {
  pasos: PasoResultado[]
  titular: string
}

export async function ejecutar(usuario: Usuario, turnoId: string): Promise<ResultadoEjecucion> {
  const turno = await leerTurnoPropio(usuario, turnoId)
  if (!turno) throw new Error('ese turno no existe, o no es tuyo')
  if (turno.estado !== 'propuesta') throw new Error('ese turno ya no está pendiente de confirmar')
  if (!turno.orden) throw new Error('ese turno no tiene ninguna orden que ejecutar')

  // Se reclama ANTES de ejecutar, en una sola sentencia: dos «Hazlo» seguidos
  // (un doble clic, una red lenta que reenvía) leían los dos «propuesta» y
  // ejecutaban la orden dos veces —dos proyectos iguales, dos campañas—. Solo
  // quien consigue pasarla de «propuesta» a «hecha» la ejecuta; si luego falla
  // un paso, abajo se corrige a «fallida».
  const database = await db()
  const reclamado = await database.withSystem((sql) =>
    sql.maybeOne<{ id: string }>(
      `update gino_turnos set estado = 'hecha'
        where id = $1 and user_id = $2 and estado = 'propuesta'
       returning id`,
      [turnoId, usuario.id],
    ),
  )
  if (!reclamado) throw new Error('ese turno ya se está ejecutando o ya se ejecutó')

  const slugInicial = turno.project_id ? await proyectoDeId(turno.project_id) : null

  // Un paso que lanza en vez de devolver su fallo no puede dejar el turno
  // marcado como «hecha»: se apunta como un paso fallido más, con su motivo.
  let resultados: PasoResultado[]
  try {
    resultados = await ejecutarPasos(turno.orden, slugInicial, `user:${usuario.email}`, turnoId)
  } catch (err) {
    resultados = [
      {
        tipo: turno.orden.pasos[0]?.tipo ?? 'orden',
        ok: false,
        motivo: err instanceof Error ? err.message.slice(0, 200) : String(err),
      },
    ]
  }
  const ok = resultados.every((r) => r.ok)

  await database.withSystem((sql) =>
    sql.query(`update gino_turnos set estado = $2, resultado = $3 where id = $1`, [
      turnoId,
      ok ? 'hecha' : 'fallida',
      JSON.stringify(resultados),
    ]),
  )

  return { pasos: resultados, titular: ok ? 'Hecho.' : 'Algo falló a mitad.' }
}

/** El proyecto guardado en el turno lo identifica su id, no su slug; hace falta el slug para las acciones. */
async function proyectoDeId(projectId: string): Promise<string | null> {
  const database = await db()
  const fila = await database.withSystem((sql) =>
    sql.maybeOne<{ slug: string }>(`select slug from projects where id = $1`, [projectId]),
  )
  return fila?.slug ?? null
}

/** Descarta una propuesta sin ejecutarla. */
export async function descartar(usuario: Usuario, turnoId: string): Promise<void> {
  const turno = await leerTurnoPropio(usuario, turnoId)
  if (!turno || turno.estado !== 'propuesta') return
  const database = await db()
  await database.withSystem((sql) =>
    sql.query(`update gino_turnos set estado = 'descartada' where id = $1`, [turnoId]),
  )
}

// Reexportado para quien construya la pantalla: la lista de proveedores y su
// clave de entorno exacta, para el enlace de Vercel cuando hace falta una
// clave de modelo en vez de un OAuth social (packages/core/src/providers.ts).
export { fichaDe }
export const VERCEL_ENV_URL =
  'https://vercel.com/contentos-proyect/contentos-web/settings/environment-variables'
