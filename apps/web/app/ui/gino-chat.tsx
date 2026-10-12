'use client'

import Link from 'next/link'
import { useActionState, useEffect, useRef, useState } from 'react'
import { ginoConfirmarAction, ginoDescartarAction, ginoHablarAction } from '../acciones-gino'
import type { RespuestaGino } from '../../lib/gino-orden'
import type { TurnoGinoGlobal } from '../../lib/queries'
import { BotonEnviar } from './boton-enviar'
import { hace } from './piezas'

/**
 * La caja de GINO, y todo lo que cuelga de ella.
 *
 * Es un solo componente de cliente —y no varios— porque «Cambiar» necesita
 * escribir en la misma caja de texto que «Hazlo»/«Descartar» necesitan leer
 * (el turno), y repartir eso entre componentes solo para que cada pieza sea
 * «más pura» habría significado subir el estado igual, un nivel más arriba.
 *
 * El hilo (`turnos`) llega como prop desde el servidor: cada `ginoHablarAction`,
 * `ginoConfirmarAction` o `ginoDescartarAction` hace `revalidatePath('/', 'layout')`,
 * así que al terminar la petición React vuelve a pedir la página y esta lista
 * llega actualizada sola, sin que este componente tenga que duplicar el estado
 * en el cliente.
 */
export function GinoChat({
  turnos,
  proyectoActual,
  sugerencias,
}: {
  turnos: TurnoGinoGlobal[]
  proyectoActual?: string
  sugerencias: string[]
}) {
  const [respuesta, enviar, pensando] = useActionState<RespuestaGino | null, FormData>(
    ginoHablarAction,
    null,
  )
  const [texto, setTexto] = useState('')
  const cajaRef = useRef<HTMLTextAreaElement>(null)

  function escribir(frase: string) {
    setTexto(frase)
    cajaRef.current?.focus()
  }

  // La caja se vacía sola cuando `hablar()` termina de responder —el mismo
  // gesto que un chat cualquiera—; `respuesta` solo cambia de identidad al
  // acabar una petición, nunca mientras se escribe.
  useEffect(() => {
    if (respuesta) setTexto('')
  }, [respuesta])

  // La propuesta pendiente vive en `turnos` (el turno guardado con estado
  // 'propuesta'), no solo en `respuesta`: así sigue visible aunque la página
  // se haya vuelto a pintar tras confirmar OTRO turno, y «Cambiar» puede leer
  // la frase original que guardó `hablar()`.
  const propuestas = turnos.filter((t) => t.estado === 'propuesta')

  return (
    <div>
      <form
        action={(fd) => {
          if (proyectoActual) fd.set('proyecto', proyectoActual)
          enviar(fd)
        }}
        className="gino-caja"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            e.currentTarget.requestSubmit()
          }
        }}
      >
        <textarea
          ref={cajaRef}
          name="pregunta"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          placeholder="Cuéntame qué quieres crear o pregúntame por tus proyectos…"
          aria-label="Dile algo a GINO"
        />
        <div className="gino-caja-pie">
          {pensando ? (
            <span className="gino-pensando" aria-live="polite">
              GINO está pensando…
            </span>
          ) : (
            <span className="muted" style={{ fontSize: 12.5 }}>
              Enter envía · Mayús+Enter, salto de línea
            </span>
          )}
          <BotonEnviar>Enviar a GINO</BotonEnviar>
        </div>
      </form>

      <div className="gino-chips">
        {sugerencias.map((s) => (
          <button key={s} type="button" className="gino-chip" onClick={() => escribir(s)}>
            {s}
          </button>
        ))}
      </div>

      {respuesta?.proyectos && respuesta.proyectos.length > 0 && (
        <div className="gino-chips" aria-label="¿De qué proyecto?">
          {respuesta.proyectos.map((p) => (
            <button
              key={p.slug}
              type="button"
              className="gino-chip"
              onClick={() => escribir(`${texto} (${p.name})`.trim())}
            >
              {p.name}
            </button>
          ))}
        </div>
      )}

      {propuestas.map((t) => (
        <TarjetaPropuesta key={t.id} turno={t} onCambiar={() => escribir(t.pregunta)} />
      ))}

      {turnos.length === 0 ? (
        <p className="empty">
          Tu próxima idea empieza con una conversación. Escribe a GINO o elige una sugerencia.
        </p>
      ) : (
        <details className="gino-historial">
          <summary>
            Conversaciones anteriores ({turnos.filter((t) => t.estado !== 'propuesta').length})
          </summary>
          <div className="gino-hilo">
            {turnos
              .filter((t) => t.estado !== 'propuesta')
              .map((t) => (
                <TurnoPintado key={t.id} turno={t} />
              ))}
          </div>
        </details>
      )}
    </div>
  )
}

function TurnoPintado({ turno }: { turno: TurnoGinoGlobal }) {
  const r = turno.respuesta as unknown as RespuestaGino
  // `resultado` lo guarda `ejecutar()` como el array `PasoResultado[]` tal
  // cual, sin envolverlo (ver `apps/web/lib/gino-orden.ts`).
  const resultado = turno.resultado as unknown as PasoPintado[] | null
  return (
    <div className="gino-turno">
      <p className="gino-pregunta">{turno.pregunta}</p>
      <div className="gino-respuesta">
        <b>
          {r?.titular ??
            (resultado
              ? turno.estado === 'hecha'
                ? 'Hecho.'
                : 'Algo falló a mitad.'
              : 'No quedó guardado lo que contesté.')}
        </b>
        {r?.lineas?.map((l, i) => (
          <p key={i}>{l}</p>
        ))}
        {(r?.pasos ?? []).length > 0 && !resultado && (
          <ol>
            {r!.pasos!.map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ol>
        )}
        {resultado && (
          <ul style={{ padding: 0, margin: '6px 0' }}>
            {resultado.map((p, i) => (
              <li key={i} className={`gino-paso-resultado ${p.ok ? 'ok' : 'mal'}`}>
                <span className="marca">{p.ok ? '✓' : '✗'}</span>
                <span>{p.motivo}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="gino-pie">
          <span className="muted mono">{hace(turno.at)}</span>
          {r?.enlace && <Link href={r.enlace.href}>{r.enlace.texto}</Link>}
        </div>
      </div>
    </div>
  )
}

interface PasoPintado {
  tipo: string
  ok: boolean
  motivo: string
}

function TarjetaPropuesta({ turno, onCambiar }: { turno: TurnoGinoGlobal; onCambiar: () => void }) {
  const r = turno.respuesta as unknown as RespuestaGino
  return (
    <div className="gino-respuesta gino-propuesta" style={{ marginBottom: 18 }}>
      <b>{r?.titular ?? 'Esto es lo que voy a hacer:'}</b>
      {(r?.pasos ?? []).length > 0 && (
        <ol>
          {r!.pasos!.map((p, i) => (
            <li key={i}>{p}</li>
          ))}
        </ol>
      )}
      <div className="gino-propuesta-botones">
        <form action={ginoConfirmarAction}>
          <input type="hidden" name="turnoId" value={turno.id} />
          <BotonEnviar>Confirmar encargo</BotonEnviar>
        </form>
        <button type="button" className="ghost" onClick={onCambiar}>
          Cambiar
        </button>
        <form action={ginoDescartarAction}>
          <input type="hidden" name="turnoId" value={turno.id} />
          <BotonEnviar className="ghost peligro">Descartar</BotonEnviar>
        </form>
      </div>
    </div>
  )
}
