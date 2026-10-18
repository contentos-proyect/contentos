import type { Db } from '@contentos/db'
import type { ProjectId } from '@contentos/core'
import type { MemoriaAtencion } from '../../../../lib/aprendizaje-chat'
import { FormularioAtencion as Form } from './formulario'

export async function AprendizajeAtencion({
  base,
  proyecto,
  slug,
  cuenta,
}: {
  base: Db
  proyecto: ProjectId
  slug: string
  cuenta: string
}) {
  const { actual, pendientes } = await base.withProject(proyecto, async (sql) => ({
    actual: await sql.maybeOne<{ revision: number; memory: MemoriaAtencion }>(
      `select revision,memory from messaging_style_revisions where account_id=$1 order by revision desc limit 1`,
      [cuenta],
    ),
    pendientes: await sql.query<{ id: string; report: MemoriaAtencion }>(
      `select id,report from messaging_learning where account_id=$1 and state='pending' order by created_at desc limit 5`,
      [cuenta],
    ),
  }))
  return (
    <section aria-label="Aprendizaje del asistente">
      <h3>Aprende de tu forma de atender</h3>
      <p className="muted">
        Respuestas cortas, con tu tono. El análisis se hace aquí, sin enviar los archivos a un
        modelo. Tú decides qué se convierte en memoria.
      </p>
      {actual ? (
        <p>
          Memoria revisada · versión {actual.revision}. Basada en {actual.memory.conversaciones}{' '}
          conversaciones; objetivo de {actual.memory.palabrasObjetivo} palabras por respuesta, trato{' '}
          {actual.memory.trato}.
        </p>
      ) : (
        <p className="muted">Todavía no hay una memoria de estilo aprobada.</p>
      )}
      <Form
        slug={slug}
        tipo="aprender_bandeja"
        cuenta={cuenta}
        boton="Analizar respuestas humanas de esta bandeja"
      />
      <details>
        <summary>Importar conversaciones anteriores</summary>
        <p className="muted">
          Vincular WhatsApp no descarga su historial. Puedes aportar hasta diez exportaciones TXT
          individuales o un JSON con hasta 500 conversaciones y 10 000 parejas. Máximo 4 MB por
          carga, sin ZIP. Los archivos originales no se guardan: sólo el resumen y unas muestras.
        </p>
        <p className="muted">
          Se ocultan teléfonos, correos y enlaces reconocibles, pero no se garantiza eliminar todos
          los datos personales. Revisa las muestras. No subas información sensible ni conversaciones
          sin autorización.
        </p>
        <Form
          slug={slug}
          tipo="importar_aprendizaje"
          cuenta={cuenta}
          boton="Analizar sin activar respuestas"
        >
          <label>
            Nombre de quien respondía por el negocio en los TXT (separa varios con comas)
            <input
              name="quienResponde"
              maxLength={500}
              placeholder="Por ejemplo: Tienda Luna, Alberto"
            />
          </label>
          <label>
            Exportaciones TXT o JSON
            <input type="file" name="archivos" accept=".txt,.json" multiple required />
          </label>
          <label>
            <input
              type="checkbox"
              name="autorizacionHistorial"
              required
              style={{ width: 'auto' }}
            />{' '}
            Tengo autorización para analizar este historial y he retirado la información sensible.
          </label>
        </Form>
        <details>
          <summary>Formato del JSON</summary>
          <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {JSON.stringify(
              [
                {
                  conversacion: 'cliente-001',
                  pregunta: '¿A qué hora abren?',
                  respuesta: 'A las 9. ¿Te esperamos hoy?',
                },
              ],
              null,
              2,
            )}
          </pre>
        </details>
      </details>
      {pendientes.map(({ id, report: m }) => (
        <details key={id}>
          <summary>Revisar aprendizaje · {m.conversaciones} conversaciones</summary>
          <p>
            {m.respuestas} respuestas analizadas. Longitud típica: {m.palabrasMedianas} palabras;
            objetivo: {m.palabrasObjetivo}. Trato: {m.trato}.{' '}
            {m.emojis ? 'Usa emojis con frecuencia.' : 'Sin preferencia por emojis.'}
          </p>
          <h4>Muestras que guiarán el tono</h4>
          {m.ejemplos.map((e, i) => (
            <blockquote key={i}>
              <p>
                <b>Cliente:</b> {e.pregunta}
              </p>
              <p>
                <b>Negocio:</b> {e.respuesta}
              </p>
            </blockquote>
          ))}
          {!!m.conocimiento.length && (
            <>
              <h4>Información repetida que debes confirmar</h4>
              <p className="muted">
                La repetición no demuestra que algo siga vigente. Comprueba especialmente precios,
                horarios y condiciones.
              </p>
              {m.conocimiento.map((e, i) => (
                <p key={i}>
                  <b>{e.pregunta}</b> {e.respuesta} · {e.veces} conversaciones
                </p>
              ))}
            </>
          )}
          <Form slug={slug} tipo="aprobar_memoria" cuenta={cuenta} boton="Aprobar este estilo">
            <input type="hidden" name="aprendizaje" value={id} />
            {!!m.conocimiento.length && (
              <label>
                <input type="checkbox" name="confirmarHechos" style={{ width: 'auto' }} /> También
                confirmo que toda la información repetida mostrada sigue vigente y puede añadirse a
                las respuestas aprobadas. No sustituye respuestas ya existentes.
              </label>
            )}
            <p className="muted">
              Los ejemplos aprobados podrán acompañar futuras propuestas de IA si autorizas ese
              procesamiento. No se activa ningún envío.
            </p>
          </Form>
          <Form slug={slug} tipo="rechazar_memoria" cuenta={cuenta} boton="Descartar propuesta">
            <input type="hidden" name="aprendizaje" value={id} />
          </Form>
        </details>
      ))}
    </section>
  )
}
