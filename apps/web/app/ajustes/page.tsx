import { Cabecera } from '../ui/piezas'
import { cupos, trabajosListos } from '../../lib/agrupar'
import { estadoSistema } from '../../lib/sistema'
import { systemStatus } from '../../lib/queries'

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
export default async function AjustesSistema() {
  const [estado, salud] = await Promise.all([estadoSistema(), systemStatus()])

  const activos = estado.proveedores.filter((p) => p.disponible)
  const faltan = estado.proveedores.filter((p) => !p.disponible)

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
        <div className={`kpi ${estado.pestilloDePago ? 'alerta' : ''}`}>
          <div className="n">{estado.pestilloDePago ? 'abierto' : 'cerrado'}</div>
          <div className="et">pestillo de gasto</div>
        </div>
        <div className="kpi">
          <div className="n">{estado.baseLocal ? 'local' : 'nube'}</div>
          <div className="et">base de datos</div>
        </div>
      </div>

      {!estado.pestilloDePago && (
        <div className="aviso ok">
          <b>Coste cero garantizado por código.</b>
          <p>
            ContentOS ignora cualquier proveedor de pago mientras el pestillo esté cerrado. Tener
            una clave configurada no basta para gastar: hay que abrirlo a mano poniendo{' '}
            <code>ALLOW_PAID_MODELS=true</code> en <code>.env.local</code>.
          </p>
        </div>
      )}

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
