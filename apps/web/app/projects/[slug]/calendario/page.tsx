import { BotonEnviar } from '../../../ui/boton-enviar'
import Link from 'next/link'
import { Cabecera, hace } from '../../../ui/piezas'
import { Icon } from '../../../ui/icons'
import { AVISO_HORA, horaDelHueco } from '../../../../lib/formato'
import { cargarProyecto, type ParamsProyecto } from '../../../../lib/proyecto'
import { planProyecto, publicacionesProyecto, type HuecoPlan } from '../../../../lib/queries'
import {
  cancelarPublicacionAction,
  planificarAction,
  programarAction,
  sincronizarHistorialAction,
} from '../../../acciones'
import { etiquetaEstado } from '../../../../lib/etiquetas-ui'
import { randomUUID } from 'node:crypto'
import { fechaLocalDeHoy } from '@contentos/core'
import { leerConfig } from '../../../../lib/config'
import { datosEditorCalendario } from '../../../../lib/calendario-manual'
import { fechaParaFormulario } from '../../../../lib/fecha-publicacion-formato'
import { EditorCalendario } from './editor'

export const dynamic = 'force-dynamic'

/**
 * El calendario: el plan de los próximos treinta días, y la cola de salidas.
 *
 * Las dos cosas en la misma pantalla a propósito, y en este orden. El plan
 * responde «¿qué toca y por qué?» y la cola responde «¿qué sale hoy?». Separarlas
 * dejaría al plan sin sitio donde verse, que es la única forma de que un plan se
 * pueda discutir: aquí cada hueco enseña SU porqué, no el del plan entero.
 *
 * La parrilla y el editor manual se apoyan en los mismos datos que la agenda.
 * No es necesario ejecutar el plan ni generar un guion para subir una foto propia.
 *
 * Lo que YA está programado y lo que espera fecha se enseñan juntos, porque el
 * error que importa evitar es que algo se quede sin fecha sin que nadie lo vea.
 */

function claveDia(iso: string | null, zona: string): string {
  if (!iso) return 'sin-fecha'
  return fechaParaFormulario(iso, zona).slice(0, 10)
}

function tituloDia(clave: string, zona: string): string {
  if (clave === 'sin-fecha') return 'Sin fecha asignada'
  const d = new Date(`${clave}T12:00:00`)
  const hoy = fechaLocalDeHoy(zona)
  const manana = new Date(hoy + 'T12:00:00Z')
  manana.setUTCDate(manana.getUTCDate() + 1)
  if (clave === hoy) return 'Hoy'
  if (clave === manana.toISOString().slice(0, 10)) return 'Mañana'
  return d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })
}

/** El valor que espera un input datetime-local, en hora local. */
function paraInput(iso: string | null, zona: string): string {
  if (!iso) return ''
  return fechaParaFormulario(iso, zona)
}

/** Una fecha de calendario, sin tocar zonas horarias: `slot_on` es un día, no un instante. */
function diaLargo(fecha: string): string {
  return new Date(`${fecha}T12:00:00`).toLocaleDateString('es-ES', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  })
}

function rango(desde: string, hasta: string): string {
  const f = (s: string) =>
    new Date(`${s}T12:00:00`).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })
  return `${f(desde)} – ${f(hasta)}`
}

const MOVIBLE = new Set(['planned', 'approved', 'awaiting_approval'])

const FORMATO: Record<string, string> = {
  short: 'vertical',
  long: 'largo',
  carousel: 'carrusel',
  post: 'post',
}

/** Cada estado de un hueco, dicho de forma que se entienda qué falta. */
const ESTADO_HUECO: Record<string, { texto: string; clase: string }> = {
  planned: { texto: 'por preparar', clase: '' },
  ideated: { texto: 'idea lista', clase: '' },
  scripted: { texto: 'guion escrito', clase: 'ok' },
  // «En cola» y no «programado»: desde que el envío existe hasta que sale puede
  // estar esperando el visto bueno o esperando su hora, y el hueco no distingue
  // una cosa de la otra. Lo que las dos comparten —y lo único que hay que saber
  // mirando el calendario— es que la pieza ya no depende de que nadie la escriba.
  scheduled: { texto: 'en cola para salir', clase: 'ok' },
  published: { texto: 'publicado', clase: 'ok' },
  // «Descartado» y no «saltado»: este estado solo lo escribe una cosa —que la
  // pieza que ocupaba el hueco se canceló, casi siempre porque Alberto rechazó
  // su aprobación—. «Saltado» sonaba a que le tocó el turno y no pasó nada.
  skipped: { texto: 'descartado', clase: 'warn' },
  failed: { texto: 'falló', clase: 'err' },
}

const HECHO = new Set(['published', 'skipped'])

function Hueco({ h, slug }: { h: HuecoPlan; slug: string }) {
  const estado = ESTADO_HUECO[h.status] ?? { texto: h.status, clase: '' }
  return (
    <div className="card" style={{ marginBottom: 10 }}>
      <div className="between" style={{ marginBottom: 8, gap: 8 }}>
        <span className="tag">{h.platform}</span>
        <span className="tag">{FORMATO[h.format] ?? h.format}</span>
        <b className="agenda-titulo">{h.theme}</b>
        {/* La hora del plan es una recomendación, no una programación: el aviso
            de arriba lo explica una vez, y aquí basta con no decir «09:00» a
            secas, que es lo que se leía como «sale a las nueve». */}
        {h.hour !== null && <span className="mono">{horaDelHueco(h.hour)}</span>}
        <span className={`tag ${estado.clase}`}>{estado.texto}</span>
      </div>
      {/* El porqué es el motivo de que esta tabla exista. Va completo, no
          recortado: un porqué a medias no se puede discutir. */}
      <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
        {h.porque}
      </p>
      {h.note && (
        <p className="muted" style={{ margin: '6px 0 0', fontSize: 13 }}>
          {h.note}
        </p>
      )}
      {(h.moved_from || h.evidence.length > 0 || h.script_id || h.idea_id) && (
        <div
          className="muted"
          style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 8, fontSize: 12.5 }}
        >
          {h.moved_from && <span>movido del {diaLargo(h.moved_from)}</span>}
          {h.evidence.length > 0 && (
            <span>
              {h.evidence.length} {h.evidence.length === 1 ? 'hallazgo detrás' : 'hallazgos detrás'}
            </span>
          )}
          {h.script_id && (
            <Link href={`/projects/${slug}/contenido/guion/${h.script_id}`}>Ver el guion →</Link>
          )}
          {!h.script_id && h.idea_id && (
            <Link href={`/projects/${slug}/contenido/idea/${h.idea_id}`}>Ver la idea →</Link>
          )}
        </div>
      )}
    </div>
  )
}

export default async function Calendario({ params }: ParamsProyecto) {
  const { slug } = await params
  const { proyecto } = await cargarProyecto(slug)
  const [config, editor] = await Promise.all([
    leerConfig(proyecto.id),
    datosEditorCalendario(proyecto.id),
  ])
  const zona = config.identity.zonaHoraria
  const [{ publicaciones, canales }, { plan, huecos, versiones, hallazgos }] = await Promise.all([
    publicacionesProyecto(proyecto.id),
    planProyecto(proyecto.id),
  ])

  const pendientes = publicaciones.filter((p) => MOVIBLE.has(p.state))
  const salidas = publicaciones.filter((p) => !MOVIBLE.has(p.state))

  const porDia = new Map<string, typeof pendientes>()
  for (const p of pendientes) {
    const k = claveDia(p.scheduled_for, zona)
    porDia.set(k, [...(porDia.get(k) ?? []), p])
  }
  // Sin fecha va primero: es lo que hay que resolver.
  const dias = [...porDia.keys()].sort((a, b) =>
    a === 'sin-fecha' ? -1 : b === 'sin-fecha' ? 1 : a.localeCompare(b),
  )

  const hoy = fechaLocalDeHoy(zona)
  // Un hueco «pasado» es el que ya se resolvió o el que se quedó atrás. Los
  // fallidos de días pasados también caen aquí, pero con su etiqueta roja: un
  // fallo de hace dos semanas no debe empujar hacia abajo lo que toca hoy.
  const pasados = huecos.filter((h) => HECHO.has(h.status) || h.slot_on < hoy)
  const idsPasados = new Set(pasados.map((h) => h.id))
  const porVenir = huecos.filter((h) => !idsPasados.has(h.id))
  const huecosPorDia = new Map<string, HuecoPlan[]>()
  for (const h of porVenir) {
    huecosPorDia.set(h.slot_on, [...(huecosPorDia.get(h.slot_on) ?? []), h])
  }

  const cadencia = plan?.cadence?.piecesPerWeek
  const senales = plan?.adapted_because?.learnings ?? []

  const lanzar = (texto: string) => (
    <form action={planificarAction}>
      <input type="hidden" name="projectId" value={proyecto.id} />
      <input type="hidden" name="slug" value={slug} />
      <BotonEnviar className="ghost">{texto}</BotonEnviar>
    </form>
  )

  return (
    <main className="agenda">
      <Cabecera
        titulo="Calendario"
        migas={proyecto.name}
        lede="Elige un día, añade tu contenido y prepara su publicación. El plan automático sigue disponible debajo."
        acciones={plan ? lanzar('Adelantar lo siguiente') : null}
      />
      <EditorCalendario
        slug={slug}
        zona={zona}
        hoy={hoy}
        token={randomUUID()}
        canales={editor.canales}
        activos={editor.activos}
        publicaciones={publicaciones}
        enVivo={process.env['PUBLISH_LIVE'] === 'true'}
      />
      <details className="seccion card">
        <summary>Qué se publicó esta semana en tus cuentas</summary>
        <p className="muted">
          Historial textual leído por las API oficiales, hasta cincuenta piezas por cuenta. Incluye
          publicaciones hechas desde otras herramientas si la red y los permisos permiten leerlas.
          No equivale a analizar visualmente todas las imágenes.
        </p>
        <form action={sincronizarHistorialAction}>
          <input type="hidden" name="projectId" value={proyecto.id} />
          <input type="hidden" name="slug" value={slug} />
          <BotonEnviar className="ghost">Sincronizar historial</BotonEnviar>
        </form>
        {!editor.historial.length ? (
          <p>
            Aún no hay historial confirmado de los últimos siete días. No significa que no hayas
            publicado; revisa permisos y el resultado en Actividad.
          </p>
        ) : (
          <ul>
            {editor.historial.map((p, i) => (
              <li key={p.permalink + String(i)}>
                <a href={p.permalink} target="_blank" rel="noreferrer">
                  {p.title || 'Publicación sin título'}
                </a>
              </li>
            ))}
          </ul>
        )}
      </details>

      {canales === 0 && (
        <div className="aviso warn">
          <b>No hay ninguna cuenta conectada.</b>
          <p>
            Se puede planificar y programar igualmente, pero nada saldrá hasta que haya dónde
            publicar. <Link href={`/projects/${slug}/conexiones`}>Ver conexiones →</Link>
          </p>
        </div>
      )}

      {!plan ? (
        <div className="bloqueado">
          <div className="icono">
            <Icon name="calendario" size={30} />
          </div>
          <h2>Todavía no hay plan</h2>
          <p>
            Un plan reparte los próximos treinta días entre tus canales, le pone un tema a cada
            hueco y escribe <b>por qué</b> ese tema, ese canal y ese día. Después el sistema lo va
            adelantando solo, hueco a hueco.
          </p>
          {hallazgos === 0 ? (
            <p>
              No hay nada investigado todavía, así que los temas saldrían de lo que declaraste del
              proyecto y sin ningún hallazgo detrás. Se puede trazar igualmente, pero el plan será
              mejor después de la primera investigación.{' '}
              <Link href={`/projects/${slug}/investigacion`}>Ir a investigación →</Link>
            </p>
          ) : (
            <p className="muted">
              Hay {hallazgos} {hallazgos === 1 ? 'hallazgo' : 'hallazgos'} de los que tirar.
            </p>
          )}
          <div style={{ marginTop: 20 }}>{lanzar('Trazar treinta días')}</div>
        </div>
      ) : (
        <section className="seccion">
          <div className="card" style={{ marginBottom: 16 }}>
            <div className="between" style={{ marginBottom: 8, gap: 8 }}>
              <b className="agenda-titulo">{plan.objective}</b>
              <span className="tag">{rango(plan.starts_on, plan.ends_on)}</span>
              <span className={`tag ${versiones > 1 ? 'ok' : ''}`}>versión {plan.version}</span>
            </div>
            {plan.rationale && (
              <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
                {plan.rationale}
              </p>
            )}
            <p className="muted" style={{ margin: '8px 0 0', fontSize: 12.5 }}>
              {huecos.length} {huecos.length === 1 ? 'hueco' : 'huecos'}
              {cadencia ? ` · ${cadencia} por semana` : ''} · trazado {hace(plan.created_at)}
            </p>
            {/* Por qué el plan cambió. Sin esto, una versión 2 sería un plan
                distinto sin explicación, que es justo lo que no queremos. */}
            {senales.length > 0 && (
              <div className="aviso" style={{ marginTop: 12 }}>
                <b>
                  Esta versión la pidieron los números, no yo
                  {versiones > 1 ? ` (${versiones} versiones en total)` : ''}
                </b>
                <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                  {senales.map((l, i) => (
                    <li key={`${l.kind ?? 'senal'}-${i}`} style={{ fontSize: 13 }}>
                      {l.statement ?? l.kind}
                    </li>
                  ))}
                </ul>
                <p style={{ margin: '6px 0 0', fontSize: 13 }}>
                  <Link href={`/projects/${slug}/aprendizaje`}>Ver la evidencia →</Link>
                </p>
              </div>
            )}
          </div>

          {/* Una vez, y solo si hay horas que aclarar. El plan aconseja una hora
              por hueco, pero nada del motor la ejecuta: no existe columna con la
              zona horaria del proyecto ni nadie rellena el `scheduledFor` del
              envío. Callarlo dejaba una pantalla prometiendo salidas a su hora. */}
          {porVenir.some((h) => h.hour !== null) && (
            <p className="muted" style={{ margin: '0 0 12px', fontSize: 13 }}>
              {AVISO_HORA}
            </p>
          )}

          {porVenir.length === 0 ? (
            <p className="empty">
              No queda ningún hueco por delante: el plan llegó al final de su rango. Traza uno nuevo
              cuando quieras seguir.
            </p>
          ) : (
            [...huecosPorDia.entries()].map(([dia, lista]) => (
              <div key={dia} style={{ marginBottom: 18 }}>
                <h3 style={{ textTransform: 'capitalize', fontSize: 14, margin: '0 0 8px' }}>
                  {dia === hoy ? 'Hoy' : diaLargo(dia)}
                </h3>
                {lista.map((h) => (
                  <Hueco h={h} slug={slug} key={h.id} />
                ))}
              </div>
            ))
          )}

          {pasados.length > 0 && (
            <details style={{ marginTop: 8 }}>
              <summary className="muted" style={{ cursor: 'pointer', fontSize: 13.5 }}>
                {pasados.length} {pasados.length === 1 ? 'hueco ya pasado' : 'huecos ya pasados'}
              </summary>
              <div style={{ marginTop: 10 }}>
                {pasados.map((h) => (
                  <Hueco h={h} slug={slug} key={h.id} />
                ))}
              </div>
            </details>
          )}
        </section>
      )}

      <section className="seccion">
        <h2>En cola para salir</h2>
        {pendientes.length === 0 ? (
          <p className="empty">
            Nada en cola. Cuando un hueco del plan llegue a envío aparecerá aquí y podrás cambiarle
            la fecha antes de que salga.
          </p>
        ) : (
          dias.map((dia) => (
            <div key={dia} style={{ marginBottom: 18 }}>
              <h3 style={{ textTransform: 'capitalize', fontSize: 14, margin: '0 0 8px' }}>
                {tituloDia(dia, zona)}
                {dia === 'sin-fecha' && (
                  <span className="tag warn" style={{ marginLeft: 8 }}>
                    sale en cuanto se apruebe
                  </span>
                )}
              </h3>
              {porDia.get(dia)!.map((p) => (
                <div className="card" key={p.id} style={{ marginBottom: 10 }}>
                  <div className="between" style={{ marginBottom: 8 }}>
                    <span className="tag">{p.platform}</span>
                    <b className="agenda-titulo">{p.title}</b>
                    <span className={`tag ${p.state === 'awaiting_approval' ? 'warn' : ''}`}>
                      {etiquetaEstado(p.state)}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <form
                      action={programarAction}
                      style={{ display: 'flex', gap: 8, alignItems: 'center' }}
                    >
                      <input type="hidden" name="projectId" value={proyecto.id} />
                      <input type="hidden" name="slug" value={slug} />
                      <input type="hidden" name="publicationId" value={p.id} />
                      <input
                        type="datetime-local"
                        name="cuando"
                        defaultValue={paraInput(p.scheduled_for, zona)}
                        style={{
                          font: 'inherit',
                          fontSize: 13,
                          padding: '6px 8px',
                          borderRadius: 7,
                          border: '1px solid var(--border)',
                          background: 'var(--surface)',
                          color: 'var(--text)',
                        }}
                      />
                      <BotonEnviar className="ghost">Programar</BotonEnviar>
                    </form>
                    <form action={cancelarPublicacionAction}>
                      <input type="hidden" name="projectId" value={proyecto.id} />
                      <input type="hidden" name="slug" value={slug} />
                      <input type="hidden" name="publicationId" value={p.id} />
                      <BotonEnviar className="ghost peligro">Cancelar</BotonEnviar>
                    </form>
                  </div>
                </div>
              ))}
            </div>
          ))
        )}
      </section>

      {salidas.length > 0 && (
        <section className="seccion">
          <h2>Ya resuelto</h2>
          <div className="lista">
            {salidas.slice(0, 15).map((p) => (
              <div className="fila" key={p.id}>
                <span className="tag">{p.platform}</span>
                <div className="cuerpo">
                  <b>{p.title}</b>
                </div>
                <span className={`tag ${p.state === 'published' ? 'ok' : 'err'}`}>
                  {etiquetaEstado(p.state)}
                </span>
                <span className="cuando">{hace(p.published_at ?? p.created_at)}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </main>
  )
}
