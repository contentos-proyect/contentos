# El sistema operativo de contenido

> Auditoría y decisiones del **12 de septiembre de 2026**. 496 pruebas en verde.

## Qué se pidió

Que «gestiona el contenido de este proyecto durante los próximos treinta días»
funcione de punta a punta: investigar, decidir una estrategia, planificar treinta
días, idear, generar (imagen primero, luego vídeo, audio, voz, subtítulos, texto
y etiquetas), criticarse, programar, publicar, medir, aprender y reordenar el
plan con lo aprendido. Con varios proveedores por capacidad, sin depender
estructuralmente de ninguna empresa, y sin gastar un céntimo sin permiso.

## Qué ya existía

La primera conclusión de la auditoría es la más importante: **casi toda la
arquitectura pedida ya estaba construida**, con otros nombres. Lo que faltaba no
eran cimientos, era una pieza concreta y un inventario honesto.

| Pieza que se pidió                | Dónde estaba ya                                             | Estado                                     |
| --------------------------------- | ----------------------------------------------------------- | ------------------------------------------ |
| Registro de proveedores           | tres listas separadas, una por capa                         | unificado hoy en `packages/core/providers` |
| Router con respaldo               | `packages/adapters/models/router`                           | funciona, ordenado por coste               |
| Router multimedia                 | `packages/media/ports` → `chooseProvider`                   | funciona: privacidad → cupo → dinero       |
| Estados de salud                  | tabla `integration_health` + `isAvailable()`                | funciona                                   |
| Optimización de coste             | `cost_ledger`, `budgets`, pestillo `ALLOW_PAID_MODELS`      | funciona                                   |
| Gestor de credenciales            | `packages/core/crypto` + tabla `credentials` (por proyecto) | funciona, cifrado con `CONTENTOS_KEK`      |
| Niveles de autonomía              | `packages/core/capabilities` (ADR-0013), niveles 0-3        | funciona                                   |
| Freno global                      | aprobaciones + `ALWAYS_REQUIRE_APPROVAL`                    | funciona                                   |
| Cola, planificador, carril pesado | `packages/engine` + GitHub Actions (ADR-0020)               | funciona                                   |
| Fábrica multiformato              | `packages/agents/content` + `packages/video/templates`      | funciona                                   |
| Motor de vídeo                    | FFmpeg + Remotion 4.0.515, ya instalados                    | funciona                                   |
| Publicación con DRY_RUN           | `packages/publish` + canal de prueba                        | funciona; en vivo espera OAuth             |
| Memoria del proyecto              | `knowledge_items`, `learnings`, `link_analyses`             | funciona                                   |
| Aprendizaje                       | estadística sobre `publication_metrics`                     | escrito; sin datos hasta que haya OAuth    |

Por eso no se ha reconstruido nada. Lo que se hizo fue cerrar la brecha entre lo
que el sistema **es** y lo que el sistema **dice de sí mismo**.

## El problema que la auditoría encontró

ContentOS hablaba con proveedores desde tres sitios: el router de modelos, la
pila multimedia y el lector de capturas que se construyó esta misma semana. La
pantalla de Configuración mostraba los dos primeros. **Cuatro proveedores de
visión estaban trabajando sin aparecer en la única pantalla cuyo trabajo es decir
qué hay conectado.** No era un fallo de la pantalla: era que nadie sabía el total.

La respuesta es `packages/core/src/providers.ts`: un catálogo que declara qué
existe, qué sabe hacer, qué variables lo encienden y si está construido o solo
previsto. No construye nada y no llama a nadie; el inventario y el estado son
cosas distintas y quien comprueba si un proveedor responde sigue siendo su
propio `isAvailable()`.

Un catálogo escrito a mano envejece en silencio, así que hay tres pruebas que lo
impiden:

- `apps/web/lib/catalogo.test.ts` construye las tres capas con todas las
  variables puestas y exige que **cada proveedor registrado tenga ficha** y que
  **cada ficha marcada como construida la construya alguien**. En su primera
  ejecución encontró que el proveedor de texto de Google se registra como
  `google-ai-studio` y el catálogo lo llamaba `gemini`.
- `packages/core/src/providers.test.ts` exige que **toda capacidad sin un solo
  proveedor construido aparezca en `HUECOS`**. Así no se puede declarar una
  capacidad y dejarla vacía sin que la pantalla lo cuente.
- Y que lo no construido explique **por qué**: una ficha sin construir y sin
  motivo es una tarea olvidada disfrazada de decisión.

## Lo que falta

Está en `HUECOS`, en el mismo fichero, y se ve en Configuración → «Qué falta por
construir». Resumido:

1. **El plan de contenido.** No existe la entidad. Hay ideas, guiones y
   publicaciones, pero nada que agrupe treinta días con objetivos y los reordene
   según lo que funcione. Es la pieza que convierte ContentOS en autónomo.
2. **Guardar ficheros.** No hay almacén de objetos, así que no se puede subir una
   imagen desde el navegador ni conservar lo generado.
3. **Editar y componer imágenes.** Generar tiene puerto y un proveedor; editar,
   recortar y componer no existen.
4. **Crear vídeo desde un texto.** FFmpeg y Remotion montan lo que se les da, que
   no es lo mismo que crear un plano.
5. **Poner voz.** Ni puerto ni proveedor.
6. **Métricas reales.** Escritas y vacías. Espera la app de Meta.

## Decisiones, con su motivo

**No se reconstruye nada.** Cada pieza de la tabla de arriba se reutiliza. Lo
único que se sustituyó fue la ignorancia mutua entre las tres capas.

**Un catálogo, no tres listas.** Cada capa sigue construyendo lo suyo: el
catálogo no decide, inventaría. Centralizar la construcción habría obligado al
lector de capturas a renunciar a lo que necesita y el router no tiene (elegir
modelo por modalidad, cupos por modelo y por día, releer cuando un modelo se
inventa la cuenta).

**FFmpeg y Remotion antes que cualquier API de vídeo de pago.** Ya están
instalados, corren donde queramos y no cobran. **Shotstack, Creatomate y
JSON2Video no se integran**: montan vídeo, que es exactamente lo que esos dos ya
hacen. Pagar por ello sería comprar un duplicado y añadir una cola ajena, un
proveedor de pago y un punto de fallo más.

**CapCut no se integra**: no hay API pública verificable (comprobado el
12/09/2026). Lo que circula son automatizaciones de su interfaz, y no se
construye contra una API que no se puede leer.

**Cloudinary es el candidato de almacén, por el almacén.** No por el vídeo. Cubre
un hueco que hoy no cubre nadie: una URL pública para un fichero.

**Las pasarelas de terceros entran por variables, no por adaptador.** Cualquier
intermediario que hable el formato de OpenAI se configura con
`AI_GATEWAY_BASE_URL`, `AI_GATEWAY_API_KEY` y su modelo, y entra en la rueda sin
tocar código. No se escribe un adaptador para ninguna en concreto porque su
catálogo cambia sin avisar y sin documentación oficial estable no hay nada que
verificar. **Lo que se manda por una pasarela de terceros sale del proyecto**, y
varias advierten que en su ruta gratuita conservan las peticiones y entrenan con
ellas: el aviso está junto a la variable, en `.env.example`.

**DeepSeek se registra de pago y con el pestillo cerrado.** Verificado el
12/09/2026: no tiene plan gratuito, `deepseek-flash` lee imágenes y cuesta
0,15 $/M de entrada y 0,60 $/M de salida en horas valle, y `deepseek-v4-pro` no
lee imágenes. Tener la clave puesta no gasta nada: hace falta abrir
`ALLOW_PAID_MODELS` a mano.

**Nunca se escribe el nombre de un modelo como dependencia.** Los proveedores
retiran modelos con fecha —Google apaga `gemini-omni-flash-preview` el 30 de
septiembre de 2026— así que el lector pregunta `/models`, ordena por preferencia
con expresiones regulares y guarda una `reserva` de alias que el proveedor
mantiene (`gemini-flash-latest`). Por eso las novedades de esta semana no exigen
ni una línea: los modelos nuevos entran solos el día que aparecen en el catálogo
del proveedor.

**Lo medido manda sobre lo recomendado.** Groq salió del lector de capturas
porque su qwen se inventó la cuenta en las tres lecturas que hizo. Nemotron 3
Nano Omni y Gemma 4 26B A4B ya son alcanzables por OpenRouter y están
**deliberadamente** como respaldo: el nano transcribió un pie de Instagram como
«Impresos; Obcciones; Menosajes». Siguen en la cadena porque leer mal es mejor
que no leer, y marcados como poco fiables para que el análisis no los tome al pie
de la letra.

## Runtimes de agentes

La **Agents API de OpenAI** (beta, septiembre de 2026) es un runtime de agentes
gestionado, con sesiones duraderas y compactación de contexto. No sustituye al
orquestador: ContentOS ya tiene cola, corredor, planificador, carril pesado,
reintentos, aislamiento por proyecto y libro de costes, y todo eso funciona sin
depender de nadie. Encajaría como **un runtime más**, detrás de la misma
interfaz, el día que haya una tarea que no quepa en una función de 300 segundos y
no valga la pena mandar al carril pesado. Es de pago, así que entraría bajo el
mismo pestillo. No se construye ahora: sin plan de contenido no hay nada que
orquestar de otra forma.

## Lo siguiente: el plan de contenido

Es la pieza que falta para que la frase del principio funcione. Diseño acordado,
para la sesión siguiente:

- **Migración 0015**: `content_plans` (proyecto, rango de fechas, objetivo,
  estado, versión) y `content_plan_slots` (plan, fecha, canal, formato, tema,
  estado, idea, publicación, porqué). El `porqué` de cada hueco se guarda: un
  plan que no explica por qué puso un reel el martes no se puede criticar.
- **Agente planificador**: de los hallazgos y el estilo aprendido saca el plan;
  no inventa cifras (el guardarraíl de citas ya existe y se reutiliza).
- **Bucle de adaptación**: al cerrarse una métrica, el plan se reordena y se
  guarda **una versión nueva**, nunca se sobrescribe. Así se puede ver qué
  cambió el sistema y por qué, que es la única forma de confiar en que aprende.
- **Nivel de autonomía**: el plan se propone en nivel 1, se ejecuta solo en
  nivel 2 y solo publica en vivo en nivel 3 con `PUBLISH_LIVE`.
- **Pantalla de calendario**: treinta días, con el porqué de cada hueco visible.

Después, por orden: el almacén de objetos (desbloquea subir imágenes desde el
navegador), las patas que le faltan al motor de imagen, y la generación de vídeo
por las rutas gratuitas de OpenRouter **una vez leída su API**.

## Qué hace falta de Alberto

| Para qué                     | Qué hay que hacer                                                | Cuesta                       |
| ---------------------------- | ---------------------------------------------------------------- | ---------------------------- |
| Leer capturas (ya funciona)  | nada: `GOOGLE_AI_API_KEY` ya está                                | gratis                       |
| Más lectores de respaldo     | `MISTRAL_API_KEY`, `OPENROUTER_API_KEY`                          | gratis                       |
| Transcribir y generar imagen | `GROQ_API_KEY`, `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN` | gratis                       |
| Guardar ficheros             | cuenta de Cloudinary → `CLOUDINARY_URL`                          | gratis                       |
| Métricas y publicar en vivo  | app de Meta aprobada y dominio verificado                        | gratis, pero lo aprueba Meta |
| Vídeo o voz generados        | nada todavía: primero hay que leer las APIs                      | —                            |

Nada de esto se contrata, activa ni consume sin pedirlo antes.

## Separación

ContentOS no comparte con ningún otro proyecto código, base de datos, variables,
secretos, credenciales, repositorio, despliegue, colas ni cuentas de proveedor.
Una caída, un límite o un gasto de ContentOS no puede afectar a nada más. La
pantalla de Configuración lo dice en voz alta porque es una promesa que conviene
poder comprobar.
