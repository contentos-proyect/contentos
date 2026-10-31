import { BotonEnviar } from '../../../ui/boton-enviar'
import Link from 'next/link'
import { Cabecera, hace } from '../../../ui/piezas'
import { Icon } from '../../../ui/icons'
import { IconoRed } from '../../../ui/icono-red'
import { cargarProyecto } from '../../../../lib/proyecto'
import {
  canalesProyecto,
  carpetasDrive,
  googleCaducado,
  ultimosAvisos,
} from '../../../../lib/queries'
import { conexionesDe, todosLosProveedores } from '../../../../lib/oauth'
import { variableConector } from '../../../../lib/conector'
import { estadoElevenLabs } from '../../../../lib/voz'
import {
  añadirCarpetaAction,
  conectarEnsayoAction,
  desconectarAction,
  guardarVozAction,
  quitarCarpetaAction,
  sincronizarDriveAction,
} from '../../../acciones'

export const dynamic = 'force-dynamic'

const MENSAJES: Record<string, { cls: string; texto: string }> = {
  'estado-invalido': {
    cls: 'err',
    texto:
      'La vuelta de la plataforma no coincidía con lo que se había mandado. No se ha conectado nada. Si acabas de intentarlo, vuelve a empezar: el permiso caduca a los diez minutos.',
  },
  rechazado: { cls: 'warn', texto: 'La autorización se canceló. No se ha guardado nada.' },
  'sin-codigo': { cls: 'err', texto: 'La plataforma no devolvió el código de autorización.' },
  'sin-token': { cls: 'err', texto: 'La plataforma no devolvió ningún token utilizable.' },
  'canje-fallido': { cls: 'err', texto: 'No se pudo canjear el código por un token.' },
  'proveedor-desconocido': { cls: 'err', texto: 'Ese proveedor no existe.' },
}

/**
 * Qué le pasa de verdad a una carpeta vigilada.
 *
 * La columna guarda `understand` / `ingest` / `ignore`, que son las palabras del
 * esquema, no las de nadie. Y `ignore` en verde junto a «revisada hace 2 h»
 * diría lo contrario de lo que ocurre: esa carpeta ni siquiera se mira, porque
 * el barrido la descarta en la consulta.
 */
const ESTADO: Record<string, { cls: string; texto: string }> = {
  understand: { cls: 'ok', texto: 'se procesa entero' },
  ingest: { cls: 'ok', texto: 'solo se registra' },
  ignore: { cls: '', texto: 'sin revisar' },
  pausada: { cls: '', texto: 'pausada' },
}

/**
 * Dónde puede trabajar este proyecto.
 *
 * El circuito de OAuth está entero: pedir permiso, volver comprobando el
 * estado, canjear el código, guardar el token cifrado y desconectar. Lo único
 * que falta de cada plataforma es que Alberto cree la app y pegue dos variables
 * en `.env.local`, y esta pantalla dice exactamente cuáles y dónde sacarlas.
 *
 * Cuando faltan, el botón no desaparece: se convierte en las instrucciones.
 * Un botón que no está deja al usuario sin saber qué hacer; uno que abre un
 * error de Google es peor.
 */
export default async function Conexiones({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { slug } = await params
  const sp = await searchParams
  const { proyecto, config } = await cargarProyecto(slug)

  const [canales, conectadas, carpetas, avisos, permisoCaducado] = await Promise.all([
    canalesProyecto(proyecto.id),
    conexionesDe(proyecto.id).catch(() => []),
    carpetasDrive(proyecto.id),
    ultimosAvisos(proyecto.id).catch(() => []),
    googleCaducado(proyecto.id).catch(() => false),
  ])
  // El tema de ntfy es la llave de los avisos: solo se enseña aquí, detrás del
  // inicio de sesión.
  const temaAvisos = process.env['AVISOS_NTFY_TOPIC']?.trim() || null

  const proveedores = todosLosProveedores()
  const porProveedor = new Map(conectadas.map((c) => [c.provider, c]))
  const ensayo = canales.find((c) => c.platform === 'dry-run')
  const google = porProveedor.get('google')

  const err = typeof sp['error'] === 'string' ? sp['error'] : null
  const ok = typeof sp['ok'] === 'string' ? sp['ok'] : null
  const detalle = typeof sp['detalle'] === 'string' ? sp['detalle'] : null
  const sinRefresco = sp['aviso'] === 'sin-refresco'
  const falta = typeof sp['falta'] === 'string' ? sp['falta'] : null
  const vozPremium = await estadoElevenLabs()
  const hayKek = Boolean(process.env['CONTENTOS_KEK'])
  // La cadena exacta, igual que en `buildPublishStack`: un «1» o un «yes» no
  // encienden nada, y aquí hay que decir lo mismo que hará el motor.
  const enVivo = process.env['PUBLISH_LIVE'] === 'true'

  return (
    <main className="conexiones">
      <Cabecera
        titulo="Conexiones"
        migas={proyecto.name}
        lede="Dónde puede publicar y de dónde puede leer este proyecto. Cada cuenta pertenece a este proyecto y solo a este."
      />

      {ok && (
        <div className="aviso ok">
          <b>Cuenta conectada.</b>
          <p>
            {sinRefresco
              ? 'Ojo: la plataforma no devolvió permiso de larga duración, así que el acceso caducará en una hora. Desconecta y vuelve a conectar aceptando el acceso permanente.'
              : 'El token se ha guardado cifrado y atado a este proyecto.'}
          </p>
        </div>
      )}

      {err && (
        <div className={`aviso ${MENSAJES[err]?.cls ?? 'err'}`}>
          <b>No se ha conectado.</b>
          <p>
            {MENSAJES[err]?.texto ?? err}
            {detalle && <span className="mono"> · {detalle}</span>}
          </p>
        </div>
      )}

      {falta && (
        <div className="aviso warn">
          <b>Esa plataforma todavía no tiene credenciales de aplicación.</b>
          <p>Abajo están los pasos exactos para conseguirlas. Son gratis.</p>
        </div>
      )}

      {!hayKek && (
        <div className="aviso warn">
          <b>Falta la clave maestra.</b>
          <p>
            Sin <code>CONTENTOS_KEK</code> no se puede guardar ninguna credencial: dejarlas en claro
            «de momento» es exactamente cómo se filtran. Genérala con{' '}
            <code>
              node -e
              "console.log(require(&apos;crypto&apos;).randomBytes(32).toString(&apos;hex&apos;))"
            </code>{' '}
            y ponla en <code>.env.local</code>. Guárdala también en tu gestor de contraseñas: si se
            pierde, hay que reconectar todas las cuentas.
          </p>
        </div>
      )}

      {google && !enVivo && (
        <div className="aviso">
          <b>Cuenta conectada. Publicación real desactivada.</b>
          <p>
            Puedes preparar y aprobar contenido en modo ensayo: todavía no se envía a tus redes.
            Conectar una cuenta no autoriza a publicar. Cuando decidas hacer la primera prueba real,
            configura <code>PUBLISH_LIVE=true</code> en el entorno y vuelve a arrancar. Hazlo el día
            que puedas mirar el primer envío mientras ocurre.
          </p>
        </div>
      )}

      <section className="seccion">
        <h2>Cuentas</h2>
        {proveedores.map((p) => {
          const conectada = porProveedor.get(p.proveedor.clave)
          const caducada = Boolean(conectada) && p.proveedor.clave === 'google' && permisoCaducado
          return (
            <div className="card" key={p.proveedor.clave} style={{ marginBottom: 10 }}>
              <div className="between" style={{ alignItems: 'flex-start' }}>
                <IconoRed proveedor={p.proveedor.clave} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="between">
                    <b>{p.proveedor.nombre}</b>
                    {caducada ? (
                      <span className="tag err">permiso caducado</span>
                    ) : conectada ? (
                      <span className="tag ok">conectada</span>
                    ) : p.configurado ? (
                      <span className="tag">listo para conectar</span>
                    ) : (
                      <span className="tag warn">configuración pendiente</span>
                    )}
                  </div>

                  {caducada ? (
                    <p className="muted" style={{ margin: '6px 0 0', fontSize: 13.5 }}>
                      Google retiró el permiso y YouTube y Drive están parados. Vuelve a conectar
                      con la misma cuenta.
                    </p>
                  ) : conectada ? (
                    <p className="muted mono" style={{ margin: '6px 0 0', fontSize: 12 }}>
                      desde {hace(conectada.createdAt)}
                      {conectada.expiresAt ? ` · caduca ${hace(conectada.expiresAt)}` : ''}
                      {conectada.scopes.length > 0 ? ` · ${conectada.scopes.length} permisos` : ''}
                    </p>
                  ) : !p.configurado ? (
                    <details className="conexion-guia">
                      <summary>Ver pasos de configuración</summary>
                      <ol
                        style={{
                          margin: '10px 0 0',
                          paddingLeft: 18,
                          fontSize: 13,
                          color: 'var(--muted)',
                        }}
                      >
                        {p.pasos.map((s) => (
                          <li key={s} style={{ marginBottom: 3 }}>
                            {s}
                          </li>
                        ))}
                      </ol>
                    </details>
                  ) : (
                    <p className="muted" style={{ margin: '6px 0 0', fontSize: 13.5 }}>
                      Te llevará a {p.proveedor.nombre} para que autorices. El token se guarda
                      cifrado y solo sirve en este proyecto.
                    </p>
                  )}
                </div>

                <div style={{ flex: 'none', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {/* El permiso de publicar tiene su propio botón: si la app no lo
                      tiene añadido, pedirlo rompe el diálogo entero. */}
                  {p.configurado &&
                    hayKek &&
                    (p.proveedor.publicar ?? []).length > 0 &&
                    !(p.proveedor.publicar ?? []).every((s) => conectada?.scopes.includes(s)) && (
                      <a
                        className={conectada ? 'ghost principal' : 'ghost'}
                        href={`/api/oauth/${p.proveedor.clave}/start?proyecto=${slug}&permiso=publicar`}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          padding: '7px 14px',
                        }}
                      >
                        {conectada
                          ? 'Dar permiso para publicar'
                          : 'Conectar con permiso para publicar'}
                      </a>
                    )}
                  {caducada && hayKek && (
                    <a
                      className="ghost principal"
                      href={`/api/oauth/${p.proveedor.clave}/start?proyecto=${slug}`}
                      style={{ display: 'inline-flex', alignItems: 'center', padding: '7px 14px' }}
                    >
                      Volver a conectar
                    </a>
                  )}
                  {conectada ? (
                    <form action={desconectarAction}>
                      <input type="hidden" name="projectId" value={proyecto.id} />
                      <input type="hidden" name="slug" value={slug} />
                      <input type="hidden" name="provider" value={p.proveedor.clave} />
                      <BotonEnviar className="ghost peligro">Desconectar</BotonEnviar>
                    </form>
                  ) : (
                    p.configurado &&
                    hayKek && (
                      <a
                        className="ghost principal"
                        href={`/api/oauth/${p.proveedor.clave}/start?proyecto=${slug}`}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          padding: '7px 14px',
                        }}
                      >
                        Conectar
                      </a>
                    )
                  )}
                </div>
              </div>
            </div>
          )
        })}
      </section>

      <section className="seccion">
        <h2>Google Drive</h2>
        {!google ? (
          <div className="card">
            <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
              Apunta una carpeta de Drive a este proyecto y, cuando aparezca un archivo nuevo,
              ContentOS lo detecta y arranca el trabajo solo. Necesita la misma cuenta de Google que
              YouTube — conecta arriba y vuelve aquí.
            </p>
          </div>
        ) : (
          <>
            <form action={añadirCarpetaAction} className="card" style={{ marginBottom: 10 }}>
              <input type="hidden" name="projectId" value={proyecto.id} />
              <input type="hidden" name="slug" value={slug} />
              <div className="campo-doble">
                <div className="campo">
                  <label htmlFor="folderId">Identificador de la carpeta</label>
                  <input id="folderId" name="folderId" type="text" placeholder="1a2B3c..." />
                  <p className="ayuda">
                    Está en la dirección de la carpeta en Drive, después de <code>/folders/</code>.
                  </p>
                </div>
                <div className="campo">
                  <label htmlFor="folderName">Cómo llamarla aquí</label>
                  <input id="folderName" name="folderName" type="text" placeholder="Contenido" />
                </div>
              </div>
              <div className="campo">
                <label htmlFor="onNew">Qué hacer con lo que aparezca</label>
                <select id="onNew" name="onNew" defaultValue="understand">
                  <option value="understand">Procesarlo entero: transcribir y entender</option>
                  <option value="ingest">Solo registrarlo en la biblioteca</option>
                  <option value="ignore">Nada por ahora</option>
                </select>
              </div>
              <BotonEnviar className="ghost">Vigilar esta carpeta</BotonEnviar>
            </form>

            {carpetas.length > 0 && (
              <>
                <div className="between" style={{ marginBottom: 4 }}>
                  <span className="muted" style={{ fontSize: 13 }}>
                    {carpetas.length === 1
                      ? '1 carpeta vigilada'
                      : `${carpetas.length} carpetas vigiladas`}
                    . Se revisan solas cada pocas horas.
                  </span>
                  <form action={sincronizarDriveAction}>
                    <input type="hidden" name="projectId" value={proyecto.id} />
                    <input type="hidden" name="slug" value={slug} />
                    <BotonEnviar className="ghost">Sincronizar ahora</BotonEnviar>
                  </form>
                </div>

                <div className="lista">
                  {carpetas.map((c) => {
                    const estado = ESTADO[c.enabled ? c.on_new : 'pausada'] ?? ESTADO['pausada']!
                    return (
                      <div className="fila" key={c.id}>
                        <span style={{ color: 'var(--muted)' }}>
                          <Icon name="nube" size={16} />
                        </span>
                        <div className="cuerpo">
                          <b>{c.folder_name}</b>
                          <p className="mono">
                            {c.folder_id} ·{' '}
                            {c.last_sync_at
                              ? `revisada ${hace(c.last_sync_at)}`
                              : 'sin revisar aún'}
                          </p>
                          {c.last_error?.motivo && (
                            <p style={{ color: 'var(--err)' }}>
                              Última revisión fallida: {c.last_error.motivo}
                            </p>
                          )}
                        </div>
                        <span className={`tag ${estado.cls}`}>{estado.texto}</span>
                        <form action={quitarCarpetaAction}>
                          <input type="hidden" name="projectId" value={proyecto.id} />
                          <input type="hidden" name="slug" value={slug} />
                          <input type="hidden" name="folderId" value={c.id} />
                          <BotonEnviar className="ghost peligro">Quitar</BotonEnviar>
                        </form>
                      </div>
                    )
                  })}
                </div>
              </>
            )}
          </>
        )}
      </section>

      <section className="seccion">
        <h2>Voz de los vídeos</h2>
        <div className="card">
          <div className="between">
            <b>ElevenLabs</b>
            {vozPremium.estado === 'ok' && vozPremium.activa ? (
              <span className="tag ok">conectada</span>
            ) : vozPremium.estado === 'ok' ? (
              <span className="tag warn">clave lista, falta activarla</span>
            ) : vozPremium.estado === 'error' ? (
              <span className="tag err">no responde</span>
            ) : (
              <span className="tag warn">te toca a ti</span>
            )}
          </div>

          {vozPremium.estado === 'sin-clave' && (
            <>
              <p className="muted" style={{ fontSize: 13.5 }}>
                Hoy los vídeos usan la voz gratuita de Cloudflare. Para usar tu plan de ElevenLabs:
              </p>
              <ol style={{ paddingLeft: 18, fontSize: 13, color: 'var(--muted)' }}>
                <li>
                  Crea una clave en{' '}
                  <a href="https://elevenlabs.io/app/settings/api-keys">ElevenLabs → API Keys</a>{' '}
                  con permiso para texto a voz, leer voces y leer tu cuenta.
                </li>
                <li>
                  Guárdala en Vercel con el nombre <code>ELEVENLABS_API_KEY</code>, y vuelve a
                  desplegar. No la pegues en el chat.
                </li>
              </ol>
            </>
          )}

          {vozPremium.estado === 'error' && (
            <p className="muted" style={{ fontSize: 13.5 }}>
              {vozPremium.motivo} Mientras tanto, los vídeos siguen con la voz gratuita.
            </p>
          )}

          {vozPremium.estado === 'ok' && (
            <>
              {vozPremium.creditos ? (
                <p className="muted mono" style={{ fontSize: 12 }}>
                  {vozPremium.creditos.plan ? `plan ${vozPremium.creditos.plan} · ` : ''}
                  {vozPremium.creditos.usados.toLocaleString('es')} de{' '}
                  {vozPremium.creditos.limite.toLocaleString('es')} créditos usados
                  {vozPremium.creditos.renuevaEl
                    ? ` · se renuevan el ${new Date(vozPremium.creditos.renuevaEl).toLocaleDateString('es-ES', { day: 'numeric', month: 'long' })}`
                    : ''}
                </p>
              ) : (
                <p className="muted" style={{ fontSize: 13 }}>
                  La clave no tiene permiso para leer tu cuenta, así que no puedo enseñar tus
                  créditos. La voz funciona igual.
                </p>
              )}
              {!vozPremium.activa && (
                <p className="muted" style={{ fontSize: 13.5 }}>
                  Falta <code>ALLOW_PAID_VOICE=true</code> en Vercel: sin eso no se gasta nada.
                </p>
              )}
              <form action={guardarVozAction} style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                <input type="hidden" name="projectId" value={proyecto.id} />
                <input type="hidden" name="slug" value={slug} />
                <select
                  name="voz"
                  aria-label="Voz de los vídeos"
                  defaultValue={typeof config.video?.voz === 'string' ? config.video.voz : ''}
                >
                  <option value="">Automática</option>
                  {vozPremium.voces.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.nombre}
                      {v.enEspanol ? ' · español' : ''}
                    </option>
                  ))}
                </select>
                <BotonEnviar className="ghost">Guardar voz</BotonEnviar>
              </form>
              <p className="muted" style={{ fontSize: 13 }}>
                Puedes escucharlas en{' '}
                <Link href={`/projects/${slug}/crear-videos`}>Crear vídeos</Link>. Si se acaban los
                créditos, el vídeo sale con la voz gratuita y te aviso.
              </p>
            </>
          )}
        </div>
      </section>

      <section className="seccion">
        <h2>Avisos al móvil</h2>
        <div className="card">
          {temaAvisos ? (
            <p style={{ margin: 0, fontSize: 13.5 }}>
              Instala la app gratuita <b>ntfy</b> (Android o iPhone) y abre este enlace desde el
              móvil para suscribirte:{' '}
              <a href={`https://ntfy.sh/${temaAvisos}`} className="mono">
                ntfy.sh/{temaAvisos}
              </a>
              . Te llega un aviso cuando algo falla o un permiso está a punto de caducar, una sola
              vez por cosa. No lo compartas: quien tenga el enlace lee los avisos.
            </p>
          ) : (
            <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
              Sin tema de avisos (AVISOS_NTFY_TOPIC): lo que se rompe queda en la actividad, pero no
              te llega al móvil.
            </p>
          )}
          {avisos.length > 0 && (
            <ul style={{ margin: '10px 0 0', paddingLeft: 18, fontSize: 13 }}>
              {avisos.map((a) => (
                <li key={a.clave} style={{ marginBottom: 3 }}>
                  <span
                    className={`tag ${a.gravedad === 'error' ? 'err' : a.gravedad === 'warn' ? 'warn' : ''}`}
                  >
                    {a.gravedad === 'error' ? 'fallo' : a.gravedad === 'warn' ? 'ojo' : 'aviso'}
                  </span>{' '}
                  {a.titulo}{' '}
                  <span className="muted mono" style={{ fontSize: 12 }}>
                    {hace(a.created_at)}
                    {a.enviado ? ' · enviado' : a.error ? ` · no salió: ${a.error}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="seccion">
        <h2>Ensayo</h2>
        <div className="card">
          <div className="between">
            <div style={{ flex: 1 }}>
              <b>Canal de ensayo</b>
              <p className="muted" style={{ margin: '4px 0 0', fontSize: 13.5 }}>
                Recorre el circuito completo —preparar, pedir permiso, verificar cuenta, enviar,
                reconciliar— sin mandar nada a ninguna parte. Sirve para ver todo funcionando hoy
                sin arriesgar una cuenta real. No inventa métricas: lo que no se publicó, no se
                midió.
              </p>
            </div>
            {ensayo ? (
              <span className="tag ok">activo</span>
            ) : (
              <form action={conectarEnsayoAction}>
                <input type="hidden" name="projectId" value={proyecto.id} />
                <input type="hidden" name="slug" value={slug} />
                <BotonEnviar className="ghost">Activar ensayo</BotonEnviar>
              </form>
            )}
          </div>
        </div>
      </section>

      <div className="aviso">
        <b>Cómo se guardan las credenciales.</b>
        <p>
          Cifradas con AES-256-GCM y atadas a este proyecto: aunque alguien con acceso a la base de
          datos copiara la fila a otro proyecto, no descifraría. El aislamiento entre marcas no
          depende solo de que las consultas estén bien escritas.{' '}
          <Link href="/ajustes">Ver el estado del sistema →</Link>
        </p>
      </div>
      <section className="seccion">
        <h2>Asistentes y herramientas externas</h2>
        <p>
          <Link href={`/projects/${slug}/atencion`}>Configurar asistentes de WhatsApp</Link>: un
          número, conocimiento e historial independientes por negocio.
        </p>
        <details className="card">
          <summary>Conectar n8n u otra herramienta por API</summary>
          <p>
            Opcional: ContentOS funciona sin n8n. El conector permite leer cuentas, archivos listos
            y estado de publicaciones, y proponer una publicación con archivos de este proyecto. No
            puede aprobarla, publicar directamente, cambiar autonomía ni leer conversaciones de
            clientes.
          </p>
          <p>
            Endpoint: <code>{`/api/conector/${slug}`}</code>
          </p>
          <p>
            Estado:{' '}
            {process.env[variableConector(proyecto.id)]
              ? 'clave configurada; falta verificar desde tu herramienta'
              : 'apagado; falta configurar su clave en Vercel'}
            .
          </p>
          <ol>
            <li>
              Guarda en Vercel un secreto aleatorio de al menos 32 caracteres con nombre{' '}
              <code>{variableConector(proyecto.id)}</code>. No lo pegues en el chat ni en la URL.
            </li>
            <li>
              En un nodo HTTP Request de n8n, utiliza GET contra ese endpoint con cabecera
              Authorization: Bearer y tu secreto.
            </li>
            <li>
              Para proponer, utiliza POST con JSON (titulo, texto, canales, activos y cuando en UTC)
              y cabecera Idempotency-Key con un UUID fijo para ese encargo.
            </li>
            <li>
              Comprueba el encargo en Actividad y concede su permiso desde Aprobaciones. Repetir el
              mismo UUID no duplica el encargo.
            </li>
          </ol>
          <a
            href="https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.httprequest/"
            target="_blank"
            rel="noreferrer"
          >
            Guía oficial de HTTP Request de n8n
          </a>
        </details>
      </section>
    </main>
  )
}
