import { BotonEnviar } from '../ui/boton-enviar'
import { Cabecera } from '../ui/piezas'
import { pararTodoAction, reanudarProyectoAction } from '../acciones'
import { desvincularTelegramAction } from '../acciones-telegram'
import { ConectarTelegram, ProbarTelegram } from './telegram'
import { exigirSesion } from '../../lib/auth'
import { db } from '../../lib/engine'
import { hace } from '../../lib/formato'
import { tokenTelegram } from '../../lib/telegram'
import { cupos, trabajosListos } from '../../lib/agrupar'
import { estadoSistema } from '../../lib/sistema'
import { listProjects, systemStatus } from '../../lib/queries'

export const dynamic = 'force-dynamic'

/**
 * Configuración del sistema.
 *
 * No hay formularios aquí, y es deliberado: las claves de API se ponen en el
 * fichero `.env.local` y no en una casilla de una página web. Meter una clave
 * por un formulario significa que viaja por la red y acaba en una base de
 * datos, y no hay ninguna razón para eso cuando el fichero está a un editor de
 * distancia.
 *
 * Lo que sí hace esta pantalla es decir exactamente QUÉ falta y DÓNDE
 * conseguirlo, que es la parte que de verdad cuesta averiguar.
 */
async function chatsDeTelegram(userId: string) {
  const database = await db()
  return database.withSystem((sql) =>
    sql.query<{ chat_id: string; username: string | null; linked_at: string }>(
      `select chat_id::text as chat_id, username, linked_at
         from telegram_chats where user_id = $1 order by linked_at`,
      [userId],
    ),
  )
}

export default async function AjustesSistema() {
  const usuario = await exigirSesion()
  const [estado, salud, proyectos, chats] = await Promise.all([
    estadoSistema(),
    systemStatus(),
    listProjects(),
    chatsDeTelegram(usuario.id),
  ])
  const telegramListo = tokenTelegram() !== null

  const activos = estado.proveedores.filter((p) => p.disponible)
  const faltan = estado.proveedores.filter((p) => !p.disponible)
  const trabajando = proyectos.filter((p) => p.status === 'active')
  const parados = proyectos.filter((p) => p.status === 'paused')

  return (
    <main>
      <Cabecera
        titulo="Configuración"
        lede="Qué tiene ContentOS conectado ahora mismo, cuánto está gastando y qué le falta."
      />

      <div className="kpis">
        <div className="kpi">
          <div className="n">{activos.length}</div>
          <div className="et">proveedores activos</div>
        </div>
        <div className="kpi">
          <div className="n">{activos.filter((p) => p.gratis).length}</div>
          <div className="et">de ellos gratuitos</div>
        </div>
        <div className={`kpi kpi-texto ${estado.pestilloDePago ? 'alerta' : ''}`}>
          <div className="n">{estado.pestilloDePago ? 'Permitidos' : 'Bloqueados'}</div>
          <div className="et">modelos de pago</div>
        </div>
        {/* El otro pestillo. Se enseña al lado del de gasto porque son la misma
            idea aplicada a las dos cosas que no se pueden deshacer solas: pagar
            y publicar. Y porque «tengo la cuenta conectada» no contesta si algo
            va a salir, que es lo que se viene a mirar aquí. */}
        <div className={`kpi kpi-texto ${estado.pestilloDePublicacion ? 'alerta' : ''}`}>
          <div className="n">{estado.pestilloDePublicacion ? 'Activada' : 'Desactivada'}</div>
          <div className="et">publicación real</div>
        </div>
        <div className="kpi">
          <div className="n">{estado.baseLocal ? 'local' : 'nube'}</div>
          <div className="et">base de datos</div>
        </div>
      </div>

      {!estado.pestilloDePago && (
        <div className="aviso ok">
          <b>Los modelos de pago están bloqueados.</b>
          <p>
            ContentOS ignora cualquier proveedor de pago mientras el pestillo esté cerrado. Tener
            una clave configurada no basta para gastar: hay que abrirlo a mano poniendo{' '}
            <code>ALLOW_PAID_MODELS=true</code> en <code>.env.local</code>.
          </p>
        </div>
      )}

      {estado.pestilloDePublicacion ? (
        <div className="aviso warn">
          <b>El envío real está encendido.</b>
          <p>
            Lo que se apruebe en la bandeja sale de verdad a la plataforma. Sigue haciendo falta que
            alguien apruebe cada envío —eso no se puede desactivar—, pero a partir de ahí ya no hay
            ensayo. Para volver al ensayo, quita <code>PUBLISH_LIVE</code> del entorno.
          </p>
        </div>
      ) : (
        <div className="aviso ok">
          <b>Nada sale a internet todavía.</b>
          <p>
            El circuito de publicación se recorre entero —preparar, pedir permiso, verificar cuenta,
            reconciliar— y se para justo antes de enviar. Tener una cuenta conectada no basta:
            encenderlo es poner <code>PUBLISH_LIVE=true</code> en el entorno, a mano y el día que
            puedas mirar el primer envío mientras ocurre.
          </p>
        </div>
      )}

      <section className="seccion">
        <h2>Avisos al móvil (Telegram)</h2>
        <p className="muted" style={{ margin: '0 0 12px', fontSize: 13.5 }}>
          Lo que necesite tu aprobación te llega a Telegram con el vídeo, el texto y la hora, y dos
          botones: <b>Aprobar</b> y <b>Rechazar</b>.
        </p>
        {!telegramListo && (
          <div className="aviso warn">
            <b>Falta el bot.</b>
            <p>
              Créalo con @BotFather en Telegram (<code>/newbot</code>) y pon su clave en Vercel como{' '}
              <code>TELEGRAM_BOT_TOKEN</code>. Nunca en un mensaje ni en una captura.
            </p>
          </div>
        )}
        {chats.length > 0 && (
          <div className="lista" style={{ marginBottom: 12 }}>
            {chats.map((c) => (
              <div className="fila" key={c.chat_id}>
                <div className="cuerpo">
                  <b>{c.username ? `@${c.username}` : 'Tu chat'}</b>
                  <p>vinculado {hace(c.linked_at)}</p>
                </div>
                <form action={desvincularTelegramAction}>
                  <input type="hidden" name="chatId" value={c.chat_id} />
                  <BotonEnviar className="ghost" confirmar="¿Dejar de avisar a este chat?">
                    Desvincular
                  </BotonEnviar>
                </form>
              </div>
            ))}
          </div>
        )}
        {telegramListo && (
          <div className="stack">
            <ConectarTelegram vinculado={chats.length > 0} />
            {chats.length > 0 && <ProbarTelegram />}
          </div>
        )}
      </section>

      <section className="seccion">
        <h2>Conectado</h2>
        {activos.length === 0 ? (
          <p className="empty">Nada conectado todavía.</p>
        ) : (
          <div className="lista">
            {activos.map((p) => {
              const topes = cupos(p)
              const parados = p.trabajos.filter((t) => !t.disponible)
              return (
                <div className="fila" key={p.id}>
                  <div className="cuerpo">
                    <b>{p.nombre}</b>
                    <p>
                      {trabajosListos(p).join(' · ')}
                      {parados
                        .map((t) => ` · ahora no: ${t.que}${t.motivo ? ` (${t.motivo})` : ''}`)
                        .join('')}
                    </p>
                  </div>
                  <span className={`tag ${p.gratis ? 'ok' : 'warn'}`}>
                    {p.gratis ? 'gratis' : 'de pago'}
                  </span>
                  {topes.map((c) => (
                    <span className="cuando" key={c.clave}>
                      {c.usadoHoy}/{c.limiteDiario} hoy
                      {topes.length > 1 ? ` · ${c.trabajos.join(', ')}` : ''}
                    </span>
                  ))}
                </div>
              )
            })}
          </div>
        )}
      </section>

      {faltan.length > 0 && (
        <section className="seccion">
          <h2>Sin conectar</h2>
          <p className="muted" style={{ margin: '0 0 12px', fontSize: 13.5 }}>
            Todo esto es gratuito y sin tarjeta. Las claves van en <code>.env.local</code>, en la
            raíz del proyecto.
          </p>
          <div className="lista">
            {faltan.map((p) => (
              <div className="fila" key={p.id}>
                <div className="cuerpo">
                  <b>{p.nombre}</b>
                  <p>
                    {p.trabajos.map((t) => t.que).join(' · ')}
                    {p.comoActivar ? ` · ${p.comoActivar}` : p.motivo ? ` · ${p.motivo}` : ''}
                  </p>
                </div>
                <span className="tag warn">te toca a ti</span>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="seccion">
        <h2>Qué falta por construir</h2>
        <p className="muted" style={{ margin: '0 0 12px', fontSize: 13.5 }}>
          Esto no es una lista de deseos: es lo que el sistema sabe que le falta. Sale del catálogo
          de proveedores, y una prueba impide que una capacidad se quede sin nadie detrás sin
          aparecer aquí.
        </p>
        <div className="lista">
          {estado.huecos.map((h) => (
            <div className="fila" key={h.que}>
              <div className="cuerpo">
                <b>{h.titulo}</b>
                <p>
                  {h.falta}
                  {h.bloqueadoPor ? ` Espera algo de fuera: ${h.bloqueadoPor}` : ''}
                </p>
              </div>
              <span className={`tag ${h.bloqueadoPor ? 'warn' : ''}`}>
                {h.bloqueadoPor ? 'te toca a ti' : 'por construir'}
              </span>
            </div>
          ))}
        </div>
      </section>

      <section className="seccion">
        <h2>Trabajo pesado</h2>
        <div className="card">
          <div className="between">
            <b>Quién sonda y monta los vídeos largos</b>
            <span className={`tag ${estado.carrilPesado.configurado ? 'ok' : 'warn'}`}>
              {estado.carrilPesado.configurado ? 'en la nube' : 'sin configurar'}
            </span>
          </div>
          <p className="muted" style={{ margin: '6px 0 0', fontSize: 13.5 }}>
            {estado.carrilPesado.motivo}. Sondar un vídeo o montar un render dura minutos y no cabe
            en una función serverless, así que ese trabajo lo hace GitHub Actions cuando hay cola.
            Sin configurar, el trabajo espera a que alguien lo drene con{' '}
            <code>npm run worker:heavy</code>.
          </p>
        </div>
      </section>

      <section className="seccion">
        <h2>Salud</h2>
        <div className="status">
          <span className={`pill ${salud.healthy ? 'ok' : 'warn'}`}>
            <span className="led" />
            latido&nbsp;
            <b>
              {salud.secondsSinceTick === null ? 'sin arrancar' : `hace ${salud.secondsSinceTick}s`}
            </b>
          </span>
          <span className="pill">
            en cola&nbsp;<b>{salud.queue.ready}</b>
          </span>
          <span className="pill">
            en curso&nbsp;<b>{salud.queue.running}</b>
          </span>
          <span className={`pill ${salud.queue.dead > 0 ? 'err' : ''}`}>
            atascados&nbsp;<b>{salud.queue.dead}</b>
          </span>
        </div>
      </section>

      {/* La parada de emergencia.
          Vive en la pantalla global porque es lo que se busca cuando no se sabe
          QUÉ proyecto está haciendo algo raro: tener que entrar en cada uno
          para pararlo es justo lo que no se quiere estar haciendo en ese
          momento. El motor lo respeta en los dos únicos sitios donde empieza
          trabajo —reclamar de la cola y disparar horarios—, así que no hay un
          tercer camino por el que algo siga saliendo. */}
      <section className="seccion">
        <h2>Parar el sistema</h2>
        <p className="muted" style={{ margin: '0 0 12px', fontSize: 13.5 }}>
          {trabajando.length === 0
            ? 'Ningún proyecto está trabajando ahora mismo.'
            : trabajando.length === 1
              ? 'Hay 1 proyecto trabajando.'
              : `Hay ${trabajando.length} proyectos trabajando.`}{' '}
          Parar no cancela nada: lo que esté a medias termina, lo encolado espera y los horarios no
          se reprograman. Al reanudar, cada ciclo vencido dispara una vez.
        </p>

        {trabajando.length > 0 && (
          <form action={pararTodoAction} className="card">
            <div className="between">
              <div>
                <b>Parar todo</b>
                <p className="muted" style={{ margin: '4px 0 0', fontSize: 13.5 }}>
                  {trabajando.length === 1
                    ? 'Para el proyecto que está trabajando'
                    : `Para los ${trabajando.length} proyectos que están trabajando`}{' '}
                  y deja como están los que ya estaban parados.
                </p>
              </div>
              <BotonEnviar
                className="ghost"
                confirmar={
                  trabajando.length === 1
                    ? 'Se va a parar 1 proyecto. No se cancela nada y puedes reanudarlo cuando quieras. ¿Sigo?'
                    : `Se van a parar ${trabajando.length} proyectos. No se cancela nada y puedes reanudarlos uno a uno. ¿Sigo?`
                }
              >
                Parar todo
              </BotonEnviar>
            </div>
            <div className="campo" style={{ margin: '14px 0 0', maxWidth: 420 }}>
              <label htmlFor="motivo-todo">Motivo</label>
              <input
                id="motivo-todo"
                name="motivo"
                type="text"
                placeholder="Por ejemplo: salió algo que no debía"
              />
              <p className="ayuda">Opcional. Queda en el registro de cada proyecto.</p>
            </div>
          </form>
        )}

        {parados.length > 0 && (
          <div className="lista" style={{ marginTop: trabajando.length > 0 ? 12 : 0 }}>
            {parados.map((p) => (
              <div className="fila" key={p.slug}>
                <div className="cuerpo">
                  <b>{p.name}</b>
                  <p>En pausa. Nada suyo se ejecuta hasta que lo reanudes.</p>
                </div>
                {/* Se reanuda de uno en uno a propósito: ver arriba. */}
                <form action={reanudarProyectoAction}>
                  <input type="hidden" name="projectId" value={p.id} />
                  <input type="hidden" name="slug" value={p.slug} />
                  <BotonEnviar className="ghost">Reanudar</BotonEnviar>
                </form>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="aviso" style={{ marginTop: 24 }}>
        <b>ContentOS es un sistema independiente.</b>
        <p>
          Convive con otros proyectos en el mismo ordenador, pero no depende de ninguno: tiene su
          propia base de datos, sus propias credenciales y su propio despliegue. Puede arrancar,
          probarse y desplegarse aunque todo lo demás esté apagado.
        </p>
      </div>
    </main>
  )
}
