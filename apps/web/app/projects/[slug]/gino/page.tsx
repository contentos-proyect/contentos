import Link from 'next/link'
import { MENU } from '@contentos/agents'
import { BotonEnviar } from '../../../ui/boton-enviar'
import { Cabecera, hace } from '../../../ui/piezas'
import { cargarProyecto, type ParamsProyecto } from '../../../../lib/proyecto'
import { leerTurno } from '../../../../lib/gino'
import { conversacionGino } from '../../../../lib/queries'
import { ginoAction } from '../../../acciones'
import { GinoMascota } from '../../../ui/gino-mascota'

export const dynamic = 'force-dynamic'

/**
 * GINO.
 *
 * Una caja de texto y lo que contestó. Sin burbujas de escritura, sin avatar que
 * pestañea: la gracia no está en que parezca una conversación, sino en que cada
 * número que dice salga de la base y cada encargo entre por el mismo motor que
 * los botones de las demás pantallas.
 *
 * Las sugerencias de abajo son formularios de verdad, no adornos. Son la manera
 * honesta de enseñar lo que entiende: si está escrito como un ejemplo copiable,
 * es porque funciona —hay una prueba por cada uno en `intencion.test.ts`—.
 */
export default async function Gino({ params }: ParamsProyecto) {
  const { slug } = await params
  const { proyecto } = await cargarProyecto(slug)
  const turnos = await conversacionGino(proyecto.id)

  // Seis, no las veinte: una fila de sugerencias que no cabe de un vistazo deja
  // de ser una ayuda y se convierte en un menú que hay que leer.
  const sugerencias = MENU.slice(0, 6)

  return (
    <main className="gino-proyecto">
      <Cabecera
        titulo="GINO"
        migas={proyecto.name}
        lede="Tu asistente para este proyecto. Consulta sus avances o prepara un nuevo encargo."
      />
      <div className="gino-proyecto-presentacion">
        <GinoMascota
          animo="bien"
          motivo={`Asistente del proyecto ${proyecto.name}`}
          size={72}
          interactivo={false}
        />
        <div>
          <b>Hablemos de {proyecto.name}</b>
          <p>Las respuestas y los encargos de esta conversación pertenecen sólo a este proyecto.</p>
        </div>
      </div>

      <form action={ginoAction} className="card" style={{ marginBottom: 22 }}>
        <input type="hidden" name="projectId" value={proyecto.id} />
        <input type="hidden" name="slug" value={slug} />
        <div className="campo">
          <label htmlFor="pregunta">¿Qué te gustaría hacer?</label>
          <textarea
            id="pregunta"
            name="pregunta"
            rows={2}
            placeholder="Por ejemplo: resume lo que hemos hecho esta semana"
          />
          <small className="ayuda">
            Para que haga algo, empieza por el verbo: «genera una imagen de…», «adapta la última
            imagen a historia», «investiga», «planifica», «pausa». Publicar no lo hace él: eso sigue
            pasando por tu visto bueno.
          </small>
        </div>
        <div className="pie-form">
          <BotonEnviar>Enviar</BotonEnviar>
        </div>
      </form>

      <div className="gino-chips">
        {sugerencias.map((s) => (
          <form action={ginoAction} key={s.habilidad}>
            <input type="hidden" name="projectId" value={proyecto.id} />
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="pregunta" value={s.ejemplo} />
            <BotonEnviar className="gino-chip">{s.ejemplo}</BotonEnviar>
          </form>
        ))}
      </div>

      {turnos.length === 0 ? (
        <p className="empty">
          Todavía no le has preguntado nada. Pulsa una de las sugerencias de arriba para ver cómo
          responde.
        </p>
      ) : (
        <div className="gino-hilo">
          {turnos.map((t) => {
            const r = leerTurno(t.data)
            return (
              <div className="gino-turno" key={t.id}>
                <p className="gino-pregunta">{t.pregunta}</p>
                <div className={`gino-respuesta${t.severity === 'warn' ? ' duda' : ''}`}>
                  <b>{r?.titular ?? 'No quedó guardado lo que contesté.'}</b>
                  {r?.lineas.map((l, i) => (
                    // El índice sirve de clave porque estas líneas son un texto ya
                    // escrito y guardado: no se reordenan ni se editan nunca.
                    <p key={i}>{l}</p>
                  ))}
                  <div className="gino-pie">
                    <span className="muted mono">{hace(t.at)}</span>
                    {r?.enlace ? <Link href={r.enlace.href}>{r.enlace.texto}</Link> : null}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      <p className="note">
        Cada turno queda guardado como un hecho del proyecto, así que lo que le pidas aparece
        también en la línea de tiempo, junto a lo que provocó.
      </p>
    </main>
  )
}
