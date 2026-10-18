'use client'

import { useActionState, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { crearPublicacionManualAction } from '../../../acciones-calendario'
import { fechaParaFormulario } from '../../../../lib/fecha-publicacion-formato'
import { urlObjeto } from '../../../../lib/url-objeto'
import { etiquetaEstado } from '../../../../lib/etiquetas-ui'
import type { PublicacionesProyecto } from '../../../../lib/queries'
import s from './editor.module.css'

const red: Record<string, string> = {
  facebook: 'Facebook',
  instagram: 'Instagram',
  youtube: 'YouTube',
}
const sumar = (dia: string, n: number) =>
  new Date(Date.parse(dia + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10)
export function diasDelMes(dia: string): string[] {
  const primero = dia.slice(0, 7) + '-01',
    d = new Date(primero + 'T12:00:00Z')
  const inicio = sumar(primero, -(d.getUTCDay() + 6) % 7)
  return Array.from({ length: 42 }, (_, i) => sumar(inicio, i))
}
function semana(dia: string) {
  return Array.from({ length: 7 }, (_, i) =>
    sumar(dia, (-(new Date(dia + 'T12:00:00Z').getUTCDay() + 6) % 7) + i),
  )
}

export function EditorCalendario({
  slug,
  zona,
  hoy,
  token,
  canales,
  activos,
  publicaciones,
  enVivo,
}: {
  slug: string
  zona: string
  hoy: string
  token: string
  enVivo: boolean
  canales: { id: string; platform: string; nombre: string }[]
  activos: { id: string; kind: string; nombre: string; storage_key: string }[]
  publicaciones: PublicacionesProyecto['publicaciones']
}) {
  const [dia, setDia] = useState(hoy),
    [mes, setMes] = useState(hoy),
    [vista, setVista] = useState<'mes' | 'semana'>('mes')
  const [titulo, setTitulo] = useState(''),
    [texto, setTexto] = useState(''),
    [cuando, setCuando] = useState(hoy + 'T18:00')
  const [elegidos, setElegidos] = useState<string[]>([]),
    [cuentas, setCuentas] = useState<string[]>([]),
    [rechazo, setRechazo] = useState('')
  const [clave, setClave] = useState(token),
    [nuevo, setNuevo] = useState(false)
  const [estado, accion, pendiente] = useActionState(crearPublicacionManualAction, {
    ok: false,
    mensaje: '',
  })
  const formulario = useRef<HTMLDivElement>(null)
  const carga = useRef<HTMLInputElement>(null)
  const [fotos, setFotos] = useState<File[]>([])
  const [vistas, setVistas] = useState<string[]>([])
  useEffect(() => {
    const urls = fotos.map((f) => URL.createObjectURL(f))
    setVistas(urls)
    return () => urls.forEach((u) => URL.revokeObjectURL(u))
  }, [fotos])
  const dias = vista === 'mes' ? diasDelMes(mes) : semana(mes)
  const delDia = publicaciones.filter(
    (p) => fechaParaFormulario(p.scheduled_for ?? p.created_at, zona).slice(0, 10) === dia,
  )
  function seleccionar(fecha: string) {
    setDia(fecha)
    setCuando(fecha + 'T' + (cuando.slice(11) || '18:00'))
    formulario.current?.scrollIntoView({ behavior: 'auto', block: 'start' })
  }
  function mover(n: number) {
    if (vista === 'semana') setMes(sumar(mes, n * 7))
    else {
      const d = new Date(mes.slice(0, 7) + '-15T12:00:00Z')
      d.setUTCMonth(d.getUTCMonth() + n)
      setMes(d.toISOString().slice(0, 10))
    }
  }
  return (
    <section className={s.espacio} aria-label="Calendario y nueva publicación">
      <div className={s.barra}>
        <div className={s.navegar}>
          <button
            type="button"
            className="ghost"
            aria-label="Periodo anterior"
            onClick={() => mover(-1)}
          >
            ‹
          </button>
          <h2>
            {new Intl.DateTimeFormat('es', {
              month: 'long',
              year: 'numeric',
              timeZone: 'UTC',
            }).format(new Date(mes + 'T12:00:00Z'))}
          </h2>
          <button
            type="button"
            className="ghost"
            aria-label="Periodo siguiente"
            onClick={() => mover(1)}
          >
            ›
          </button>
          <button
            type="button"
            className="ghost"
            onClick={() => {
              setMes(hoy)
              seleccionar(hoy)
            }}
          >
            Hoy
          </button>
        </div>
        <div className={s.vistas}>
          <button
            type="button"
            aria-pressed={vista === 'mes'}
            className="ghost"
            onClick={() => setVista('mes')}
          >
            Mes
          </button>
          <button
            type="button"
            aria-pressed={vista === 'semana'}
            className="ghost"
            onClick={() => setVista('semana')}
          >
            Semana
          </button>
        </div>
      </div>
      <p className="muted">
        Hora del proyecto: <b>{zona}</b>. Pulsa un día para preparar una publicación. Se muestran
        las últimas {publicaciones.length} piezas registradas.
      </p>
      <div className={s.rejilla}>
        {['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map((d) => (
          <span className={s.diaSemana} key={d}>
            {d}
          </span>
        ))}
        {dias.map((d) => {
          const piezas = publicaciones.filter(
            (p) => fechaParaFormulario(p.scheduled_for ?? p.created_at, zona).slice(0, 10) === d,
          )
          return (
            <button
              key={d}
              type="button"
              aria-label={`${d}, ${piezas.length} publicaciones`}
              aria-pressed={dia === d}
              className={`${s.dia} ${d.slice(0, 7) !== mes.slice(0, 7) ? s.fuera : ''}`}
              onClick={() => seleccionar(d)}
            >
              <strong>{Number(d.slice(8))}</strong>
              {d === hoy && <small>Hoy</small>}
              {piezas.length > 0 && <small className={s.contador}>{piezas.length} p.</small>}
              {piezas.slice(0, 2).map((p) => (
                <span
                  key={p.id}
                  className={s.pieza}
                  title={`${red[p.platform] ?? p.platform}: ${p.title}`}
                >
                  {p.title}
                </span>
              ))}
              {piezas.length > 2 && <small>+{piezas.length - 2}</small>}
            </button>
          )
        })}
      </div>
      <div className={s.mesa} ref={formulario}>
        <div className={s.editor}>
          <h2>Nueva publicación</h2>
          <p className="muted">
            Tu archivo, tu texto y tus cuentas. No necesitas generar un guion con IA.
          </p>
          {!enVivo && (
            <div className="aviso">
              Modo ensayo: puedes preparar y aprobar; nada se enviará a las redes.
            </div>
          )}
          {!canales.length && (
            <div className="aviso warn">
              No hay cuentas publicadoras conectadas.{' '}
              <Link href={`/projects/${slug}/conexiones`}>Conectar una cuenta</Link>
            </div>
          )}
          <form action={accion} onSubmit={() => setNuevo(false)}>
            <input name="slug" type="hidden" value={slug} />
            <input name="token" type="hidden" value={clave} />
            <fieldset>
              <legend>¿Dónde quieres publicarlo?</legend>
              {canales.map((c) => (
                <label className={s.cuenta} key={c.id}>
                  <input
                    type="checkbox"
                    name="canales"
                    value={c.id}
                    checked={cuentas.includes(c.id)}
                    onChange={(e) =>
                      setCuentas((v) =>
                        e.target.checked ? [...v, c.id] : v.filter((id) => id !== c.id),
                      )
                    }
                  />
                  <span>
                    <b>{red[c.platform] ?? c.platform}</b> {c.nombre}
                  </span>
                </label>
              ))}
            </fieldset>
            <label htmlFor="publicacion-titulo">Título</label>
            <input
              id="publicacion-titulo"
              name="titulo"
              required
              maxLength={100}
              value={titulo}
              onChange={(e) => setTitulo(e.target.value)}
            />
            <label htmlFor="publicacion-texto">Texto de la publicación</label>
            <textarea
              id="publicacion-texto"
              name="texto"
              maxLength={2000}
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              placeholder="Escribe el mensaje que acompañará tu contenido…"
            />
            <p className="muted">{texto.length}/2000</p>
            <label htmlFor="publicacion-archivos">Subir fotos</label>
            <input
              id="publicacion-archivos"
              ref={carga}
              type="file"
              name="archivos"
              accept="image/jpeg,image/png,image/webp"
              multiple
              onChange={(e) => {
                setElegidos([])
                const fs = [...(e.target.files ?? [])]
                setFotos(
                  fs.reduce((n, f) => n + f.size, 0) > 4 * 1024 * 1024
                    ? []
                    : fs.filter((f) => f.type.startsWith('image/')).slice(0, 10),
                )
                setRechazo(
                  fs.length > 10 || fs.reduce((n, f) => n + f.size, 0) > 4 * 1024 * 1024
                    ? 'Las fotos superan el máximo: diez archivos y 4 MB en total. Reduce su tamaño antes de continuar.'
                    : '',
                )
              }}
            />
            <p className="muted">
              Hasta diez fotos, 4 MB en total. Para vídeos, elige un archivo ya comprobado de la
              Biblioteca. Facebook admite una imagen por envío; para Instagram utiliza JPEG.
            </p>
            <details>
              <summary>O elegir de la Biblioteca ({activos.length})</summary>
              <div className={s.archivos}>
                {activos.map((a) => (
                  <label key={a.id} className={s.archivo}>
                    <input
                      type="checkbox"
                      name="activos"
                      value={a.id}
                      checked={elegidos.includes(a.id)}
                      onChange={(e) => {
                        if (carga.current) carga.current.value = ''
                        setFotos([])
                        setRechazo('')
                        setElegidos((v) =>
                          e.target.checked ? [...v, a.id] : v.filter((id) => id !== a.id),
                        )
                      }}
                    />
                    {a.kind === 'image' ? (
                      <img
                        src={urlObjeto(slug, a.storage_key)}
                        alt=""
                        loading="lazy"
                        width={60}
                        height={60}
                      />
                    ) : (
                      <span aria-hidden="true">▶</span>
                    )}
                    <span>{a.nombre}</span>
                  </label>
                ))}
              </div>
            </details>
            <label htmlFor="publicacion-cuando">Fecha y hora en {zona}</label>
            <input
              id="publicacion-cuando"
              name="cuando"
              type="datetime-local"
              required
              value={cuando}
              onChange={(e) => setCuando(e.target.value)}
            />
            <p className="muted">
              Guardaremos la fecha exacta de esta zona. La publicación conserva el permiso de tu
              proyecto; programar no enciende el envío real.
            </p>
            {rechazo && (
              <p role="alert" className="aviso err">
                {rechazo}
              </p>
            )}
            <button
              className="principal"
              disabled={pendiente || !cuentas.length || !!rechazo || (estado.ok && !nuevo)}
            >
              {pendiente ? 'Guardando…' : 'Programar publicación'}
            </button>
            {estado.mensaje && (
              <p className={`aviso ${estado.ok ? '' : 'err'}`} role="status">
                {estado.mensaje}
                {estado.ok && (
                  <>
                    {' '}
                    <Link href="/aprobaciones">Revisar permiso</Link>
                  </>
                )}
              </p>
            )}
            {estado.ok && !nuevo && (
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  setClave(crypto.randomUUID())
                  setNuevo(true)
                }}
              >
                Preparar otra publicación
              </button>
            )}
          </form>
        </div>
        <aside className={s.previa}>
          <h2>Vista previa</h2>
          <div className={s.publicacion}>
            <b>{titulo || 'Título de tu publicación'}</b>
            <p>{texto || 'Tu mensaje aparecerá aquí mientras escribes.'}</p>
            {vistas.slice(0, 1).map((u) => (
              <img key={u} src={u} alt="Foto nueva seleccionada" />
            ))}
            {elegidos
              .filter((id) => activos.some((a) => a.id === id && a.kind === 'image'))
              .slice(0, 1)
              .map((id) => (
                <img
                  key={id}
                  src={urlObjeto(slug, activos.find((a) => a.id === id)!.storage_key)}
                  alt="Imagen seleccionada"
                />
              ))}
          </div>
          <p className="muted">La presentación final depende de cada red.</p>
          <h2>El {dia}</h2>
          {!delDia.length ? (
            <p className="muted">Aún no hay publicaciones registradas para este día.</p>
          ) : (
            delDia.map((p) => (
              <article className={s.registro} key={p.id}>
                <b>{p.title}</b>
                <span>
                  {red[p.platform] ?? p.platform} ·{' '}
                  {fechaParaFormulario(p.scheduled_for ?? p.created_at, zona).slice(11)}
                </span>
                <span>{etiquetaEstado(p.state)}</span>
                {p.external_url && (
                  <a href={p.external_url} target="_blank" rel="noreferrer">
                    Ver publicación
                  </a>
                )}
              </article>
            ))
          )}
        </aside>
      </div>
    </section>
  )
}
