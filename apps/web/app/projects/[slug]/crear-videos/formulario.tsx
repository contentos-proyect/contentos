'use client'

import { useActionState, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import {
  crearVideosAction,
  muestraVozAction,
  reintentarVideoAction,
} from '../../../acciones-estudio'
import s from './estudio.module.css'

export function FormularioEstudio({
  slug,
  token,
  inicial,
  voces,
  vocesElevenLabs,
  estilos,
}: {
  slug: string
  token: string
  inicial: string
  voces: readonly string[]
  /** Las de la cuenta de ElevenLabs, si está activada. */
  vocesElevenLabs: readonly { id: string; nombre: string }[]
  estilos: [string, string][]
}) {
  const [estado, accion, pendiente] = useActionState(crearVideosAction, { mensaje: '', ok: false })
  const [clave, setClave] = useState(token)
  const [texto, setTexto] = useState(inicial)
  const [modo, setModo] = useState('tema')
  const [voz, setVoz] = useState('sin')
  const [nuevo, setNuevo] = useState(false)
  const cantidad = texto
    .split(modo === 'tema' ? /\r?\n/ : /\r?\n\s*---\s*\r?\n/)
    .filter((p) => p.trim()).length
  return (
    <div className={s.mesa}>
      <form action={accion} onSubmit={() => setNuevo(false)} className={s.formulario}>
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="token" value={clave} />
        <div className={s.campo}>
          <label htmlFor="studio-modo">¿Con qué empezamos?</label>
          <select
            id="studio-modo"
            name="modo"
            value={modo}
            onChange={(e) => setModo(e.target.value)}
          >
            <option value="tema">Un tema por vídeo: redactar con IA</option>
            <option value="guion">Mis guiones: montar sin redactarlos</option>
          </select>
        </div>
        <p className={s.pistas}>
          {modo === 'tema'
            ? 'La IA necesita investigación de este proyecto que respalde cada tema.'
            : 'Se respetará tu texto. Primera línea: gancho; siguientes líneas: cuerpo. No incluyas cifras sin respaldo.'}
        </p>
        <label htmlFor="studio-texto">
          {modo === 'tema' ? 'Temas de los vídeos' : 'Guiones de los vídeos'}
        </label>
        <textarea
          id="studio-texto"
          name="texto"
          required
          maxLength={20000}
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          placeholder={
            modo === 'tema'
              ? 'Ropa infantil para días de lluvia\nCómo cuidar prendas delicadas'
              : 'Un pequeño cuidado hace una gran diferencia.\nLava las prendas delicadas con suavidad y sigue su etiqueta.'
          }
        />
        <p className={s.pistas}>
          {cantidad} de 5 vídeos.{' '}
          {modo === 'tema'
            ? 'Separa los temas con un salto de línea.'
            : 'Separa cada guion con una línea que contenga ---.'}
        </p>
        <div className={s.opciones}>
          <div className={s.campo}>
            <label htmlFor="studio-duracion">Duración objetivo</label>
            <select id="studio-duracion" name="durationS" defaultValue="30">
              {[15, 30, 45, 60].map((n) => (
                <option key={n} value={n}>
                  {n} segundos
                </option>
              ))}
            </select>
          </div>
          <div className={s.campo}>
            <label htmlFor="studio-formato">Formato</label>
            <select id="studio-formato" name="formato">
              <option value="9:16">Vertical · Reels y Shorts</option>
              <option value="1:1">Cuadrado</option>
              <option value="16:9">Horizontal</option>
            </select>
          </div>
          <div className={s.campo}>
            <label htmlFor="studio-estilo">Estilo del guion de IA</label>
            <select id="studio-estilo" name="estilo" disabled={modo === 'guion'}>
              {estilos.map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            {modo === 'guion' && <input type="hidden" name="estilo" value="claro" />}
          </div>
          <div className={s.campo}>
            <label htmlFor="studio-voz">Narración</label>
            <select id="studio-voz" name="voz" value={voz} onChange={(e) => setVoz(e.target.value)}>
              <option value="sin">Sin narración</option>
              {voces.map((v) => (
                <option key={v} value={v}>
                  {v.charAt(0).toUpperCase() + v.slice(1)} · español
                </option>
              ))}
              {vocesElevenLabs.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.nombre} · ElevenLabs
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className={s.campo}>
          <label htmlFor="studio-material">Imágenes y clips</label>
          <select id="studio-material" name="material" defaultValue="biblioteca">
            <option value="biblioteca">Material propio de la Biblioteca</option>
            <option value="libre">Biblioteca y búsqueda en bancos libres</option>
            <option value="texto">Sólo texto sobre fondo de marca</option>
          </select>
        </div>
        <fieldset className={s.checks}>
          <legend>Audio y lectura</legend>
          <label>
            <input name="subtitulos" type="checkbox" defaultChecked />
            Subtítulos con narración
          </label>
          <label>
            <input name="musica" type="checkbox" />
            Música de la Biblioteca
          </label>
        </fieldset>
        <fieldset className={s.checks}>
          <legend>Preparar textos para</legend>
          {[
            ['youtube', 'YouTube'],
            ['instagram', 'Instagram'],
            ['facebook', 'Facebook'],
            ['tiktok', 'TikTok'],
          ].map(([k, v]) => (
            <label key={k}>
              <input name="plataformas" value={k} type="checkbox" />
              {v}
            </label>
          ))}
        </fieldset>
        <p className={s.pistas}>
          Esto prepara archivos y textos. No conecta cuentas, no programa publicaciones y no activa
          gastos. TikTok aún no tiene publicador conectado.
        </p>
        <button
          type="submit"
          className="principal"
          disabled={pendiente || cantidad < 1 || cantidad > 5 || (estado.ok && !nuevo)}
        >
          {pendiente
            ? 'Guardando el encargo…'
            : `Crear ${cantidad === 1 ? 'vídeo' : `${cantidad} vídeos`}`}
        </button>
        {estado.mensaje && (
          <div className={s.mensaje} role="status">
            {estado.mensaje}
          </div>
        )}
        {estado.ok && !nuevo && (
          <button
            type="button"
            onClick={() => {
              setClave(crypto.randomUUID())
              setNuevo(true)
            }}
          >
            Preparar otro encargo
          </button>
        )}
      </form>
      <aside>
        <div className={s.nota}>
          <h2>Un encargo, un resultado revisable</h2>
          <p>
            La duración es un objetivo. Nunca aceleramos ni cortamos la voz para forzarla a encajar.
          </p>
        </div>
        <div className={s.resumen}>
          <b>Después de crear</b>
          <ul>
            <li>Cada vídeo queda en su propia cola.</li>
            <li>Podrás seguir el guion, los recursos y el render.</li>
            <li>Comprobaremos el archivo final antes de marcarlo listo para revisar.</li>
            <li>La publicación conserva sus permisos.</li>
          </ul>
          <a href={`/projects/${slug}/biblioteca`}>Abrir la Biblioteca</a>
        </div>
        {voz !== 'sin' && (
          <MuestraVoz
            key={voz}
            slug={slug}
            voz={voz}
            nombre={vocesElevenLabs.find((v) => v.id === voz)?.nombre ?? voz}
          />
        )}
      </aside>
    </div>
  )
}

function MuestraVoz({ slug, voz, nombre }: { slug: string; voz: string; nombre: string }) {
  const [estado, accion, pendiente] = useActionState(muestraVozAction, { mensaje: '', url: null })
  return (
    <form action={accion} className={s.muestra}>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="voz" value={voz} />
      <h2>Escucha antes de elegir</h2>
      <p className={s.pistas}>
        Muestra breve de {nombre}. Utiliza la cuota de voz configurada; se reutiliza durante el día.
      </p>
      <button disabled={pendiente}>
        {pendiente ? 'Solicitando muestra…' : 'Escuchar muestra'}
      </button>
      {estado.mensaje && (
        <p role="status" className={s.pistas}>
          {estado.mensaje}
        </p>
      )}
      {estado.url && <audio controls preload="none" src={estado.url} />}
    </form>
  )
}
export function ReintentarVideo({ slug, id }: { slug: string; id: string }) {
  const [estado, accion, pendiente] = useActionState(reintentarVideoAction, {
    mensaje: '',
    ok: false,
  })
  return (
    <form action={accion}>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="runId" value={id} />
      <button disabled={pendiente}>
        {pendiente ? 'Reanudando…' : 'Reintentar los pasos fallidos'}
      </button>
      {estado.mensaje && <p role="status">{estado.mensaje}</p>}
    </form>
  )
}
export function ActualizarEstudio() {
  const router = useRouter()
  const [pendiente, iniciar] = useTransition()
  return (
    <button disabled={pendiente} onClick={() => iniciar(() => router.refresh())}>
      {pendiente ? 'Actualizando…' : 'Actualizar seguimiento'}
    </button>
  )
}
