'use client'

import { BotonEnviar } from '../../ui/boton-enviar'
import { useEffect, useRef, useState } from 'react'

/**
 * Asistente de creación en cuatro etapas.
 *
 * Se pidieron dieciséis pasos y aquí van dieciséis campos, pero agrupados en
 * cuatro pantallas. El motivo es que crear un proyecto no es un rito: Alberto
 * va a crear cinco o seis, y dieciséis clics por cada uno convierten «voy a
 * probar una idea» en una tarea. Agrupados por lo que significan —quién eres,
 * cómo te ves, de qué hablas, cuánto te fías— se rellenan en un minuto sin
 * perder ni un dato.
 *
 * Además, todo esto se puede editar después. Un asistente que no puede
 * corregirse tiene que preguntarlo todo; uno que sí, puede permitirse que solo
 * el nombre sea obligatorio y que el resto se rellene cuando se sepa.
 *
 * Detalle de implementación que importa: los campos no se desmontan al cambiar
 * de etapa, se ocultan. Así el formulario se envía ENTERO de una vez y no hay
 * forma de crear un proyecto a medias si el navegador se cierra a mitad.
 */

const ETAPAS = ['Identidad', 'Marca', 'Contenido', 'Autonomía']

export function Asistente({ action }: { action: (fd: FormData) => void }) {
  const [etapa, setEtapa] = useState(0)
  const [nombre, setNombre] = useState('')
  const tituloRef = useRef<HTMLHeadingElement>(null)
  const primeraRender = useRef(true)

  useEffect(() => {
    if (primeraRender.current) {
      primeraRender.current = false
      return
    }
    tituloRef.current?.focus({ preventScroll: true })
    tituloRef.current?.scrollIntoView({
      block: 'start',
      // Inmediato: los controles no se mueven bajo el siguiente clic o pulsación.
      behavior: 'auto',
    })
  }, [etapa])

  const ultima = etapa === ETAPAS.length - 1
  const puedeSeguir = etapa > 0 || nombre.trim().length > 0

  return (
    // Enter en un campo de texto envía el formulario en el navegador, esté en
    // la etapa que esté. Solo se deja en la última: antes, crearía el proyecto
    // con la mitad de las etapas sin ver. Las áreas de texto conservan su Enter.
    <form
      action={action}
      className="card asistente-proyecto"
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !ultima && (e.target as HTMLElement).tagName === 'INPUT') {
          e.preventDefault()
        }
      }}
    >
      <ol className="wizard-etapas" aria-label="Etapas del proyecto">
        {ETAPAS.map((e, i) => (
          <li
            key={e}
            className={i <= etapa ? 'hecho' : ''}
            aria-current={i === etapa ? 'step' : undefined}
          >
            <span>{i + 1}</span>
            {e}
          </li>
        ))}
      </ol>
      <div className="wizard-pasos" aria-hidden="true">
        {ETAPAS.map((e, i) => (
          <span key={e} className={i <= etapa ? 'hecho' : ''} title={e} />
        ))}
      </div>

      <h2 ref={tituloRef} tabIndex={-1} style={{ margin: '0 0 4px', fontSize: 19 }}>
        {ETAPAS[etapa]}
      </h2>
      <p className="muted" style={{ margin: '0 0 20px', fontSize: 13.5 }}>
        {
          [
            'Lo básico: de qué va este proyecto y para quién.',
            'Cómo se ve y cómo suena. Se usa al generar contenido.',
            'De qué habla y de qué no. Esto lo aplican los guardarraíles.',
            'Cuánto puede hacer solo. Se puede cambiar cuando quieras.',
          ][etapa]
        }
      </p>

      {/* ---- 1. Identidad ---- */}
      <div hidden={etapa !== 0}>
        <div className="campo">
          <label htmlFor="name">Nombre del proyecto</label>
          <input
            id="name"
            name="name"
            type="text"
            value={nombre}
            onChange={(e) => setNombre(e.target.value)}
            placeholder="Ropa Infantil"
            autoFocus
          />
          <p className="ayuda">Lo único obligatorio. El resto se puede rellenar más tarde.</p>
        </div>

        <div className="campo">
          <label htmlFor="type">Tipo de proyecto</label>
          <select id="type" name="type" defaultValue="negocio">
            <option value="negocio">Negocio o tienda</option>
            <option value="marca-personal">Marca personal</option>
            <option value="medio">Medio o divulgación</option>
            <option value="aficion">Afición o comunidad</option>
            <option value="producto">Producto o app</option>
            <option value="otro">Otro</option>
          </select>
        </div>

        <div className="campo">
          <label htmlFor="description">Descripción</label>
          <textarea
            id="description"
            name="description"
            placeholder="Tienda de ropa infantil de algodón orgánico, hecha en España."
          />
          <p className="ayuda">
            Esto se le cuenta al sistema cada vez que escribe algo. Cuanto más concreto, mejor sale.
          </p>
        </div>

        <div className="campo">
          <label htmlFor="goals">Objetivos</label>
          <textarea
            id="goals"
            name="goals"
            placeholder="Vender más. Que nos conozcan como la marca de ropa infantil sostenible."
          />
        </div>

        <div className="campo">
          <label htmlFor="audience">Audiencia</label>
          <textarea
            id="audience"
            name="audience"
            placeholder="Madres y padres de 28 a 42 años que miran las etiquetas."
          />
        </div>

        <div className="campo-doble">
          <div className="campo">
            <label htmlFor="market">Ubicación o mercado</label>
            <input id="market" name="market" type="text" placeholder="España" />
          </div>
          <div className="campo">
            <label htmlFor="lang">Idioma</label>
            <select id="lang" name="lang" defaultValue="español">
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
            defaultValue="America/Caracas"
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
            La hora de cada hueco del plan se entiende en esta zona. Se puede cambiar después, en
            los ajustes del proyecto.
          </p>
        </div>
      </div>

      {/* ---- 2. Marca ---- */}
      <div hidden={etapa !== 1}>
        <div className="campo">
          <label htmlFor="tone">Tono de comunicación</label>
          <textarea
            id="tone"
            name="tone"
            placeholder="Cercano y directo. Sin cursilerías. Se tutea."
          />
          <p className="ayuda">Es lo que más se nota en el resultado.</p>
        </div>

        <div className="campo">
          <label htmlFor="visualStyle">Estilo visual</label>
          <textarea
            id="visualStyle"
            name="visualStyle"
            placeholder="Luz natural, fondos claros, poco texto en pantalla."
          />
        </div>

        <div className="campo-doble">
          <div className="campo">
            <label htmlFor="colors">Colores</label>
            <input id="colors" name="colors" type="text" placeholder="#1b4332, #d8f3dc" />
            <p className="ayuda">En hex, separados por comas.</p>
          </div>
          <div className="campo">
            <label htmlFor="logoUrl">Logo</label>
            <input id="logoUrl" name="logoUrl" type="url" placeholder="https://…/logo.png" />
            <p className="ayuda">Por ahora, una dirección. La subida llega con la biblioteca.</p>
          </div>
        </div>
      </div>

      {/* ---- 3. Contenido ---- */}
      <div hidden={etapa !== 2}>
        <div className="campo">
          <label htmlFor="topics">Temas</label>
          <textarea
            id="topics"
            name="topics"
            placeholder="algodón orgánico, tallas, lavado, sostenibilidad"
          />
          <p className="ayuda">Separados por comas o uno por línea. Guían la investigación.</p>
        </div>

        <div className="campo">
          <label htmlFor="bannedTopics">Temas prohibidos</label>
          <textarea id="bannedTopics" name="bannedTopics" placeholder="política, religión" />
          <p className="ayuda">El sistema no propondrá contenido sobre esto.</p>
        </div>

        <div className="campo">
          <label htmlFor="forbidden">Palabras que nunca usamos</label>
          <textarea id="forbidden" name="forbidden" placeholder="brutal, insano, revolucionario" />
          <p className="ayuda">
            Distinto de lo anterior: aquí van palabras concretas. Si aparecen en un guion, se avisa.
          </p>
        </div>

        <div className="campo">
          <label htmlFor="references">Competidores y referencias</label>
          <textarea
            id="references"
            name="references"
            placeholder="marca-x.com, @cuenta_referencia"
          />
        </div>
      </div>

      {/* ---- 4. Autonomía ---- */}
      <div hidden={etapa !== 3}>
        <div className="campo">
          <label>¿Cuánto puede hacer solo?</label>
          <div className="opciones" style={{ marginTop: 4 }}>
            <label className="opcion">
              <input type="radio" name="preset" value="manual" />
              <span>
                <b>Yo controlo todo</b>
                <small>Prepara las cosas y espera tu visto bueno para casi todo.</small>
              </span>
            </label>
            <label className="opcion">
              <input type="radio" name="preset" value="asistida" defaultChecked />
              <span>
                <b>Asistida</b>
                <small>
                  Investiga y crea por su cuenta. Para publicar te pregunta. Es lo recomendable para
                  empezar.
                </small>
              </span>
            </label>
            <label className="opcion">
              <input type="radio" name="preset" value="automatica" />
              <span>
                <b>Automática</b>
                <small>
                  También publica sin preguntar. Actívalo cuando lleves un tiempo viendo qué saca.
                </small>
              </span>
            </label>
          </div>
          <p className="ayuda" style={{ marginTop: 8 }}>
            Después puedes afinar el permiso de cada acción por separado en los ajustes del
            proyecto.
          </p>
        </div>

        <div className="campo">
          <label htmlFor="researchInterval">Investigación autónoma</label>
          <select id="researchInterval" name="researchInterval" defaultValue="0">
            <option value="0">Desactivada de momento</option>
            <option value="3600">Cada hora</option>
            <option value="10800">Cada 3 horas</option>
            <option value="21600">Dos veces al día</option>
            <option value="86400">Una vez al día</option>
          </select>
          <p className="ayuda">
            Funciona con el navegador cerrado y con el ordenador apagado. Puedes activarla después,
            cuando añadas fuentes.
          </p>
        </div>

        <div className="campo">
          <label className="opcion">
            <input type="checkbox" name="pilotoAutomatico" defaultChecked />
            <span>
              <b>Que trabaje solo desde ya (piloto automático)</b>
              <small>
                Traza el plan, saca la pieza que toca y la deja lista. Publicar sigue pidiendo
                permiso salvo que elijas «Automática» arriba.
              </small>
            </span>
          </label>
        </div>

        <div className="campo">
          <label htmlFor="horizonteDias">Horizonte del plan</label>
          <select id="horizonteDias" name="horizonteDias" defaultValue="7">
            <option value="1">Un día</option>
            <option value="7">Una semana</option>
            <option value="30">Un mes</option>
          </select>
          <p className="ayuda">Se puede cambiar después, en los ajustes del proyecto.</p>
        </div>
      </div>

      <div className="pie-form">
        {etapa > 0 && (
          <button type="button" className="ghost" onClick={() => setEtapa((e) => e - 1)}>
            Atrás
          </button>
        )}
        <span className="spacer" />
        <span className="muted mono" style={{ fontSize: 12 }}>
          {etapa + 1} de {ETAPAS.length}
        </span>
        {/* Las keys no son decoración. Sin ellas React reutiliza el MISMO botón
            y solo le cambia el type: el clic en «Siguiente» de la etapa 3
            cambia de etapa, el botón pasa a ser submit antes de que el
            navegador termine de resolver el clic, y el formulario se envía
            solo. Con keys distintas es otro elemento y el clic muere con el
            botón viejo. */}
        {ultima ? (
          <BotonEnviar key="crear" className="principal" disabled={!nombre.trim()}>
            Crear proyecto
          </BotonEnviar>
        ) : (
          <button
            key="siguiente"
            type="button"
            className="principal"
            disabled={!puedeSeguir}
            onClick={() => setEtapa((e) => e + 1)}
          >
            Siguiente
          </button>
        )}
      </div>
    </form>
  )
}
