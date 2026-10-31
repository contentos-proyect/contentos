import { randomUUID } from 'node:crypto'
import Link from 'next/link'
import { VOCES_ESTUDIO, ESTILOS_ESTUDIO, enmascararSecretos } from '@contentos/agents'
import { estadoElevenLabs } from '../../../../lib/voz'
import { Cabecera, hace } from '../../../ui/piezas'
import { cargarProyecto, type ParamsProyecto } from '../../../../lib/proyecto'
import { db } from '../../../../lib/engine'
import { encargosDelProyecto } from '../../../../lib/estudio'
import { urlObjeto } from '../../../../lib/url-objeto'
import { FormularioEstudio, ReintentarVideo, ActualizarEstudio } from './formulario'
import s from './estudio.module.css'

export const dynamic = 'force-dynamic'
export const maxDuration = 300
const ETAPAS = [
  ['guion', 'Guion'],
  ['material', 'Recursos'],
  ['textos', 'Textos de redes'],
  ['video', 'Montaje'],
  ['render', 'Render'],
  ['revision', 'Comprobación'],
] as const
const ESTADOS: Record<string, string> = {
  pending: 'En cola',
  running: 'En preparación',
  awaiting_approval: 'Espera permiso',
  failed: 'Necesita atención',
  cancelled: 'Cancelado',
  succeeded: 'Terminado',
}

export default async function CrearVideos({
  params,
  searchParams,
}: ParamsProyecto & { searchParams: Promise<{ tema?: string }> }) {
  const { slug } = await params
  const { proyecto } = await cargarProyecto(slug)
  const database = await db()
  const encargos = await encargosDelProyecto(database, proyecto.id)
  const muestras = await database.withProject(proyecto.id, (sql) =>
    sql.query<{ voz: string; key: string }>(
      `select distinct on (r.trigger->'input'->>'voz') r.trigger->'input'->>'voz' as voz,s.output->>'objectKey' as key from runs r join run_steps s on s.run_id=r.id where r.workflow_key='voice.preview' and s.status='succeeded' and s.output->>'objectKey' is not null order by r.trigger->'input'->>'voz',r.created_at desc limit 10`,
    ),
  )
  const { tema } = await searchParams
  const premium = await estadoElevenLabs()
  const vocesElevenLabs = premium.estado === 'ok' && premium.activa ? premium.voces : []
  const nombreDeVoz = (voz: string) =>
    voz.startsWith('eleven:')
      ? (vocesElevenLabs.find((v) => v.id === voz)?.nombre ?? 'ElevenLabs')
      : voz
  return (
    <main className={s.estudio}>
      <Cabecera
        titulo="Crear vídeos"
        migas={proyecto.name}
        lede="Del tema al vídeo, sin ir saltando entre pantallas. Prepara hasta cinco piezas y revisa cada resultado."
      />
      <FormularioEstudio
        slug={slug}
        token={randomUUID()}
        inicial={enmascararSecretos((tema ?? '').slice(0, 4000))}
        voces={VOCES_ESTUDIO}
        vocesElevenLabs={vocesElevenLabs.map(({ id, nombre }) => ({ id, nombre }))}
        estilos={Object.entries(ESTILOS_ESTUDIO)}
      />
      <div className={s.barra}>
        <h2>Seguimiento de tus vídeos</h2>
        <ActualizarEstudio />
      </div>
      <p className={s.pistas}>
        Estados guardados por el motor. Actualizar consulta el avance; no vuelve a ejecutar los
        encargos.
      </p>
      {!encargos.length && (
        <div className="aviso">
          Todavía no hay encargos. Escribe un tema o pega tu guion para preparar el primero.
        </div>
      )}
      {encargos.map((e) => {
        const revision = e.steps.find((p) => p.key === 'revision')
        const listo = e.status === 'succeeded' && revision?.output?.['verificado'] === true
        const key =
          listo && typeof revision?.output?.['objectKey'] === 'string'
            ? revision.output['objectKey']
            : null
        const fallos = e.steps.filter((p) => p.status === 'failed')
        return (
          <article key={e.id} className={s.encargo}>
            <div className={s.titulo}>
              <h3>{enmascararSecretos(e.input.texto).slice(0, 160)}</h3>
              <span className={`tag ${listo ? 'ok' : e.status === 'failed' ? 'err' : ''}`}>
                {listo ? 'Listo para tu revisión' : (ESTADOS[e.status] ?? 'Estado desconocido')}
              </span>
            </div>
            <p className={s.pistas}>
              {e.input.durationS} s objetivo · {e.input.formato} · {hace(e.created_at)} ·{' '}
              {e.input.voz === false ? 'Sin narración' : `Voz ${nombreDeVoz(e.input.voz)}`}
            </p>
            <ol className={s.etapas}>
              {ETAPAS.map(([k, n]) => {
                const estado = e.steps.find((p) => p.key === k)?.status
                return (
                  <li
                    key={k}
                    className={
                      estado === 'succeeded' ? s.hecha : estado === 'failed' ? s.fallida : ''
                    }
                  >
                    {n}:{' '}
                    {estado === 'succeeded'
                      ? 'completado'
                      : estado === 'failed'
                        ? 'falló'
                        : estado === 'running'
                          ? 'en curso'
                          : estado === 'skipped'
                            ? 'detenido'
                            : estado === 'awaiting_approval'
                              ? 'espera permiso'
                              : 'pendiente'}
                  </li>
                )
              })}
            </ol>
            {fallos.map((f) => (
              <p key={f.key} className={s.error}>
                {enmascararSecretos(
                  f.error ?? 'El paso falló. Revisa la conexión o el material antes de reintentar',
                ).slice(0, 300)}
              </p>
            ))}
            {e.status === 'failed' && <ReintentarVideo slug={slug} id={e.id} />}
            {e.steps.some((p) => p.key === 'guion' && p.status === 'succeeded') && (
              <p>
                <Link href={`/projects/${slug}/contenido`}>Revisar guion y textos de redes</Link>
              </p>
            )}
            {key && (
              <>
                <video className={s.video} controls preload="metadata" src={urlObjeto(slug, key)} />
                <a href={urlObjeto(slug, key)} download>
                  Descargar vídeo
                </a>
                <p className={s.pistas}>
                  Archivo comprobado técnicamente. Revisa imágenes, texto y sonido antes de aprobar
                  cualquier publicación.
                </p>
                {typeof revision?.output?.['durationMs'] === 'number' && (
                  <p className={s.pistas}>
                    Duración real: {(revision.output['durationMs'] / 1000).toFixed(1)} s.
                  </p>
                )}
              </>
            )}
            {Array.isArray(revision?.output?.['avisos']) &&
              revision.output['avisos'].map((a, i) => (
                <p key={i} className={s.pistas}>
                  {String(a)}
                </p>
              ))}
          </article>
        )
      })}
      {!!muestras.length && (
        <section>
          <h2>Muestras de voz disponibles</h2>
          <div className="grid">
            {muestras.map((m) => (
              <div key={m.voz}>
                <b>{nombreDeVoz(m.voz)}</b>
                <audio
                  aria-label={`Muestra de ${nombreDeVoz(m.voz)}`}
                  controls
                  preload="none"
                  src={urlObjeto(slug, m.key)}
                  style={{ width: '100%' }}
                />
              </div>
            ))}
          </div>
        </section>
      )}
    </main>
  )
}
