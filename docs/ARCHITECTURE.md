# ContentOS — Arquitectura

> **Vecindad sin dependencia.** ContentOS y DinerControl son sistemas
> independientes que pueden coexistir en el mismo entorno, pero ninguno
> depende funcional ni operativamente del otro: no comparten código, base de
> datos, credenciales, configuración ni despliegue. Cada uno puede
> desarrollarse, ejecutarse, probarse y desplegarse aunque el otro esté
> apagado o ausente. Es un requisito permanente, detallado en
> [ADR-0022](ADR/0022-vecindad-sin-dependencia.md).

> Estado: **implementada** en su mayor parte. Escrita el 19 de agosto de 2026 como
> propuesta; desde entonces las decisiones que cambiaron están recogidas en los
> [ADR](ADR/README.md), que mandan sobre este documento cuando discrepen.

---

## 1. Qué es esto, en una frase

Una **fábrica de contenido multi-marca que trabaja sola**: recibe archivos, ideas y objetivos; investiga, decide, edita, publica, mide y aprende — por proyecto, en aislamiento estricto, y sin que el usuario esté conectado.

## 2. Los cinco problemas reales

Todo lo demás es detalle. Estos cinco deciden si el sistema funciona o se cae:

| #   | Problema                        | Por qué es difícil                                                                                                      | Cómo lo resolvemos                                                                                                        |
| --- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Trabajo sin el usuario**      | Nada puede depender del navegador abierto. Un render dura más que cualquier petición HTTP.                              | Motor de workflows durable con estado en Postgres + cola persistente + workers desacoplados. §5                           |
| 2   | **Aislamiento entre proyectos** | Un fallo silencioso mezcla la estrategia de "Ropa infantil" con la de "Real Madrid", o publica en la cuenta equivocada. | Tres capas independientes: RLS en BD, `ProjectScope` en código, canarios en CI. §7                                        |
| 3   | **Coste**                       | Un agente que investiga cada 10 min y llama a un LLM en cada tick arruina el presupuesto en una semana.                 | Orquestación determinista + planificador adaptativo + router de modelos + libro de costes con freno. §8                   |
| 4   | **Confianza en la información** | Un agente que lee internet traga desinformación y, peor, **instrucciones inyectadas**.                                  | Tipado de afirmaciones, detección de contradicciones, y contenido externo tratado siempre como DATO, nunca como orden. §9 |
| 5   | **Publicar sin romper nada**    | Publicar es irreversible. Las plataformas banean automatización agresiva.                                               | `PUBLISH` siempre pasa por el motor de políticas + verificación de cuenta + rampa de confianza. §10                       |

## 3. Vista de componentes

```mermaid
flowchart TB
  subgraph Cliente
    UI["Next.js App Router<br/>Dashboard + Panel por proyecto"]
  end

  subgraph Control["Plano de control"]
    API["API / Server Actions"]
    POL["Policy Engine<br/>READ WRITE PUBLISH DELETE ADMIN"]
    BUD["Budget Guard"]
  end

  subgraph Nucleo["Núcleo"]
    ORCH["Orchestrator<br/>DAG determinista"]
    ENG["Workflow Engine<br/>runs · steps · retry · resume"]
    Q[("pgmq<br/>colas por prioridad")]
    SCH["Scheduler adaptativo"]
  end

  subgraph Agentes
    RES["Research · Trend · Strategy · Script"]
    VID["Video · Image · Audio"]
    SOC["Social · Analytics · Learning · Maintenance"]
  end

  subgraph Datos
    PG[("Postgres<br/>pgvector · pgmq · pg_cron")]
    OBJ[("Object Storage<br/>media")]
    SEC[("Credenciales cifradas")]
  end

  subgraph Exterior
    LLM["AI Gateway<br/>Opus · Sonnet · Haiku"]
    DRV["Google Drive"]
    SRC["Fuentes web / RSS / búsqueda"]
    PLT["YouTube · TikTok · IG · FB · X"]
    MED["Transcripción · Imagen · Voz"]
  end

  UI --> API --> POL --> ORCH
  API --> BUD
  ORCH --> ENG --> Q --> Agentes
  SCH --> ENG
  Agentes --> LLM
  Agentes --> PG
  Agentes --> OBJ
  RES --> SRC
  SOC --> PLT
  VID --> MED
  DRV --> ENG
  POL -.audita.-> PG
  SEC -.-> Agentes
```

## 4. Capas y reglas de dependencia

```
apps/web           →  UI + API. No contiene lógica de negocio.
packages/core      →  Dominio puro: entidades, casos de uso, PUERTOS (interfaces).
packages/adapters  →  Implementaciones de los puertos: Drive, YouTube, FFmpeg, Canva...
packages/agents    →  Agentes. Dependen de core, nunca de un adapter concreto.
packages/worker    →  Proceso de ejecución pesada (fase 3+). Reutiliza core y agents.
```

**Regla dura:** `core` no importa nada de `adapters` ni de `apps`. Toda integración externa entra por un puerto (`interface`). Esto es lo que hace que "añadir un proveedor nuevo" no sea una cirugía. Se verifica con una regla de lint de dependencias, no con buena voluntad.

## 5. Cómo trabaja sin el usuario

El latido no vive en el navegador ni en Vercel: vive en la base de datos.

```mermaid
sequenceDiagram
  participant CRON as pg_cron (cada minuto)
  participant TICK as /api/worker/tick
  participant SCH as Scheduler
  participant Q as pgmq
  participant W as Worker
  participant DB as Postgres

  CRON->>TICK: pg_net POST (asíncrono)
  TICK->>SCH: ¿qué toca ahora?
  SCH->>DB: SELECT schedules WHERE next_run_at <= now()
  SCH->>Q: encolar jobs (con prioridad)
  TICK->>Q: pop lote (visibility timeout)
  Q->>W: job
  W->>DB: SET LOCAL app.project_id
  W->>DB: persistir salida del paso + coste
  W->>Q: ack / retry / dead-letter
```

**Por qué `pg_cron` y no Vercel Cron:** Supabase programa la llamada HTTP al tick en Vercel. El horario no depende del plan de Vercel, pero ejecutar el tick sí depende de que ese endpoint esté disponible. No hay un Vercel Cron redundante en la configuración actual. GitHub Actions tiene un cron cada seis horas de respaldo exclusivo para el carril pesado, no para el tick completo.

**Por qué la cola es `pgmq` y no un servicio externo:** encolar el job y escribir el estado del paso ocurren en **la misma transacción**. Sin cola externa no hay estado dividido, no hay "el job se encoló pero la fila no se escribió". Esa clase de desincronización es el origen de la mayoría de bugs fantasma en sistemas así.

Ver [WORKFLOW_ENGINE.md](WORKFLOW_ENGINE.md) para la máquina de estados completa.

## 6. Los tres carriles de ejecución

No todo el trabajo es igual. Un puerto `Executor` con tres implementaciones:

| Carril   | Para qué                                              | Dónde corre                      | Estado       |
| -------- | ----------------------------------------------------- | -------------------------------- | ------------ |
| `inline` | Pasos cortos: fetch, extraer, clasificar, llamada LLM | Vercel Function (Fluid Compute)  | Implementado |
| `heavy`  | Sondar vídeo, extraer audio, renderizar               | GitHub Actions, **bajo demanda** | Implementado |
| `local`  | Material que no debe salir de la máquina              | PC de Alberto · **opt-in**       | Implementado |

Los carriles se nombran por la **naturaleza del trabajo**, no por la tecnología que lo ejecuta: `heavy` puede acabar en Actions, en un contenedor o en una máquina propia sin tocar un solo workflow. El antiguo `container` se renombró por eso.

`local` **no** es el destino del trabajo pesado. Existe solo por privacidad y nada lo usa por defecto: ContentOS trabaja con esa máquina apagada, y un pipeline que necesita el portátil encendido no es autónomo.

**Quién despierta a quién.** Una función serverless no puede hacer el trabajo largo —muere a los 300 s— pero es la única que mira la cola cada minuto. Así que es quien avisa: si hay trabajo en `heavy`, dispara un `repository_dispatch` y GitHub Actions lo drena. Sondear la cola con un cron cada quince minutos costaría ~5.760 min/mes contra un límite de 2.000, sin haber hecho nada útil. Detalle en [ADR-0020](ADR/0020-carriles-de-computo.md).

## 7. Aislamiento entre proyectos

Esto es lo que más me preocupa, y tu propio historial lo confirma: en DinerControl ya hubo que poner "tres cotas más" de aislamiento entre sedes y entre roles. Un fallo aquí no da error, da **silencio** — y te enteras cuando el contenido de una marca aparece en otra.

Tres capas independientes; ninguna confía en las otras:

1. **Base de datos (RLS).** Cada tabla lleva `project_id`. La app se conecta con un rol que **no** puede saltarse RLS. Cada transacción hace `SET LOCAL app.project_id`. Sin ese ajuste, las consultas devuelven cero filas — el modo de fallo es "no veo nada", no "lo veo todo".
2. **Código (`ProjectScope`).** Los repositorios no aceptan un `project_id` suelto: reciben un objeto `ProjectScope` que solo el orquestador puede construir, al arrancar un paso. Un agente no tiene forma de fabricarse uno de otro proyecto.
3. **CI (canarios).** Una suite que, para cada función de repositorio, intenta el acceso cruzado y **falla el build si alguno tiene éxito**. Corre en cada PR. Las reglas que nadie prueba dejan de ser reglas.

Además: credenciales resueltas por scope, índice vectorial filtrado por `project_id` en la propia consulta, y verificación del handle de destino antes de publicar (§10).

Detalle completo en [SECURITY.md](SECURITY.md).

## 8. Cómo no arruinarse

Cuatro mecanismos encadenados, del más barato al más caro:

1. **Orquestación determinista.** El 90% del pipeline es fijo. Un DAG en datos lo ejecuta sin gastar un token. El LLM se usa donde hay _juicio_, no para decidir qué paso va después. [ADR-0003](ADR/0003-orquestacion-determinista.md)
2. **Planificador adaptativo.** "Cada 10 minutos" no significa ejecutar todo cada 10 minutos. Cada fuente lleva su cadencia, su ETag/fingerprint y **backoff por rendimiento**: si N sondeos seguidos no traen nada nuevo, el intervalo se duplica hasta un techo; en cuanto hay hallazgo, se resetea. Una fuente muerta se apaga sola. [ADR-0007](ADR/0007-planificador-adaptativo.md)
3. **Router de modelos.** Clasificar, deduplicar y etiquetar va a Haiku. Analizar y guionizar, a Sonnet. Estrategia y síntesis de aprendizaje, a Opus. Por proyecto, con override manual. [ADR-0010](ADR/0010-router-de-modelos.md)
4. **Libro de costes con freno.** Cada llamada escribe en `cost_ledger` con proyecto, run, paso, agente, proveedor y modelo. El `BudgetGuard` se consulta **antes** de encolar y **antes** de llamar. Al 80% avisa, al 90% pausa lo no prioritario, al 100% para todo menos el carril crítico.

Estimaciones en [COSTS.md](COSTS.md).

## 9. Conocimiento en el que se puede confiar

Cada dato que entra se clasifica, no se acumula:

- **Tipo de afirmación**: `HECHO` · `OPINIÓN` · `INFERENCIA` · `PREDICCIÓN`. Campo obligatorio, extraído en la ingesta.
- **Procedencia**: fuente, URL, `published_at` (de la fuente) y `observed_at` (cuándo lo vimos). Nunca se confunden.
- **Caducidad**: `expires_at` para lo perecedero. Una tendencia de hace tres semanas no es una tendencia.
- **Contradicciones**: las afirmaciones se descomponen en `(sujeto, predicado, objeto)`. Si entra una que choca con otra vigente, se crea un registro de contradicción en lugar de sobrescribir en silencio.
- **Deduplicación**: hash de contenido + similitud vectorial. Lo repetido sube el contador de evidencia; no crea ruido.

Esto es lo que permite responder de verdad a _"¿qué encontraste sobre vacas en las últimas 10 horas?"_ con citas, y no con una alucinación bien redactada.

## 10. Publicar: lo único verdaderamente irreversible

- `PUBLISH` **siempre** pasa por el `PolicyEngine`, incluso con `AUTONOMÍA = COMPLETA`.
- **Verificación de destino**: antes de publicar se comprueba que el handle que devuelve el token coincide con el declarado en `social_accounts` del proyecto. Si no coincide, se aborta. Esto es lo que hace imposible el "publicó en la cuenta equivocada".
- **Rampa de confianza** (§12): la autonomía no es un interruptor, es un nivel que sube con historial.
- Las plataformas pueden interpretar la automatización agresiva como spam. Empezamos con humano en el bucle. [ADR-0013](ADR/0013-publicacion-hitl.md)

## 11. Representación intermedia de vídeo (EDL)

El Video Agent **no llama a ffmpeg**. Produce un _timeline_ declarativo en JSON — cortes, subtítulos, B-roll, overlays, música — y un compilador determinista lo traduce a ffmpeg.

Por qué importa, en concreto:

- Un timeline → **muchos formatos** (9:16, 1:1, 16:9) sin volver a pensar.
- Cambiar un subtítulo **no vuelve a gastar LLM**: se recompila.
- Un render que falla al 80% **reanuda por segmentos**, no desde cero.
- El timeline es revisable y editable por ti _antes_ de gastar minutos de CPU.

[ADR-0006](ADR/0006-edl-intermedia.md)

## 12. Lo que he cambiado respecto a tu documento

Doce puntos donde me he apartado de lo que pedías o he añadido algo que faltaba:

| #   | Cambio                                          | Motivo                                                                                                              |
| --- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| 1   | Carpeta hermana, no subcarpeta de DinerControl  | Sus `workspaces: ["apps/*","packages/*"]` absorberían el proyecto. [ADR-0001](ADR/0001-aislamiento-dinercontrol.md) |
| 2   | Orquestador determinista, LLM solo en las hojas | Un orquestador-LLM es caro, lento y no reproducible                                                                 |
| 3   | EDL como capa intermedia de vídeo               | Multiformato gratis, reanudación real, iteración sin LLM                                                            |
| 4   | Planificador adaptativo en vez de cron fijo     | Tu §5 lo pedía en espíritu; esto lo hace medible                                                                    |
| 5   | **Defensa contra inyección de prompts**         | **No estaba en tu documento y es crítico**                                                                          |
| 6   | Humano en el bucle para PUBLISH por defecto     | Riesgo de baneo y de daño reputacional irreversible                                                                 |
| 7   | Presupuesto como entidad de primera clase       | Sin freno, la autonomía se convierte en factura                                                                     |
| 8   | Adobe/Photoshop aplazado                        | Es oferta empresarial; sustituto viable con `sharp` + ffmpeg                                                        |
| 9   | X (Twitter) reevaluado, no descartado           | Su API de escritura tiene coste que puede no compensar                                                              |
| 10  | Tipado de afirmaciones + contradicciones        | Convierte "investigación" en algo consultable y auditable                                                           |
| 11  | Monorepo propio con `packages/core`             | El worker pesado de fase 3 reutiliza el dominio sin duplicarlo                                                      |
| 12  | Autonomía como **rampa**, no como interruptor   | Ver abajo                                                                                                           |

**La rampa de confianza** — la adición de la que estoy más convencido. `AUTONOMÍA` no es `SUPERVISADA | COMPLETA`. Es un nivel por proyecto **y por tipo de acción**:

```
Nivel 0   Propone. Tú ejecutas.
Nivel 1   Prepara y deja en borrador. Tú apruebas de un clic.
Nivel 2   Ejecuta y te avisa. Ventana de deshacer de N minutos.
Nivel 3   Ejecuta en silencio. Solo informa en el resumen.
```

Una acción sube de nivel cuando acumula K aprobaciones consecutivas sin corrección. Baja **de golpe** ante un rechazo o un incidente. Así la autonomía se gana con datos en vez de configurarse a ciegas, y el sistema es útil desde el día uno sin ser peligroso.

## 13. Documentos hermanos

| Documento                                | Contenido                                                 |
| ---------------------------------------- | --------------------------------------------------------- |
| [DATA_MODEL.md](DATA_MODEL.md)           | Esquema completo, DDL, RLS                                |
| [AGENTS.md](AGENTS.md)                   | Contrato de agente, los 12 agentes, router de modelos     |
| [WORKFLOW_ENGINE.md](WORKFLOW_ENGINE.md) | Máquina de estados, reintentos, reanudación, DAGs         |
| [SECURITY.md](SECURITY.md)               | Aislamiento, secretos, políticas, inyección de prompts    |
| [CLOUD.md](CLOUD.md)                     | Infraestructura, despliegue, convivencia con DinerControl |
| [INTEGRATIONS.md](INTEGRATIONS.md)       | Cada integración externa, con lo que hay que verificar    |
| [ROADMAP.md](ROADMAP.md)                 | 8 fases con criterios de aceptación                       |
| [COSTS.md](COSTS.md)                     | Estimación mensual y palancas de ahorro                   |
| [RISKS.md](RISKS.md)                     | Riesgos ordenados por daño esperado                       |
| [ADR/](ADR/)                             | Decisiones arquitectónicas, una por archivo               |
