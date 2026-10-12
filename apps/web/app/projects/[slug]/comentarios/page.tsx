import Link from 'next/link'
import { BotonEnviar } from '../../../ui/boton-enviar'
import { Cabecera, hace } from '../../../ui/piezas'
import { cargarProyecto, type ParamsProyecto } from '../../../../lib/proyecto'
import { bandejaDeComentarios } from '../../../../lib/comentarios'
import { ignorarComentarioAction, revisarComentariosAction } from '../../../acciones-comentarios'
import { Responder } from './responder'

export const dynamic = 'force-dynamic'

const REDES: Record<string, string> = {
  youtube: 'YouTube',
  instagram: 'Instagram',
  facebook: 'Facebook',
}

const ESTADOS: Record<string, { txt: string; cls: string }> = {
  nuevo: { txt: 'sin contestar', cls: '' },
  propuesto: { txt: 'respuesta lista', cls: 'warn' },
  enviando: { txt: 'enviando', cls: 'warn' },
  respondido: { txt: 'contestado', cls: 'ok' },
  ensayo: { txt: 'aprobado (ensayo)', cls: '' },
  ignorado: { txt: 'ignorado', cls: '' },
  fallido: { txt: 'no salió', cls: 'err' },
}

const TIPOS: Record<string, string> = {
  pregunta: 'pregunta',
  elogio: 'elogio',
  queja: 'queja',
  spam: 'spam',
  otro: 'otro',
}

/**
 * La bandeja de comentarios de un proyecto.
 *
 * Lo que espera una decisión va arriba: la respuesta propuesta ya escrita, para
 * leerla, retocarla si hace falta y enviarla, o ignorar el comentario. Lo ya
 * resuelto va debajo, como historial. Ninguna respuesta sale sin pasar por
 * aquí, por Aprobaciones o por el botón de Telegram.
 */
export default async function Comentarios({ params }: ParamsProyecto) {
  const { slug } = await params
  const { proyecto } = await cargarProyecto(slug)
  const { comentarios, cuentas, porEstado } = await bandejaDeComentarios(proyecto.id)
  const enVivo = process.env['PUBLISH_LIVE'] === 'true'

  const abiertos = comentarios.filter((c) =>
    ['nuevo', 'propuesto', 'fallido', 'enviando'].includes(c.estado),
  )
  const cerrados = comentarios.filter((c) => !abiertos.includes(c))
  const pendientes = (porEstado['nuevo'] ?? 0) + (porEstado['propuesto'] ?? 0)

  return (
    <main className="comentarios-bandeja">
      <Cabecera
        titulo="Comentarios"
        migas={proyecto.name}
        lede={
          pendientes > 0
            ? `${pendientes} ${pendientes === 1 ? 'comentario espera' : 'comentarios esperan'} respuesta. Cada respuesta sale solo cuando tú la envías o la apruebas.`
            : 'Lo que la gente escribe debajo de lo publicado, con una respuesta propuesta para cada uno.'
        }
      />

      {cuentas === 0 ? (
        <div className="aviso warn">
          <b>No hay ninguna cuenta conectada de la que leer comentarios.</b>
          <p>
            Funciona con YouTube, Instagram y Facebook.{' '}
            <Link href={`/projects/${slug}/conexiones`}>Conectar una →</Link>
          </p>
        </div>
      ) : (
        <div className="between" style={{ marginBottom: 12, gap: 8 }}>
          <span className="muted" style={{ fontSize: 13 }}>
            Se revisan solas cada 4 horas si el piloto automático está encendido.
          </span>
          <span className="spacer" />
          <form action={revisarComentariosAction}>
            <input type="hidden" name="projectId" value={proyecto.id} />
            <input type="hidden" name="slug" value={slug} />
            <BotonEnviar className="ghost">Revisar ahora</BotonEnviar>
          </form>
        </div>
      )}

      {cuentas > 0 && (
        <p className="muted" style={{ fontSize: 12.5, margin: '0 0 12px' }}>
          Para contestar en YouTube hace falta el permiso de comentarios: si conectaste la cuenta
          antes del 30/09, vuelve a conectarla en{' '}
          <Link href={`/projects/${slug}/conexiones`}>Conexiones</Link>.
        </p>
      )}

      {abiertos.length === 0 ? (
        <p className="empty">
          {cuentas === 0
            ? 'Conecta una cuenta para importar sus comentarios. Las respuestas seguirán necesitando tu aprobación.'
            : comentarios.length === 0
              ? 'Todavía no se ha leído ningún comentario. Pulsa «Revisar ahora» o espera a la próxima vuelta.'
              : 'Nada pendiente: todo está contestado o apartado.'}
        </p>
      ) : (
        <div className="lista">
          {abiertos.map((c) => {
            const e = ESTADOS[c.estado] ?? { txt: c.estado, cls: '' }
            return (
              <div className="card" key={c.id} style={{ marginBottom: 12 }}>
                <div className="between" style={{ marginBottom: 6, gap: 8 }}>
                  <span className="tag">{REDES[c.platform] ?? c.platform}</span>
                  <b>{c.autor ?? 'alguien'}</b>
                  {c.tipo && <span className="tag">{TIPOS[c.tipo] ?? c.tipo}</span>}
                  <span className="spacer" />
                  <span className={`tag ${e.cls}`}>{e.txt}</span>
                  {c.publicadoEn && <span className="cuando">{hace(c.publicadoEn)}</span>}
                </div>
                <p style={{ margin: 0, fontSize: 14, whiteSpace: 'pre-wrap' }}>{c.texto}</p>
                {c.motivo && (
                  <p className="muted" style={{ margin: '6px 0 0', fontSize: 12.5 }}>
                    {c.motivo}
                  </p>
                )}
                {c.estado === 'enviando' ? (
                  <p className="muted" style={{ margin: '8px 0 0', fontSize: 13 }}>
                    Se está enviando: «{c.respuesta ?? c.sugerencia}»
                  </p>
                ) : (
                  <>
                    <Responder
                      projectId={proyecto.id}
                      slug={slug}
                      commentId={c.id}
                      inicial={c.respuesta ?? c.sugerencia ?? ''}
                      enVivo={enVivo}
                    />
                    <form action={ignorarComentarioAction} style={{ marginTop: 6 }}>
                      <input type="hidden" name="projectId" value={proyecto.id} />
                      <input type="hidden" name="slug" value={slug} />
                      <input type="hidden" name="commentId" value={c.id} />
                      <BotonEnviar className="ghost">Ignorar (no contestar)</BotonEnviar>
                    </form>
                  </>
                )}
              </div>
            )
          })}
        </div>
      )}

      {cerrados.length > 0 && (
        <>
          <h2 style={{ fontSize: 15, margin: '20px 0 8px' }}>Historial</h2>
          <div className="lista">
            {cerrados.map((c) => {
              const e = ESTADOS[c.estado] ?? { txt: c.estado, cls: '' }
              return (
                <div className="fila" key={c.id}>
                  <span className="tag">{REDES[c.platform] ?? c.platform}</span>
                  <div className="cuerpo">
                    <b>{c.autor ?? 'alguien'}</b>
                    <p>{c.texto}</p>
                    {c.respuesta && (
                      <p className="muted">
                        ↳ {c.respuesta}
                        {c.respondidoPor === 'fuera' ? ' (contestado desde la red)' : ''}
                      </p>
                    )}
                    {!c.respuesta && c.respondidoPor === 'fuera' && (
                      <p className="muted">↳ contestado desde la propia red</p>
                    )}
                  </div>
                  <span className={`tag ${e.cls}`}>{e.txt}</span>
                  {(c.respondidoEn ?? c.publicadoEn) && (
                    <span className="cuando">{hace((c.respondidoEn ?? c.publicadoEn)!)}</span>
                  )}
                </div>
              )
            })}
          </div>
        </>
      )}
    </main>
  )
}
