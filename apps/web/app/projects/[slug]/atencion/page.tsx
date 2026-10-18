import { cargarProyecto, type ParamsProyecto } from '../../../../lib/proyecto'
import { db } from '../../../../lib/engine'
import { Cabecera, hace } from '../../../ui/piezas'
import { FormularioAtencion as Form } from './formulario'
import s from './page.module.css'
import { AprendizajeAtencion } from './aprendizaje'

export const dynamic = 'force-dynamic'
export default async function Atencion({ params }: ParamsProyecto) {
  const { slug } = await params
  const { proyecto: p } = await cargarProyecto(slug),
    base = await db()
  const datos = await base.withProject(p.id, async (sql) => ({
    cuentas: await sql.query<{
      id: string
      name: string
      phone_number_id: string
      status: string
      instructions: string
      mode: string
      ai_allowed: boolean
      learning_enabled: boolean
      last_webhook_at: string | null
    }>(
      `select id,name,phone_number_id,status,instructions,mode,ai_allowed,learning_enabled,last_webhook_at from messaging_accounts order by created_at`,
    ),
    faq: await sql.query<{ id: string; account_id: string; question: string; answer: string }>(
      `select id,account_id,question,answer from messaging_faq order by approved_at desc limit 200`,
    ),
    hilos: await sql.query<{
      id: string
      account_id: string
      customer_id: string
      human_takeover: boolean
      last_inbound_at: Date
    }>(
      `select id,account_id,customer_id,human_takeover,last_inbound_at from messaging_threads order by last_inbound_at desc nulls last limit 30`,
    ),
    mensajes: await sql.query<{
      id: string
      thread_id: string
      direction: string
      body: string
      state: string
      delivery_state: string | null
      created_at: Date
    }>(
      `select id,thread_id,direction,body,state,delivery_state,created_at from messaging_messages where thread_id in(select id from messaging_threads order by last_inbound_at desc nulls last limit 30) order by created_at desc limit 300`,
    ),
  }))
  const live = process.env['WHATSAPP_LIVE'] === 'true'
  return (
    <>
      <Cabecera
        titulo="Atención"
        lede="Cada negocio, sus conversaciones. Prepara respuestas y conserva el control de lo que se envía."
      />
      <div className="aviso">
        {live
          ? 'Envío habilitado: revisa el modo de cada asistente.'
          : 'WhatsApp en preparación: el envío real está apagado.'}{' '}
        La respuesta automática usa sólo coincidencias exactas aprobadas, máximo veinte envíos por
        número al día; lo demás pasa a una persona.
      </div>
      <div className={`${s.mesa} ${!datos.hilos.length ? s.preparacion : ''}`}>
        <section>
          <h2>Conversaciones</h2>
          {!datos.hilos.length && (
            <div className={s.vacio}>
              <h3>Tu bandeja está lista para recibir</h3>
              <p>
                Registra un número y verifica la conexión oficial de Meta. Las pruebas del panel de
                respuestas no contactan a nadie.
              </p>
            </div>
          )}
          {datos.hilos.map((t) => {
            const a = datos.cuentas.find((a) => a.id === t.account_id),
              mensajes = datos.mensajes
                .filter((m) => m.thread_id === t.id)
                .slice(0, 20)
                .reverse()
            return (
              <article className={s.hilo} key={t.id}>
                <h3>
                  {a?.name} <span className="muted">Cliente ···{t.customer_id.slice(-4)}</span>
                </h3>
                <p className="muted">
                  {t.human_takeover ? 'Atención humana' : 'Propuestas con respuestas aprobadas'}
                </p>
                {mensajes.map((m) => (
                  <div
                    className={`${s.mensaje} ${m.direction === 'out' ? s.salida : ''}`}
                    key={m.id}
                  >
                    <small>
                      {m.direction === 'in'
                        ? 'Cliente'
                        : m.state === 'draft'
                          ? 'Propuesta sin enviar'
                          : m.state === 'sent'
                            ? 'Aceptado por WhatsApp'
                            : m.state === 'unknown' || m.state === 'sending'
                              ? 'Envío sin confirmar; no repetir'
                              : m.state === 'superseded'
                                ? 'Propuesta sustituida'
                                : m.state === 'failed'
                                  ? 'Envío rechazado'
                                  : 'Respuesta'}
                    </small>
                    {m.delivery_state && (
                      <small>
                        {
                          (
                            {
                              sent: 'Enviado por Meta',
                              delivered: 'Entregado al dispositivo',
                              read: 'Leído',
                              failed: 'Meta notificó fallo de entrega',
                            } as Record<string, string>
                          )[m.delivery_state]
                        }
                      </small>
                    )}
                    <p>{m.body}</p>
                    {m.state === 'draft' && (
                      <Form
                        slug={p.slug}
                        tipo="enviar"
                        cuenta={t.account_id}
                        mensaje={m.id}
                        boton="Enviar esta respuesta"
                        desactivado={!live}
                      >
                        <label>
                          Revisar texto
                          <textarea
                            name="respuesta"
                            defaultValue={m.body}
                            maxLength={2000}
                            required
                          />
                        </label>
                      </Form>
                    )}
                  </div>
                ))}
                <details>
                  <summary>Redactar una respuesta propia</summary>
                  <Form
                    slug={p.slug}
                    tipo="borrador"
                    cuenta={t.account_id}
                    hilo={t.id}
                    boton="Guardar borrador"
                  >
                    <label>
                      Respuesta
                      <textarea name="respuesta" maxLength={2000} required />
                    </label>
                  </Form>
                </details>
                {!t.human_takeover && (
                  <Form
                    slug={p.slug}
                    tipo="humano"
                    cuenta={t.account_id}
                    hilo={t.id}
                    boton="Pasar a atención humana"
                  />
                )}
                {t.human_takeover && (
                  <Form
                    slug={p.slug}
                    tipo="reanudar"
                    cuenta={t.account_id}
                    hilo={t.id}
                    boton="Devolver al asistente"
                  />
                )}
              </article>
            )
          })}
        </section>
        <aside>
          <h2>Números y conocimiento</h2>
          {datos.cuentas.map((a) => (
            <details className={s.cuenta} key={a.id} open={datos.cuentas.length === 1}>
              <summary>
                <b>{a.name}</b>{' '}
                <span className="badge">
                  {a.status === 'verified' ? 'Número verificado' : 'Falta verificar'}
                </span>
              </summary>
              <p className="muted">
                Identificador de Meta: {a.phone_number_id}. Su memoria pertenece sólo a este número.
              </p>
              <p className="muted">
                {a.last_webhook_at
                  ? `Último aviso firmado de Meta: ${hace(a.last_webhook_at)}`
                  : 'Todavía no se ha recibido un aviso firmado de Meta para este número.'}
              </p>
              <Form
                slug={p.slug}
                tipo="verificar"
                cuenta={a.id}
                boton="Comprobar acceso con Meta"
              />
              <Form slug={p.slug} tipo="modo" cuenta={a.id} boton="Guardar modo del asistente">
                <label>
                  Reglas y tono
                  <textarea name="reglas" defaultValue={a.instructions} maxLength={4000} />
                </label>
                <label>
                  Asistente
                  <select name="modo" defaultValue={a.mode}>
                    <option value="off">Apagado</option>
                    <option value="suggest">Sólo propuestas</option>
                    <option value="faq_auto">Responder preguntas aprobadas automáticamente</option>
                  </select>
                </label>
                <label>
                  <input
                    type="checkbox"
                    name="consentimientoIA"
                    defaultChecked={a.ai_allowed}
                    style={{ width: 'auto' }}
                  />{' '}
                  Autorizo procesar el texto de estas conversaciones con los proveedores de IA
                  configurados para proponer respuestas. No se envían claves ni datos de otros
                  negocios.
                </label>
                <p className="muted">
                  Las propuestas de IA requieren revisión; nunca se envían automáticamente. No se
                  utilizan modelos de pago.
                </p>
                <label>
                  <input
                    type="checkbox"
                    name="aprendizajeContinuo"
                    defaultChecked={a.learning_enabled}
                    style={{ width: 'auto' }}
                  />{' '}
                  Proponer mejoras de memoria cada veinte respuestas humanas enviadas. Siempre las
                  reviso antes de aplicarlas.
                </label>
                <p className="muted">
                  Activar aquí no habilita el envío global. Puedes pausarlo en cualquier momento.
                </p>
              </Form>
              {a.instructions && <p className="muted">Reglas del asistente: {a.instructions}</p>}
              <AprendizajeAtencion base={base} proyecto={p.id} slug={p.slug} cuenta={a.id} />
              <h3>Respuestas aprobadas</h3>
              {datos.faq
                .filter((f) => f.account_id === a.id)
                .map((f) => (
                  <details key={f.id}>
                    <summary>{f.question}</summary>
                    <p>{f.answer}</p>
                  </details>
                ))}
              <Form slug={p.slug} tipo="faq" cuenta={a.id} boton="Guardar respuesta aprobada">
                <label>
                  Pregunta exacta
                  <input name="pregunta" maxLength={300} required />
                </label>
                <label>
                  Respuesta oficial
                  <textarea name="respuesta" maxLength={2000} required />
                </label>
              </Form>
              <h3>Probar sin enviar</h3>
              <Form slug={p.slug} tipo="probar" cuenta={a.id} boton="Comprobar respuesta">
                <label>
                  Mensaje de ejemplo
                  <input name="pregunta" maxLength={4000} required />
                </label>
              </Form>
            </details>
          ))}
          <details className={s.cuenta}>
            <summary>Añadir un número</summary>
            <p className="muted">
              Usa el identificador de número de la API oficial, no el teléfono escrito con +. No
              pegues claves aquí.
            </p>
            <Form slug={p.slug} tipo="cuenta" boton="Registrar sin activar envíos">
              <label>
                Nombre del negocio
                <input name="nombre" required maxLength={100} />
              </label>
              <label>
                Identificador del número en Meta
                <input name="numero" inputMode="numeric" pattern="[0-9]{5,30}" required />
              </label>
              <label>
                Reglas y tono del asistente
                <textarea name="reglas" maxLength={4000} />
              </label>
            </Form>
          </details>
          <p className="muted">
            Fuera de las 24 horas desde el último mensaje del cliente, el envío libre se bloquea. No
            se habilitan plantillas ni conversación libre automática. La IA sólo propone con el
            conocimiento de este negocio y necesita tu consentimiento.
          </p>
          <a href="https://developers.facebook.com/apps/" target="_blank" rel="noreferrer">
            Abrir Meta Developers
          </a>
        </aside>
      </div>
    </>
  )
}
