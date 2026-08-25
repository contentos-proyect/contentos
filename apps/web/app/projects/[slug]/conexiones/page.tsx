import { Cabecera, hace } from '../../../ui/piezas'
import { Icon } from '../../../ui/icons'
import { cargarProyecto, type ParamsProyecto } from '../../../../lib/proyecto'
import { canalesProyecto } from '../../../../lib/queries'
import { conectarEnsayoAction } from '../../../acciones'

export const dynamic = 'force-dynamic'

/**
 * Qué hace falta para conectar cada sitio.
 *
 * Esta pantalla no puede conectar nada por su cuenta: OAuth exige que Alberto
 * autorice en el sitio de cada plataforma, y varias además exigen que la app
 * pase una revisión antes de poder publicar. Así que lo que hace es explicar
 * exactamente qué falta, cuánto cuesta y en qué orden conviene hacerlo, en vez
 * de enseñar un botón «Conectar» que abra un error.
 *
 * Lo que sí se puede hacer hoy es conectar un canal de ENSAYO, que recorre el
 * circuito entero sin mandar nada a ninguna parte. Sirve para ver el flujo
 * completo funcionando antes de arriesgar una cuenta de verdad.
 */

interface Plataforma {
  clave: string
  nombre: string
  quePasa: string
  pasos: string[]
  gratis: boolean
}

const PLATAFORMAS: Plataforma[] = [
  {
    clave: 'youtube',
    nombre: 'YouTube',
    quePasa:
      'Es la primera que conviene conectar: la API es estable, la cuota gratuita da de sobra y no exige revisión previa para subir a tu propio canal.',
    pasos: [
      'Crear un proyecto en Google Cloud Console (gratis).',
      'Activar la YouTube Data API v3 y crear credenciales OAuth de tipo aplicación web.',
      'Añadir http://localhost:3100/api/oauth/youtube como URI de redirección.',
      'Pegar el ID y el secreto en la configuración de ContentOS.',
    ],
    gratis: true,
  },
  {
    clave: 'instagram',
    nombre: 'Instagram',
    quePasa:
      'Va por la API de Meta y exige una cuenta profesional vinculada a una página de Facebook. Publicar requiere que la app pase la revisión de Meta.',
    pasos: [
      'Convertir la cuenta a profesional y vincularla a una página de Facebook.',
      'Crear una app en developers.facebook.com.',
      'Pedir los permisos instagram_content_publish y pages_read_engagement.',
      'Pasar la revisión de Meta antes de poder publicar de verdad.',
    ],
    gratis: true,
  },
  {
    clave: 'facebook',
    nombre: 'Facebook',
    quePasa: 'Misma app de Meta que Instagram. Si conectas una, la otra sale casi gratis.',
    pasos: ['Reutilizar la app de Meta.', 'Pedir el permiso pages_manage_posts.'],
    gratis: true,
  },
  {
    clave: 'tiktok',
    nombre: 'TikTok',
    quePasa:
      'Hasta pasar su auditoría, todo lo que se suba queda en privado o como borrador. Es una limitación suya, no nuestra.',
    pasos: [
      'Registrarse en developers.tiktok.com.',
      'Crear una app y pedir el scope video.publish.',
      'Pasar la auditoría de contenido de TikTok para poder publicar en público.',
    ],
    gratis: true,
  },
  {
    clave: 'x',
    nombre: 'X',
    quePasa:
      'El nivel gratuito de su API está muy limitado y el de pago cuesta bastante al mes. Conviene decidir si compensa antes de invertir tiempo aquí.',
    pasos: [
      'Valorar si el alcance en X justifica el coste de su API.',
      'Si compensa, crear un proyecto en developer.x.com.',
    ],
    gratis: false,
  },
]

export default async function Conexiones({ params }: ParamsProyecto) {
  const { slug } = await params
  const { proyecto } = await cargarProyecto(slug)
  const canales = await canalesProyecto(proyecto.id)
  const porPlataforma = new Map(canales.map((c) => [c.platform, c]))
  const ensayo = porPlataforma.get('dry-run')

  return (
    <main>
      <Cabecera
        titulo="Conexiones"
        migas={proyecto.name}
        lede="Dónde puede publicar este proyecto. Cada cuenta pertenece a este proyecto y solo a este."
      />

      <div className="aviso">
        <b>El motor de publicación ya está terminado y probado.</b>
        <p>
          Verifica la cuenta antes de cada envío, no publica dos veces aunque se caiga la red a
          mitad, y nunca manda nada sin permiso. Lo único que falta de cada plataforma es que tú
          autorices la cuenta: eso no lo puede hacer el sistema por ti.
        </p>
      </div>

      <section className="seccion">
        <h2>Ensayo</h2>
        <div className="card">
          <div className="between">
            <div style={{ flex: 1 }}>
              <b>Canal de ensayo</b>
              <p className="muted" style={{ margin: '4px 0 0', fontSize: 13.5 }}>
                Recorre el circuito completo —preparar, pedir permiso, verificar cuenta, enviar,
                reconciliar— sin mandar nada a ninguna parte. Es la forma de ver todo funcionando
                hoy, sin arriesgar una cuenta real.
              </p>
            </div>
            {ensayo ? (
              <span className="tag ok">conectado</span>
            ) : (
              <form action={conectarEnsayoAction}>
                <input type="hidden" name="projectId" value={proyecto.id} />
                <input type="hidden" name="slug" value={slug} />
                <button className="ghost" type="submit">
                  Activar ensayo
                </button>
              </form>
            )}
          </div>
          {ensayo && (
            <p className="muted mono" style={{ margin: '8px 0 0', fontSize: 12 }}>
              {ensayo.handle} · desde {hace(ensayo.created_at)}
            </p>
          )}
        </div>
      </section>

      <section className="seccion">
        <h2>Redes sociales</h2>
        {PLATAFORMAS.map((p) => {
          const canal = porPlataforma.get(p.clave)
          return (
            <div className="card" key={p.clave} style={{ marginBottom: 10 }}>
              <div className="between" style={{ alignItems: 'flex-start' }}>
                <span style={{ color: 'var(--muted)', paddingTop: 2, marginRight: 10 }}>
                  <Icon name="enchufe" size={18} />
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="between">
                    <b>{p.nombre}</b>
                    {canal ? (
                      <span className="tag ok">{canal.handle ?? 'conectado'}</span>
                    ) : (
                      <span className="tag warn">te toca a ti</span>
                    )}
                    {!p.gratis && <span className="tag err">de pago</span>}
                  </div>
                  <p className="muted" style={{ margin: '4px 0 0', fontSize: 13.5 }}>
                    {p.quePasa}
                  </p>
                  {!canal && (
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
                  )}
                </div>
              </div>
            </div>
          )
        })}
      </section>

      <section className="seccion">
        <h2>Google Drive</h2>
        <div className="card">
          <div className="between">
            <b>Sincronizar una carpeta</b>
            <span className="tag warn">te toca a ti</span>
          </div>
          <p className="muted" style={{ margin: '4px 0 0', fontSize: 13.5 }}>
            La idea: apuntas una carpeta de Drive a este proyecto y, cuando aparece un archivo
            nuevo, ContentOS lo detecta y arranca el trabajo solo. Necesita las mismas credenciales
            de Google Cloud que YouTube, así que conviene hacer los dos de una sentada.
          </p>
          <ol style={{ margin: '10px 0 0', paddingLeft: 18, fontSize: 13, color: 'var(--muted)' }}>
            <li style={{ marginBottom: 3 }}>
              Activar la Google Drive API en el mismo proyecto de Google Cloud.
            </li>
            <li style={{ marginBottom: 3 }}>
              Pedir el permiso drive.readonly, que es el mínimo que sirve.
            </li>
            <li>Elegir aquí qué carpeta corresponde a este proyecto.</li>
          </ol>
        </div>
      </section>
    </main>
  )
}
