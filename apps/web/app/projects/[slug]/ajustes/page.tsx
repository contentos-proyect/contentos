import { BotonEnviar } from '../../../ui/boton-enviar'
import {
  guardarAjustesAction,
  guardarPresupuestoAction,
  pausarProyectoAction,
  reanudarProyectoAction,
} from '../../../acciones'
import { Cabecera, hace } from '../../../ui/piezas'
import { cargarProyecto, type ParamsProyecto } from '../../../../lib/proyecto'
import { estiloAprendido, trabajosEnEspera } from '../../../../lib/queries'
import {
  ACCIONES_AUTONOMIA,
  HORIZONTES_PILOTO,
  HORIZONTES_PILOTO_VALIDOS,
  NIVELES_AUTONOMIA,
} from '../../../../lib/config'

export const dynamic = 'force-dynamic'

/**
 * La ficha del proyecto.
 *
 * Todo lo que se rellenó al crearlo, editable. Y no es un formulario de
 * adorno: `identity.description`, `voice.forbidden` y `content.bannedTopics`
 * son exactamente lo que leen los agentes al escribir. Cambiar el tono aquí
 * cambia el tono del próximo guion.
 *
 * Cada guardado crea una revisión nueva con su motivo. El día que el sistema
 * empiece a ajustarse la voz solo, la pregunta importante no será qué dice la
 * configuración, sino quién la cambió y por qué.
 */
export default async function Ajustes({ params }: ParamsProyecto) {
  const { slug } = await params
  const { proyecto, config } = await cargarProyecto(slug)
  const enPausa = proyecto.status === 'paused'
  const esperando = enPausa ? await trabajosEnEspera(proyecto.id) : 0
  const aprendido = await estiloAprendido(proyecto.id).catch(() => null)

  return (
    <main className="ajustes-proyecto">
      <Cabecera
        titulo="Ajustes"
        migas={proyecto.name}
        lede="Esto es lo que el sistema sabe de tu proyecto. Es lo que usa para decidir de qué hablar y cómo escribirlo."
      />

      <form action={guardarAjustesAction} className="card">
        <input type="hidden" name="projectId" value={proyecto.id} />
        <input type="hidden" name="slug" value={slug} />

        <h2 style={{ fontSize: 15, margin: '0 0 14px' }}>Identidad</h2>

        <div className="campo-doble">
          <div className="campo">
            <label htmlFor="name">Nombre</label>
            <input
              id="name"
              name="name"
              type="text"
              defaultValue={config.identity.name || proyecto.name}
            />
          </div>
          <div className="campo">
            <label htmlFor="type">Tipo</label>
            <select id="type" name="type" defaultValue={config.identity.type || 'otro'}>
              <option value="negocio">Negocio o tienda</option>
              <option value="marca-personal">Marca personal</option>
              <option value="medio">Medio o divulgación</option>
              <option value="aficion">Afición o comunidad</option>
              <option value="producto">Producto o app</option>
              <option value="otro">Otro</option>
            </select>
          </div>
        </div>

        <div className="campo">
          <label htmlFor="description">Descripción</label>
          <textarea
            id="description"
            name="description"
            defaultValue={config.identity.description}
          />
          <p className="ayuda">Se le cuenta al sistema cada vez que escribe algo.</p>
        </div>

        <div className="campo">
          <label htmlFor="goals">Objetivos</label>
          <textarea id="goals" name="goals" defaultValue={config.identity.goals} />
        </div>

        <div className="campo">
          <label htmlFor="audience">Audiencia</label>
          <textarea id="audience" name="audience" defaultValue={config.identity.audience} />
        </div>

        <div className="campo-doble">
          <div className="campo">
            <label htmlFor="market">Mercado</label>
            <input id="market" name="market" type="text" defaultValue={config.identity.market} />
          </div>
          <div className="campo">
            <label htmlFor="lang">Idioma</label>
            <select id="lang" name="lang" defaultValue={config.identity.lang || 'español'}>
              <option value="español">Español</option>
              <option value="inglés">Inglés</option>
              <option value="portugués">Portugués</option>
              <option value="francés">Francés</option>
              <option value="italiano">Italiano</option>
              <option value="alemán">Alemán</option>
            </select>
          </div>
        </div>

        <div className="campo">
          <label htmlFor="zonaHoraria">Zona horaria</label>
          <input
            id="zonaHoraria"
            name="zonaHoraria"
            type="text"
            list="zonas-horarias"
            defaultValue={config.identity.zonaHoraria}
          />
          <datalist id="zonas-horarias">
            <option value="America/Caracas" />
            <option value="America/Mexico_City" />
            <option value="America/Bogota" />
            <option value="America/Lima" />
            <option value="America/Santiago" />
            <option value="America/Argentina/Buenos_Aires" />
            <option value="Europe/Madrid" />
            <option value="Europe/London" />
            <option value="UTC" />
          </datalist>
          <p className="ayuda">
            La hora de cada hueco del plan (la del calendario) se entiende en esta zona. Un
            identificador que no reconozca, como &quot;Lima&quot; en vez de
            &quot;America/Lima&quot;, se ignora y se queda con la que ya había.
          </p>
        </div>

        <h2 style={{ fontSize: 15, margin: '26px 0 14px' }}>Marca y voz</h2>

        <div className="campo">
          <label htmlFor="tone">Tono</label>
          <textarea id="tone" name="tone" defaultValue={config.brand.tone} />
        </div>

        <div className="campo">
          <label htmlFor="visualStyle">Estilo visual</label>
          <textarea id="visualStyle" name="visualStyle" defaultValue={config.brand.visualStyle} />
          {/* Solo lectura: sale de mirar las imágenes que subes. Lo que escribas
              arriba manda sobre esto. */}
          <p className="muted" style={{ margin: '6px 0 0', fontSize: 12.5 }}>
            {aprendido ? (
              <>
                <b>
                  Aprendido de tus {aprendido.muestras}{' '}
                  {aprendido.muestras === 1 ? 'imagen' : 'imágenes'}
                </b>{' '}
                ({hace(aprendido.updated_at)}):{' '}
                {aprendido.paleta.map((c) => (
                  <span
                    key={c}
                    title={c}
                    style={{
                      display: 'inline-block',
                      width: 12,
                      height: 12,
                      borderRadius: 3,
                      background: c,
                      border: '1px solid var(--line, #ccc)',
                      marginRight: 3,
                      verticalAlign: 'middle',
                    }}
                  />
                ))}{' '}
                {aprendido.resumen}
                {aprendido.elementos.length > 0 ? ` · ${aprendido.elementos.join(', ')}` : ''}
              </>
            ) : (
              'Cuando subas fotos o diseños propios a la Biblioteca, el sistema aprende de ellos tu estilo y lo usa en las imágenes que genera. Lo que escribas aquí manda sobre lo aprendido.'
            )}
          </p>
        </div>

        <div className="campo-doble">
          <div className="campo">
            <label htmlFor="colors">Colores</label>
            <input
              id="colors"
              name="colors"
              type="text"
              defaultValue={config.brand.colors.join(', ')}
            />
          </div>
          <div className="campo">
            <label htmlFor="logoUrl">Logo</label>
            <input id="logoUrl" name="logoUrl" type="url" defaultValue={config.brand.logoUrl} />
          </div>
        </div>

        <h2 style={{ fontSize: 15, margin: '26px 0 14px' }}>De qué se habla</h2>

        <div className="campo">
          <label htmlFor="topics">Temas</label>
          <textarea id="topics" name="topics" defaultValue={config.content.topics.join(', ')} />
        </div>

        <div className="campo">
          <label htmlFor="bannedTopics">Temas prohibidos</label>
          <textarea
            id="bannedTopics"
            name="bannedTopics"
            defaultValue={config.content.bannedTopics.join(', ')}
          />
        </div>

        <div className="campo-doble">
          <div className="campo">
            <label htmlFor="forbidden">Palabras que nunca usamos</label>
            <textarea
              id="forbidden"
              name="forbidden"
              defaultValue={config.voice.forbidden.join(', ')}
            />
            <p className="ayuda">Si aparecen en un guion, el sistema avisa antes de que salga.</p>
          </div>
          <div className="campo">
            <label htmlFor="maxHookChars">Largo máximo del gancho</label>
            <input
              id="maxHookChars"
              name="maxHookChars"
              type="number"
              min={20}
              max={300}
              defaultValue={config.voice.maxHookChars}
            />
            <p className="ayuda">En caracteres. La primera frase de cada pieza.</p>
          </div>
        </div>

        <div className="campo">
          <label htmlFor="references">Competidores y referencias</label>
          <textarea
            id="references"
            name="references"
            defaultValue={config.content.references.join(', ')}
          />
        </div>

        <h2 style={{ fontSize: 15, margin: '26px 0 6px' }}>Qué puede hacer solo</h2>
        <p className="muted" style={{ margin: '0 0 14px', fontSize: 13.5 }}>
          Cada acción por separado. Investigar puede ir solo mientras publicar sigue pidiendo
          permiso — es justo lo que permite dejarlo trabajando de noche sin miedo.
        </p>

        {ACCIONES_AUTONOMIA.map((accion) => (
          <div className="campo" key={accion.clave}>
            <label htmlFor={`autonomy.${accion.clave}`}>
              {accion.nombre}
              <span className="muted" style={{ fontWeight: 400 }}>
                {' '}
                — {accion.explica}
              </span>
            </label>
            <select
              id={`autonomy.${accion.clave}`}
              name={`autonomy.${accion.clave}`}
              defaultValue={String(config.autonomy[accion.clave] ?? 1)}
            >
              {NIVELES_AUTONOMIA.map((n) => (
                <option key={n.valor} value={n.valor}>
                  {n.nombre} — {n.explica}
                </option>
              ))}
            </select>
          </div>
        ))}

        <div className="campo">
          <label htmlFor="piloto.horizonteDias">Horizonte del plan</label>
          <select
            id="piloto.horizonteDias"
            name="piloto.horizonteDias"
            defaultValue={
              HORIZONTES_PILOTO_VALIDOS.includes(
                config.piloto.horizonteDias as (typeof HORIZONTES_PILOTO_VALIDOS)[number],
              )
                ? String(config.piloto.horizonteDias)
                : 'otro'
            }
          >
            {HORIZONTES_PILOTO.map((h) => (
              <option key={h.valor} value={h.valor}>
                {h.nombre}
              </option>
            ))}
            <option value="otro">Otro número de días…</option>
          </select>
          <label htmlFor="piloto.horizonteDiasLibre">Si eliges «otro», cuántos días (1-180)</label>
          <input
            id="piloto.horizonteDiasLibre"
            name="piloto.horizonteDiasLibre"
            type="number"
            min={1}
            max={180}
            placeholder={String(config.piloto.horizonteDias)}
            defaultValue={
              HORIZONTES_PILOTO_VALIDOS.includes(
                config.piloto.horizonteDias as (typeof HORIZONTES_PILOTO_VALIDOS)[number],
              )
                ? undefined
                : config.piloto.horizonteDias
            }
          />
          <p className="ayuda">
            Cuánto trata de cubrir el plan cuando el piloto automático está encendido, de 1 a 180
            días. Cambiarlo no toca el plan que ya está en marcha, solo el que trace la próxima vez.
          </p>
        </div>

        <div className="campo">
          <label htmlFor="motivo">Motivo del cambio</label>
          <input
            id="motivo"
            name="motivo"
            type="text"
            placeholder="Por ejemplo: el tono sonaba demasiado formal"
          />
          <p className="ayuda">
            Opcional, pero queda en el historial. Dentro de seis meses agradecerás haberlo puesto.
          </p>
        </div>

        <div className="pie-form">
          <span className="spacer" />
          <BotonEnviar className="principal">Guardar cambios</BotonEnviar>
        </div>
      </form>

      <form action={guardarPresupuestoAction} className="card" style={{ marginTop: 20 }}>
        <input type="hidden" name="projectId" value={proyecto.id} />
        <input type="hidden" name="slug" value={slug} />
        <h2 style={{ fontSize: 15, margin: '0 0 6px' }}>Presupuesto</h2>
        <p className="muted" style={{ margin: '0 0 14px', fontSize: 13.5 }}>
          Ahora mismo este proyecto gasta <b>{(proyecto.spentCents / 100).toFixed(2)} €</b> este
          mes. Todo lo que hace por defecto cabe en niveles gratuitos; el límite existe por si algún
          día se autoriza algo de pago.
        </p>
        <div className="campo" style={{ maxWidth: 240 }}>
          <label htmlFor="limitEuros">Límite mensual (€)</label>
          <input
            id="limitEuros"
            name="limitEuros"
            type="number"
            min={0}
            step="0.5"
            defaultValue={(proyecto.limitCents / 100).toFixed(2)}
          />
          <p className="ayuda">0 = sin límite fijado.</p>
        </div>
        <div className="pie-form">
          <span className="spacer" />
          <BotonEnviar className="ghost">Guardar presupuesto</BotonEnviar>
        </div>
      </form>

      {/* El freno de mano.
          Vive al final de los ajustes y no en la cabecera de cada pantalla a
          propósito: es el interruptor, no el aviso. El aviso —que se ve en
          TODAS las pantallas mientras está parado— lo pone el marco del
          proyecto, y desde ahí también se reanuda. Apagar agentes uno por uno
          también para el trabajo, pero hay que acertar con todos y luego
          acordarse de cómo estaban; esto es una sola decisión reversible. */}
      <form
        action={enPausa ? reanudarProyectoAction : pausarProyectoAction}
        className="card"
        style={{ marginTop: 20 }}
      >
        <input type="hidden" name="projectId" value={proyecto.id} />
        <input type="hidden" name="slug" value={slug} />
        <h2 style={{ fontSize: 15, margin: '0 0 6px' }}>Parar el sistema</h2>
        <p className="muted" style={{ margin: '0 0 14px', fontSize: 13.5 }}>
          {enPausa ? (
            <>
              Este proyecto está <b>en pausa</b>: no reclama trabajos ni dispara ciclos.{' '}
              {esperando === 0
                ? 'No hay nada esperando en la cola.'
                : esperando === 1
                  ? 'Hay 1 trabajo esperando.'
                  : `Hay ${esperando} trabajos esperando.`}{' '}
              Al reanudar, cada ciclo vencido dispara una vez y sigue donde estaba.
            </>
          ) : (
            <>
              Detiene todo lo que este proyecto hace solo. <b>No cancela nada</b>: lo que esté a
              medias termina, lo encolado espera y los horarios no se reprograman, así que al
              reanudar el proyecto sigue donde estaba en vez de dispararse todo de golpe. Las
              publicaciones ya programadas tampoco salen mientras esté parado.
            </>
          )}
        </p>

        {!enPausa && (
          <div className="campo" style={{ maxWidth: 420 }}>
            <label htmlFor="motivo-pausa">Motivo</label>
            <input
              id="motivo-pausa"
              name="motivo"
              type="text"
              placeholder="Por ejemplo: está escribiendo sobre el tema equivocado"
            />
            <p className="ayuda">Opcional. Queda en el registro junto a la hora.</p>
          </div>
        )}

        <div className="pie-form">
          <span className="spacer" />
          <BotonEnviar className={enPausa ? 'principal' : 'ghost'}>
            {enPausa ? 'Reanudar el proyecto' : 'Parar este proyecto'}
          </BotonEnviar>
        </div>
      </form>
    </main>
  )
}
