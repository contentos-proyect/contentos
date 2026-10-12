import { BotonEnviar } from '../../../ui/boton-enviar'
import Link from 'next/link'
import { buildProviders } from '@contentos/adapters'
import { Cabecera, Kpi, hace } from '../../../ui/piezas'
import { cargarProyecto, type ParamsProyecto } from '../../../../lib/proyecto'
import { contenidoProyecto, ultimoCicloContenido } from '../../../../lib/queries'
import { crearContenidoAction } from '../../../acciones'

export const dynamic = 'force-dynamic'

const ESTADO_GUION: Record<string, { txt: string; cls: string }> = {
  draft: { txt: 'borrador', cls: '' },
  approved: { txt: 'aprobado', cls: 'ok' },
  rejected: { txt: 'rechazado', cls: 'err' },
  used: { txt: 'usado', cls: 'ok' },
}

/**
 * Lo que el sistema ha escrito.
 *
 * Los guiones rechazados se muestran con la misma prominencia que los buenos,
 * y a propósito: lo que hay que poder responder al día siguiente es «¿qué
 * escribió exactamente y por qué no valía?». Esconder los rechazados dejaría
 * el aviso sin nada que mirar.
 */
export default async function Contenido({ params }: ParamsProyecto) {
  const { slug } = await params
  const { proyecto } = await cargarProyecto(slug)
  const [{ ideas, guiones, copias }, ciclo] = await Promise.all([
    contenidoProyecto(proyecto.id),
    ultimoCicloContenido(proyecto.id),
  ])

  // Sin proveedor los pasos terminan «bien» con cero resultados; sin este aviso
  // el botón parece no hacer nada.
  const sinModelo = buildProviders().length === 0
  const rechazados = guiones.filter((g) => g.status === 'rejected').length

  return (
    <main className="contenido-editorial">
      <Cabecera
        titulo="Contenido"
        migas={proyecto.name}
        lede="Tu mesa editorial: ideas, guiones y textos para cada red, con las fuentes que los respaldan."
        acciones={
          <form action={crearContenidoAction}>
            <input type="hidden" name="projectId" value={proyecto.id} />
            <input type="hidden" name="slug" value={slug} />
            <BotonEnviar className="principal">Crear contenido ahora</BotonEnviar>
          </form>
        }
      />

      {!sinModelo && ciclo?.motivo && (
        <div className="aviso">
          <b>
            El último intento ({hace(ciclo.created_at)})
            {ciclo.status === 'failed' ? ' falló' : ' no produjo nada'}.
          </b>
          <p className="mono">{ciclo.motivo.slice(0, 300)}</p>
        </div>
      )}

      {sinModelo && (
        <div className="aviso">
          <b>No hay ningún modelo de IA conectado.</b>
          <p>
            El redactor corre, pero sin modelo no puede escribir nada y el ciclo termina vacío.
            Añade en Vercel al menos una clave gratuita —GROQ_API_KEY, OPENROUTER_API_KEY o
            GOOGLE_AI_API_KEY— y vuelve a desplegar.
          </p>
        </div>
      )}

      <div className="kpis">
        <Kpi n={ideas.length} et="ideas" />
        <Kpi n={guiones.length} et="guiones" />
        <Kpi n={rechazados} et="no superan la revisión" alerta={rechazados > 0} />
        <Kpi n={copias.length} et="textos de plataforma" />
      </div>

      {ideas.length === 0 && guiones.length === 0 && (
        <div className="aviso">
          <b>Todavía no hay nada escrito.</b>
          <p>
            El redactor trabaja sobre lo que la investigación haya encontrado. Si este proyecto
            todavía no tiene hallazgos,{' '}
            <Link href={`/projects/${slug}/investigacion`}>empieza por ahí</Link>. Si ya los tiene,
            pulsa «Crear contenido ahora» y en unos segundos tendrás ideas.
          </p>
        </div>
      )}

      {ideas.length > 0 && (
        <section className="seccion">
          <h2>Ideas</h2>
          <div className="lista">
            {ideas.map((i) => (
              <Link
                className="fila"
                key={i.id}
                href={`/projects/${slug}/contenido/idea/${i.id}`}
                style={{ textDecoration: 'none' }}
              >
                <div className="cuerpo">
                  <b>{i.title}</b>
                  <p>
                    {i.angle ? `${i.angle} · ` : ''}
                    {i.evidence} {i.evidence === 1 ? 'hallazgo detrás' : 'hallazgos detrás'}
                  </p>
                </div>
                <span className={`tag ${i.status === 'used' ? 'ok' : ''}`}>
                  {ESTADO_GUION[i.status]?.txt ??
                    (i.status === 'proposed' ? 'propuesta' : i.status)}
                </span>
                <span className="cuando">{hace(i.created_at)}</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {guiones.length > 0 && (
        <section className="seccion">
          <h2>Guiones</h2>
          <div className="lista">
            {guiones.map((g) => {
              const e = ESTADO_GUION[g.status] ?? { txt: g.status, cls: '' }
              return (
                <Link
                  className="fila"
                  key={g.id}
                  href={`/projects/${slug}/contenido/guion/${g.id}`}
                  style={{ textDecoration: 'none' }}
                >
                  <div className="cuerpo">
                    <b>{g.hook}</b>
                    <p>
                      {g.citations} {g.citations === 1 ? 'cita' : 'citas'} · {g.secciones} secciones
                      {g.status === 'rejected' && ' · no pasó los guardarraíles'}
                    </p>
                  </div>
                  <span className={`tag ${e.cls}`}>{e.txt}</span>
                  <span className="cuando">{hace(g.created_at)}</span>
                </Link>
              )
            })}
          </div>
        </section>
      )}

      {copias.length > 0 && (
        <section className="seccion">
          <h2>Textos por plataforma</h2>
          <div className="lista">
            {copias.map((c) => (
              <div className="fila" key={c.id}>
                <span className="tag">{c.platform}</span>
                <div className="cuerpo">
                  <b>{c.title}</b>
                  {c.hashtags.length > 0 && <p className="mono">{c.hashtags.join(' ')}</p>}
                </div>
                <span className="cuando">{hace(c.created_at)}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </main>
  )
}
