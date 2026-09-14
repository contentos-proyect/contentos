# Retomar

> **Este fichero es el mecanismo de continuidad del proyecto.** Si una sesión se
> corta, se compacta o se cambia de conversación, esto es lo único que sobrevive.
> Se actualiza **después de cada hito**, antes de empujar. Si algo no está aquí,
> para la sesión siguiente no existe.
>
> La narración de por qué se hizo cada cosa está en [docs/DIARIO.md](docs/DIARIO.md).
> Aquí solo va el **estado**.

---

## 1. Estado actual

**14 de septiembre de 2026.** Rama `main` en `contentos-proyect/contentos`
(privado). Todo commiteado. Comprobar con `git status` y `git log -3` antes de
nada: el último commit puede estar sin empujar.

El sistema **funciona entero en local y no ha tocado nunca un servicio real.**
Las once fases están escritas, con 1033 pruebas en verde —incluida la travesía
entera de punta a punta ([§9](#9-tests))—, y cada integración externa está
probada contra dobles construidos desde la documentación oficial.
Ninguna credencial está configurada: **no existe `.env.local` en este equipo**.

Eso es lo que separa hoy «está hecho» de «funciona»: no falta código, faltan
claves y un despliegue. Ver [§7](#7-credenciales-pendientes) y
[§11](#11-estado-de-despliegue).

En la base local hay dos proyectos: _Vacas_, con investigación autónoma activa y
60 hallazgos reales de un RSS público, y _Ropa infantil_, vacío, que sirve de
testigo del aislamiento.

---

## 2. Arquitectura

Turborepo. `apps/web` (Next.js 16, puerto 3100) y ocho paquetes:

| Paquete             | Qué es                                                      |
| ------------------- | ----------------------------------------------------------- |
| `packages/core`     | Tipos, cifrado de credenciales, utilidades compartidas      |
| `packages/db`       | Esquema, migraciones, cliente (PGlite en local, pg en nube) |
| `packages/engine`   | El motor: cola propia, pasos, ciclos, aprobaciones          |
| `packages/agents`   | Los ciclos de verdad: investigar, escribir, planificar…     |
| `packages/adapters` | Modelos de lenguaje y visión: router y proveedores          |
| `packages/media`    | Imagen, transcripción, OCR                                  |
| `packages/publish`  | Puertos de publicación (YouTube real, ensayo)               |
| `packages/video`    | EDL → Remotion/FFmpeg → MP4                                 |

Tres ideas sostienen el resto, y conviene entenderlas antes de tocar nada:

- **La orquestación es determinista** ([ADR-0003](docs/ADR/0003-orquestacion-determinista.md)).
  Los modelos escriben texto; qué se ejecuta y en qué orden lo decide código.
- **El aislamiento entre proyectos es criptográfico, no una cláusula `where`**
  ([ADR-0008](docs/ADR/0008-gestion-de-secretos.md)). Cada credencial se cifra
  atada a `proyecto + proveedor + etiqueta`: copiar la fila a otro proyecto no
  sirve, porque no descifra.
- **Publicar pasa por una persona** ([ADR-0013](docs/ADR/0013-publicacion-hitl.md))
  y además por un pestillo de entorno (`PUBLISH_LIVE`). Son dos cierres
  independientes a propósito.

El registro de módulos (`apps/web/lib/modules.ts`) es la única fuente sobre qué
pantallas existen, y `apps/web/lib/rutas.test.ts` lo comprueba contra las
carpetas: ningún enlace del producto lleva a un 404.

---

## 3. Objetivos

**Lo que ContentOS tiene que llegar a hacer:** gestionar el contenido de varias
marcas durante treinta días seguidos sin que nadie mire —investigar, planificar,
escribir, generar imagen y vídeo, y dejarlo listo para publicar—, parándose solo
donde se ha decidido que se pare: antes de gastar dinero y antes de sacar algo a
internet.

**La fase de ahora no es ampliar, es estabilizar**: dejar la CI en verde por
construcción, verificar cada integración contra su servicio real, y llevar el
circuito completo de punta a punta una vez. Lo último ya está hecho **en local**
([§9](#9-tests)); falta repetirlo con las credenciales puestas.

---

## 4. Hecho

| Fase                   | Estado                                                      |
| ---------------------- | ----------------------------------------------------------- |
| 0 · Cimientos          | completa                                                    |
| 1 · Fundación          | completa                                                    |
| 2 · Investigación      | completa · **Drive barre solo; falta conectar la cuenta**   |
| 3 · Ingesta multimedia | completa · se sube desde el navegador hasta 8 MB            |
| 4 · Motor de vídeo     | completa: Remotion + FFmpeg                                 |
| 5 · Contenido          | completa: ideas, guiones y textos, con guardarraíles        |
| 6 · Publicación        | motor + **YouTube** + el vídeo enlazado · falta subirlo     |
| 7 · Aprendizaje        | completa: métricas y análisis · faltan datos que analizar   |
| 8 · Plan de 30 días    | completa: plan versionado, adaptación y calendario          |
| 9 · Imagen             | genera y adapta a los cuatro lienzos · **clave Cloudflare** |
| 10 · GINO              | completa: entiende, traduce lo raro, responde y ejecuta     |
| **Producto (web)**     | **14 pantallas conectadas al motor**                        |

Además, del 13 al 14 de septiembre (detalle en [docs/DIARIO.md](docs/DIARIO.md)):
generación de imagen de punta a punta, GINO completo, subida desde el navegador,
adaptación a lienzos, rótulos y collages, barrido de Drive, adaptador real de
YouTube, el vídeo enlazado a su guion, la bandeja que enseña qué va a soltar,
el modo autónomo llegando hasta la bandeja, el calendario dejando de mentir y el
rechazo cancelando de verdad.

Y el 14: la CI arreglada de raíz ([§10](#10-estado-de-ci)) y `npm run doctor`
([§7](#7-credenciales-pendientes)).

---

## 5. Pendiente

Por orden de lo que desbloquea:

1. **Poner las credenciales.** Guía exacta en
   [docs/ACCIONES_DE_ALBERTO.md](docs/ACCIONES_DE_ALBERTO.md).
2. **Desplegar**: Supabase + Vercel + activar el reloj de pg_cron.
3. **Verificar cada integración contra su servicio real**, con `npm run doctor`
   y después con el trabajo de verdad.
4. **Repetir la travesía contra servicios reales.** El recorrido completo —del
   proyecto vacío a la pieza publicada, con un rechazo y una pausa por medio— ya
   corre en local con dobles en los bordes ([§9](#9-tests)). Lo que falta es el
   mismo camino con las credenciales puestas, subiendo un peldaño cada vez:
   ensayo → arenero → real sin destruir nada → real con aprobación.
5. **La primera subida real a YouTube**, con `PUBLISH_LIVE` apagado.

Lo que **ya no** está aquí, y por qué: de los tres arreglos de
[§14](#14-errores-conocidos), el del recuento de proveedores era un error mío de
auditoría (E2, nunca existió), el de la visión en dos capas es deliberado y está
registrado (E3, [ADR-0029](docs/ADR/0029-dos-capas-de-vision.md)), y la hora del
plan (E1) es función nueva, no estabilización: vive en
[§17](#17-proximas-acciones-prioritarias).

---

## 6. Bloqueadores

Clasificados por quién puede resolverlos.

| #   | Bloqueador                                             | Tipo               | Quién      |
| --- | ------------------------------------------------------ | ------------------ | ---------- |
| B1  | El token no lee Actions: no puedo ver los fallos de CI | D · credencial     | Alberto    |
| B2  | No existe `.env.local`: cero credenciales              | B · manual         | Alberto    |
| B3  | Supabase: la cuota gratuita está agotada, no cabe otro | E · infra          | Alberto    |
| B4  | No hay instalación en Vercel                           | E · infra          | Alberto    |
| B5  | El reloj (pg_cron) está escrito pero no activado       | E · infra          | Alberto    |
| B6  | Meta exige revisión de app para publicar               | C · aprobación     | Meta       |
| B7  | TikTok publica en privado hasta pasar auditoría        | C · aprobación     | TikTok     |
| B8  | La API de vídeo de OpenRouter está sin verificar       | F · disponibilidad | yo, con B2 |

**B1 está medido, no supuesto.** El token de este repositorio contesta `200` en
`/repos/contentos-proyect/contentos` y `403` en `/actions/runs`,
`/actions/workflows` y `/commits/{sha}/check-runs`. Por eso la investigación de
la CI del 13 y el 14 hubo que hacerla reconstruyendo cada commit en una copia de
trabajo y pasándole prettier a mano, en vez de leer el registro.

**B3 también está medido, y es peor de lo que parecía.** No es «falta crear el
proyecto»: **no cabe**. Consultado el 14/09/2026 contra su cuenta (solo lectura):
la organización `sanguialbertcod@gmail.com's Org` está en plan **free** y tiene
**dos proyectos activos**, `DinerControl` y `dinercontrol-prod`. El plan gratuito
de Supabase da derecho a dos proyectos activos por usuario propietario, contados
sobre todas sus organizaciones —los pausados no cuentan—, así que crear otra
organización no lo esquiva
([FAQ de facturación](https://supabase.com/docs/guides/platform/billing-faq),
verificada ese día). Las cuatro salidas posibles están escritas en el punto 7 de
[docs/ACCIONES_DE_ALBERTO.md](docs/ACCIONES_DE_ALBERTO.md) y **todas son
decisión suya**: pausar un proyecto de DinerControl (que yo no toco), pagar Pro,
buscar otro Postgres que traiga `pgvector` + `pgmq` + `pg_cron` + `pg_net` —sin
verificar eso no se propone ninguno—, o seguir en PGlite y sin reloj.

Esto arrastra a **B4 y B5**: sin base en la nube, la instalación de Vercel no
tiene a qué conectarse y el reloj no tiene dónde vivir. La tanda «una tarde» de
la guía **no se puede terminar hoy**, y así está dicho allí.

Nada de lo tipo A (que pueda resolver yo solo) queda abierto.

---

## 7. Credenciales pendientes

**Todas.** `npm run doctor` del 14/09/2026: **0 verificadas · 0 configuradas ·
0 rechazadas · 18 sin configurar**.

La guía con URL oficial, navegación de panel, nombre exacto de variable, dónde
se pone, fallo común y qué línea tiene que salir después está en
**[docs/ACCIONES_DE_ALBERTO.md](docs/ACCIONES_DE_ALBERTO.md)**. Aquí solo el
inventario:

| Bloque          | Variables                                                                 | Sin ella no hay…            |
| --------------- | ------------------------------------------------------------------------- | --------------------------- |
| Cifrado         | `CONTENTOS_KEK`                                                           | ninguna cuenta conectada    |
| Base de datos   | `DATABASE_URL`                                                            | nada fuera de este portátil |
| Texto y visión  | `GOOGLE_AI_API_KEY` `GROQ_API_KEY` `OPENROUTER_API_KEY` `MISTRAL_API_KEY` | modelos                     |
| Imagen y audio  | `CLOUDFLARE_ACCOUNT_ID` `CLOUDFLARE_API_TOKEN`                            | imágenes                    |
| Carril pesado   | `GITHUB_REPOSITORY` `GITHUB_DISPATCH_TOKEN`                               | vídeo largo automático      |
| Cuentas (OAuth) | `GOOGLE_*` `META_*` `TIKTOK_*`                                            | publicar                    |
| Reloj           | `WORKER_SECRET`                                                           | que el motor avance solo    |
| Pestillos       | `PUBLISH_LIVE` `ALLOW_PAID_MODELS`                                        | (cerrados a propósito)      |

**No se toca ninguna credencial de DinerControl, en ningún sentido**
([ADR-0022](docs/ADR/0022-vecindad-sin-dependencia.md)).

---

## 8. Integraciones externas pendientes

Estado según el vocabulario de [§32 del encargo](docs/ACCIONES_DE_ALBERTO.md#vocabulario-de-estados):

| Integración             | Estado              | Qué falta para subir de estado            |
| ----------------------- | ------------------- | ----------------------------------------- |
| Cloudflare Workers AI   | **IMPLEMENTADO**    | las dos variables → `npm run doctor`      |
| Google AI Studio        | **IMPLEMENTADO**    | la clave → `npm run doctor`               |
| Groq                    | **IMPLEMENTADO**    | la clave → `npm run doctor`               |
| OpenRouter              | **IMPLEMENTADO**    | la clave → `npm run doctor`               |
| Mistral                 | **IMPLEMENTADO**    | la clave → `npm run doctor`               |
| Google Drive            | **IMPLEMENTADO**    | OAuth + conectar la cuenta                |
| YouTube                 | **IMPLEMENTADO**    | OAuth + una subida con `PUBLISH_LIVE` off |
| Meta                    | **IMPLEMENTADO**    | app + dominio + su revisión (B6)          |
| TikTok                  | **IMPLEMENTADO**    | app + su auditoría (B7)                   |
| Supabase                | **IMPLEMENTADO**    | crear el proyecto (B3)                    |
| GitHub Actions (pesado) | **IMPLEMENTADO**    | el token en `.env.local` (B1)             |
| Sentry                  | **IMPLEMENTADO**    | crear el proyecto                         |
| OpenRouter (vídeo)      | **NO IMPLEMENTADO** | verificar antes su documentación (B8)     |

**Ninguna ha pasado de IMPLEMENTADO.** Ninguna ha hablado nunca con su servicio.

El registro de verificación de [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md) §9
solo tiene rellenas las filas de Drive y YouTube. Rellenarlo **antes** de tocar
una integración no es burocracia: YouTube es la prueba de que sirve —la cuota
que se daba por buena estaba mal por dieciséis.

---

## 9. Tests

**1033 pruebas en 55 ficheros**, todas en verde. Cifra sumada de la última
ejecución de `npm test` (14/09/2026, nueve paquetes). Las cinco puertas de
`npm run verify` pasaron ese mismo día: 28/28 tareas de turbo, salida 0.

```bash
npm test            # solo las pruebas
npm run verify      # las cinco puertas, lo mismo que corre la CI
npm run verify:rapido   # sin pruebas ni build (es lo que corre el pre-push)
```

### La travesía de punta a punta

[`packages/agents/src/e2e.test.ts`](packages/agents/src/e2e.test.ts) recorre el
circuito entero **con un solo proyecto que va viviendo hacia delante**: no borra
tablas entre etapas ni siembra a mano lo que debería haber dejado la anterior.
Esa forma es el punto: todas las demás pruebas de base de datos empiezan
limpiando y plantando sus propias condiciones, así que ninguna puede cazar un
desajuste entre lo que una etapa **escribe** y lo que la siguiente **espera**.
Los dobles están solo en los bordes —la red, el modelo, el motor de vídeo— y el
publicador es el de ensayo de verdad, no un simulacro.

| Etapa | Qué protege                                                                                         |
| ----- | --------------------------------------------------------------------------------------------------- |
| **A** | Un proyecto recién creado está vacío y **no se rellena solo**: sin fuentes no hay ni una petición.  |
| **B** | Con una fuente, la investigación deja hallazgos **con procedencia** (`source_id` en todos).         |
| **C** | El freno para un ciclo **en vuelo**, y al soltarlo sigue donde estaba, sin repetir lo ya hecho.     |
| **D** | Un rechazo cancela el envío y **veinte vueltas después sigue cancelado**: nunca vuelve a `planned`. |
| **E** | El día siguiente sigue el **mismo** plan y saca la pieza del hueco que toca; no replanifica.        |
| **F** | Con el visto bueno, la pieza sale al canal conectado y queda con su `external_id`.                  |
| **G** | Una segunda vuelta el mismo día **no publica nada otra vez** (idempotencia).                        |
| **H** | El ciclo de aprendizaje mide lo que hay —nada— y **no concluye nada**.                              |
| **I** | El proyecto vecino no se ha enterado de nada: nueve tablas a cero.                                  |

Dos detalles que costaron encontrar y conviene no perder:

- **La pausa de C solo es real si el ciclo está a medias.** Un tick drena el
  carril entero ([`tick.ts:132-144`](packages/engine/src/tick.ts)), así que
  contar ticks nunca deja nada a mitad. La prueba drena solo `inline` y deja el
  `video.render` del carril pesado en cola: esa es la forma de producción, no un
  truco de laboratorio.
- **H no es un hueco, es la respuesta correcta.** `DryRunPublisher.metrics()`
  devuelve `null` a propósito ([`dryrun.ts:63-74`](packages/publish/src/dryrun.ts)):
  publicado en ninguna parte, visto por nadie. Unas cifras inventadas acabarían
  cambiando cómo escribe el sistema de verdad. Es el **ESPERANDO DATOS REALES DE
  PLATAFORMA** escrito como aserción en vez de como carencia.

Lo que **no** cubren, y hay que saberlo:

- **Ninguna prueba toca un servicio real.** Todos los dobles están construidos
  desde la documentación oficial, no grabados de respuestas reales.
- **La cola no se ha probado contra Postgres de verdad con varias conexiones.**
  PGlite serializa las transacciones, así que `SKIP LOCKED` se ejercita pero la
  carrera no se reproduce ([ADR-0016](docs/ADR/0016-pglite.md)).
- **El corredor pesado nunca ha corrido en GitHub Actions**, solo sus piezas
  por separado.
- **La travesía nunca ha corrido contra servicios reales.** Cubre el circuito
  entero, pero con dobles en los bordes; el mismo camino con credenciales
  puestas sigue pendiente ([§5](#5-pendiente), punto 4).

---

## 10. Estado de CI

| Qué                                   | Estado                                 |
| ------------------------------------- | -------------------------------------- |
| `npm run verify` en local             | ✅ verde, cinco puertas, 14/09         |
| GitHub Actions en `9d728b4`/`ccc9a41` | ⚠️ **sin confirmar** — no puedo leerlo |

**La causa raíz de las siete ejecuciones rojas del 13 y el 14 está cerrada, y
era una sola.** `npm run verify` corría tres puertas (`lint typecheck test`) y el
fichero de la CI corría cinco: `format:check` y `build` vivían solo allí. Cada
ejecución roja falló en el primer paso, `format:check`, sin llegar nunca a las
demás. Un fichero mal formateado pasaba la verificación local en verde y lo
tumbaba la CI media hora después, por correo, de madrugada.

El arreglo va en tres capas, para que no vuelva a pasar:

1. `verify` corre ahora las cinco puertas.
2. `ci.yml` no ejecuta ninguna por su cuenta: llama a `npm run verify`. Una sola
   lista, por construcción.
3. `scripts/paridad-ci.mjs` tumba la verificación si `ci.yml` vuelve a ejecutar
   algo que no sea `npm ci` o `npm run verify`, o si `verify` pierde una puerta.
   Corre como primer paso del propio `verify`, o sea también dentro de la CI:
   el vigilante se vigila.

Más el gancho `.githooks/pre-push`, versionado, que instala solo `npm install`.

⚠️ **Lo que sigue abierto:** no puedo comprobar que GitHub esté en verde (B1).
Mientras tanto se mira a mano:
https://github.com/contentos-proyect/contentos/actions

---

## 11. Estado de despliegue

**No hay despliegue.** Nada corre fuera de este portátil.

- **Base de datos:** PGlite en `./.data/contentos`, dentro del proceso de Node.
- **Web:** solo `npm run dev` en el puerto 3100.
- **Reloj:** escrito (migración `0014`, `app.reloj_latir()`) y **no activado**.
  El motor solo avanza cuando alguien abre la web o corre `npm run worker`.

**El reloj NO es un cron de Vercel**, y es a propósito
([ADR-0023](docs/ADR/0023-presupuesto-vercel.md)): `apps/web/vercel.json` no
tiene ninguna clave `crons`. Es pg_cron dentro de Supabase preguntando a la base
cada 5 minutos y llamando a la web solo si hay trabajo. Los frenos (15 min entre
llamadas, 60 si el trabajo pendiente es del carril pesado, 48 llamadas al día)
viven en la base, no en el código de la función. El SQL exacto de activación
está en [docs/ACCIONES_DE_ALBERTO.md](docs/ACCIONES_DE_ALBERTO.md#9-el-reloj-que-el-motor-avance-solo).

**Y hoy no se puede desplegar**, por una razón que no está en el código: la
cuota gratuita de Supabase de su cuenta está agotada (B3, [§6](#6-bloqueadores)).
Sin base en la nube, Vercel no tiene a qué conectarse y el reloj no tiene dónde
vivir.

Cuando se despliegue: **Root Directory `apps/web`**, y en el panel de Vercel
poner la Deployment Retention Policy en los plazos más cortos —el almacén de
funciones se cobra en GB-mes y es una integral: borrar deja de sumar, pero no
resta lo ya acumulado.

---

## 12. Últimos commits

```
fddd19c  docs(bloqueadores): la guia mandaba a crear un proyecto de Supabase que no cabe
ba8005b  fix(plan): el calendario prometia una hora de salida que nadie programa
2c1769e  docs(retomar): era un diario de 459 lineas, y hace falta un mecanismo de continuidad
ccc9a41  feat(doctor): isAvailable() solo miraba si la variable tenia texto dentro
9d728b4  fix(ci): la CI comprobaba cinco puertas y el ritual de local tres
e426516  fix(web): la bandeja no decia que rechazar deshace el trabajo preparado
b3ce4eb  fix(publicacion): rechazar una aprobacion no cancelaba nada, la aplazaba
045e003  fix(plan): el calendario decia "guion escrito" de una pieza ya publicada
ff8b0a4  feat(plan): el modo autonomo escribia y montaba la pieza, y ahi se paraba
```

---

## 13. Migraciones

Veinte, de `0001_fundamentos` a `0020_guion_del_video`, en
`packages/db/migrations/`. Son **idempotentes** y se aplican con:

```bash
npm run db:migrate
```

**Trampa que cuesta media hora, y es peor de lo que parece:** PGlite es una base
EN PROCESO. Si el servidor de desarrollo la tiene abierta mientras la CLI migra,
cada uno trabaja sobre su copia en memoria y el último en volcar pisa al otro.
El síntoma desconcierta: la migración dice «aplicada», el registro queda escrito,
y la tabla **no existe**. Así que: **parar el servidor SIEMPRE antes de migrar**.

Si ya ha pasado, la salida es reaplicar:

```bash
npx tsx scripts/reaplicar-migracion.mjs 0016_objetos && npm run db:migrate
```

Las que conviene tener presentes: `0008` (publicación, y su `run_id`), `0014`
(el reloj), `0015` (el plan y sus huecos), `0016` (objetos), `0019` (sesión de
subida de YouTube), `0020` (de qué guion salió el vídeo).

---

## 14. Errores conocidos

**E1 · La hora del plan no se honra** (la pantalla ya no promete que sí).
`content_plan_slots.hour` (migración `0015`, línea 74) está documentada como
«hora del día en la zona del proyecto, no en UTC; la conversión real se hace al
programar el envío». **Esa conversión no existe en ninguna parte, y tampoco
existe columna de zona horaria del proyecto.** El sistema no publica a las
nueve: publica cuando llega la aprobación. Nunca ha publicado a destiempo —no
publica solo—, pero el calendario y GINO enseñaban «09:00» a secas, que se lee
como una promesa de salida.

La mitad barata está hecha: la hora se dice como lo que es
(`horaDelHueco` en [`apps/web/lib/formato.ts`](apps/web/lib/formato.ts) → «prevista 09:00»),
con un aviso una vez por pantalla, y `formato.test.ts` vigila que nadie vuelva a
formatearla a mano.

Lo que **falta** para honrarla de verdad, medido: el puerto de publicación ya
tiene el campo (`scheduledFor` en
[`packages/publish/src/ports.ts:40`](packages/publish/src/ports.ts)) y YouTube ya
lo respeta (`youtube.ts:306-317`: manda `publishAt` y fuerza `private`); **nadie
en el sistema lo rellena** —solo lo hace una prueba—. Así que faltan dos cosas:
una columna con la zona horaria del proyecto y el cableado que convierta
`slot_on + hour` en un instante al crear el envío. Eso es una función nueva, no
estabilización: **no se hace en esta fase**, y por eso está en
[§17](#17-proximas-acciones-prioritarias) y no aquí como algo a medias.

**E2 · CORREGIDO (era un error mío de auditoría).** Escribí aquí que el recuento
de proveedores contaba los alias como proveedores distintos. **Es falso: ya está
resuelto, y bien.** El catálogo de `packages/core/src/providers.ts` mapea cada
alias a su proveedor real (`google-ai-studio`, `gemini-ocr` y `gemini` son una
ficha), `apps/web/lib/agrupar.ts` funde las bolsas de cuota que comparten cuenta
para no contar `usadoHoy` dos veces, y `apps/web/lib/catalogo.test.ts` lo vigila
en las dos direcciones. Se deja escrito el error para que nadie vuelva a
"arreglarlo".

**E3 · La visión vive en dos capas, y es deliberado.** `packages/media` es la
capa de capacidades del motor; `apps/web/lib/vision.ts` (613 líneas) es el lector
de capturas de la web, con descubrimiento de modelos, enfriamientos, cupos por
modelo y comprobación cruzada por cuenta mayoritaria. **No es duplicación
accidental**: `apps/web/lib/sistema.ts:146-151` ya documentaba por qué, y desde
hoy lo registra [ADR-0029](docs/ADR/0029-dos-capas-de-vision.md) con el caso de
producción que lo justifica. Lo que sigue siendo verdad —y es el coste asumido—
es que **un cambio en el enrutado de visión hay que hacerlo en los dos sitios**,
y nada lo obliga.

**E1b · Dato medido el 14/09, que cambia al desplegar.** La sesión de PGlite en
este equipo abre en `Etc/GMT+5` (heredado de `America/Lima`), así que hoy
`current_date` es la fecha de Lima. **En Supabase será UTC**, y con ello el
`current_date` de [`plan/handlers.ts:93` y `:473`](packages/agents/src/plan/handlers.ts)
—el «hoy» del plan y la ventana de `plan.advance`— pasará a cambiar de día a las
**19:00 hora de Lima**, no a medianoche. No rompe nada hoy (el plan mira un día
por delante), pero es exactamente la columna de zona horaria que falta en E1.

**E5 · CORREGIDO · `provider_usage` tenía dos definiciones de «hoy».** El router
apuntaba el gasto con la fecha UTC de Node
([`usage-store.ts`](packages/agents/src/usage-store.ts)) y el panel del sistema
lo leía con `current_date`, la fecha de la sesión de Postgres
(`apps/web/lib/sistema.ts:60`). Con la sesión en `Etc/GMT+5`, **de 19:00 a 23:59
cada día el panel enseñaba «0 peticiones» con el sistema trabajando**: el gasto
ya se apuntaba en el día siguiente. El router nunca se equivocó —lee y escribe
con la misma definición, así que la cuota se respetaba—; mentía la pantalla.
Arreglado con una sola definición ([`packages/core/src/dia.ts`](packages/core/src/dia.ts),
`diaDeCuota()`), usada por los dos lados, y vigilado por
[`usage-store.test.ts`](packages/agents/src/usage-store.test.ts), que fuerza el
desacuerdo desde dos sesiones separadas por 26 horas en vez de esperar a que dé
la hora.

**E4 · `docs/INTEGRATIONS.md` §9 está casi vacío** a propósito, pero es deuda:
ver [§8](#8-integraciones-externas-pendientes).

---

## 15. ADRs

Veintinueve, en [docs/ADR/](docs/ADR/). Los que hay que leer antes de tocar
según qué:

| Si vas a tocar…          | Lee                                                                                                                                                                               |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| cualquier cosa           | [0001 aislamiento](docs/ADR/0001-aislamiento-dinercontrol.md) · [0022 vecindad](docs/ADR/0022-vecindad-sin-dependencia.md)                                                        |
| el motor o los ciclos    | [0003 orquestación](docs/ADR/0003-orquestacion-determinista.md) · [0015 cola propia](docs/ADR/0015-cola-propia.md)                                                                |
| credenciales             | [0008 secretos](docs/ADR/0008-gestion-de-secretos.md) · [0005 multiproyecto](docs/ADR/0005-aislamiento-multiproyecto.md)                                                          |
| GINO o cualquier entrada | [0009 inyección](docs/ADR/0009-defensa-inyeccion-prompts.md) · [0026 el modelo elige ficha](docs/ADR/0026-el-modelo-elige-ficha.md)                                               |
| publicar                 | [0013 HITL](docs/ADR/0013-publicacion-hitl.md) · [0021 sin duplicar](docs/ADR/0021-publicar-sin-duplicar.md) · [0027 sesión YouTube](docs/ADR/0027-youtube-sesion-como-prueba.md) |
| vídeo                    | [0006 EDL](docs/ADR/0006-edl-intermedia.md) · [0018 motor](docs/ADR/0018-motor-de-video.md) · [0028 de qué guion](docs/ADR/0028-de-que-guion-salio-este-video.md)                 |
| modelos o proveedores    | [0010 router](docs/ADR/0010-router-de-modelos.md) · [0014 coste cero](docs/ADR/0014-prioridad-coste-cero.md) · [0029 dos capas de visión](docs/ADR/0029-dos-capas-de-vision.md)   |
| despliegue o coste       | [0023 presupuesto Vercel](docs/ADR/0023-presupuesto-vercel.md) · [0020 carriles](docs/ADR/0020-carriles-de-computo.md)                                                            |
| la base de datos         | [0016 PGlite](docs/ADR/0016-pglite.md) · [0017 sin Prisma](docs/ADR/0017-sin-prisma.md) · [0024 objetos](docs/ADR/0024-objetos-pequenos-en-postgres.md)                           |

---

## 16. Cosas que no tocar

- **DinerControl, en ningún sentido.** Ni su código, ni su configuración, ni su
  base, ni sus variables, ni sus credenciales, ni sus rutas. Y tampoco al revés:
  ContentOS no depende de él para nada. Si una herramienta de desarrollo apunta
  por error a la configuración del vecino, **se mueve la herramienta**, no se
  modifica al vecino ([ADR-0022](docs/ADR/0022-vecindad-sin-dependencia.md)).
- **Los dos pestillos.** `ALLOW_PAID_MODELS` y `PUBLISH_LIVE` solo se abren con
  la cadena exacta `"true"`, y solo los abre Alberto. Son las dos cosas que no
  se deshacen solas: pagar y publicar.
- **La puerta de aprobación.** Se abre **antes** de que corra el paso
  (`packages/engine/src/runner.ts:339`). Mover eso rompe el guardarraíl entero.
- **`format:check` y `paridad-ci.mjs`.** Quitar una puerta de `verify` para que
  pase algo es exactamente el fallo que se acaba de arreglar.
- **El menú cerrado de GINO.** Una frase que se traduzca a una acción arbitraria
  es una inyección de prompt con interfaz de chat
  ([ADR-0009](docs/ADR/0009-defensa-inyeccion-prompts.md)).
- **El `null` del canal de ensayo.** No inventa métricas. Números falsos
  acabarían cambiando cómo escribe el sistema de verdad.
- **El PAT del remoto.** Nunca imprimir `git remote -v` ni
  `git config --local --list` sin enmascarar `github_pat_…`.

---

## 17. Próximas acciones prioritarias

1. **Confirmar la CI a mano** en
   https://github.com/contentos-proyect/contentos/actions. Sigue siendo el único
   punto abierto de la investigación de fallos: en local pasan las cinco puertas,
   y el resultado de GitHub no lo he podido leer (B1).
2. **Alberto: el permiso de Actions en el token** (B1, 2 minutos). Es lo que
   convierte la investigación de un fallo de CI de media hora en veinte segundos.
3. **Alberto: `CONTENTOS_KEK` + Cloudflare + Google AI** (15 minutos). Con eso
   el sistema genera imágenes y lee capturas de verdad, en local y gratis.
4. **Verificar** con `npm run doctor` cada una según se ponga.
5. **Alberto: decidir qué hacer con Supabase** (B3). No es «crear el proyecto»:
   no cabe uno más en el plan gratuito, y las cuatro salidas son suyas. Hasta que
   esto se decida, **Vercel y el reloj no se pueden hacer** y la travesía de
   punta a punta se queda donde está: en local, con dobles en los bordes.

Y lo que **no** va aquí, para que nadie lo retome por error: **E2 y E3 están
cerrados** (uno era un error mío de auditoría, el otro es una decisión
registrada en [ADR-0029](docs/ADR/0029-dos-capas-de-vision.md)), y la mitad
pendiente de **E1** —columna de zona horaria del proyecto y cableado de
`scheduledFor`— es una función nueva: no se abre durante la estabilización.

---

## 18. Instrucciones para retomar tras compactación

**Leer, en este orden:** este fichero entero → `git log -5` y `git status` →
`npm run doctor` (dice el estado real de las credenciales en 20 segundos) →
[docs/ACCIONES_DE_ALBERTO.md](docs/ACCIONES_DE_ALBERTO.md) si hay que pedirle
algo a Alberto.

**Arrancar:**

```bash
cd "C:\Users\Alberto Local\Desktop\ContentOS"
npm install
npm run db:migrate
npm run dev
```

Y abrir http://localhost:3100. No hace falta Docker, ni cuentas, ni claves. Si
el puerto queda ocupado, liberarlo **por puerto**, no por nombre de proceso:

```bash
powershell -c "Get-NetTCPConnection -LocalPort 3100 -State Listen | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { Stop-Process -Id $_ -Force }"
```

**Comprobar que funciona en un minuto:** `/projects/<proyecto>/gino`, y
escribirle. Entiende una lista cerrada de veinte cosas (once de leer, nueve de
hacer) y cuando no se aclara lo dice y pone ejemplos:

| Escribe esto                                     | Hace esto                                           |
| ------------------------------------------------ | --------------------------------------------------- |
| `dame un resumen de las últimas publicaciones`   | Lee las publicadas y las agrupa por cuenta          |
| `qué toca hoy`                                   | El hueco del plan de hoy y el siguiente             |
| `cuánto he gastado esta semana`                  | El gasto por categoría, gratis contra de pago       |
| `genera una imagen de un plato de pasta servido` | Encola el ciclo de imagen (**necesita Cloudflare**) |
| `adapta la última imagen a historia`             | Recorta la última imagen al lienzo que digas        |
| `monta el vídeo del guion`                       | Monta en vídeo el último guion, sin gastar cuota    |
| `investiga` · `dame ideas` · `haz el plan`       | Lanza el ciclo correspondiente                      |
| `pausa el proyecto` · `reanuda`                  | Para y arranca el motor de ese proyecto             |

GINO **no publica**: no existe esa habilidad. Y **no inventa números**: cada
cifra sale de una consulta; si no hay datos, lo dice.

**Antes de empujar nada:** `npm run verify`. Corre las cinco puertas, las mismas
que la CI, y tarda unos dos minutos y medio.

**Después de cada hito:** actualizar este fichero y hacer commit. Esa es la
única razón por la que existe.

---

## 19. Hechos externos

Cosas que son verdad fuera del repositorio y que no se deducen del código:

- **El repositorio es privado**, así que los minutos de GitHub Actions se
  cuentan (2000/mes). Por eso hay caché de turbo en la CI y `concurrency` con
  cancelación.
- **El PAT del remoto caduca el 11/12/2026.** Pertenece a la cuenta
  `contentos-proyect`. La cuenta personal `sanguialbert` **no ve este
  repositorio**, así que `gh` autenticado con ella devuelve 404, no 403.
- **El dominio es `contentosredes.top`**, comprado en Alibaba Cloud. De ahí
  cuelgan `CONTENTOS_URL` y las URIs de redirección de OAuth.
- **La cuota gratuita de Supabase de su cuenta está agotada** (14/09/2026): dos
  proyectos activos, los dos de DinerControl, en una organización de plan free
  que da derecho a dos. No cabe un tercero y otra organización no lo esquiva
  porque el límite va por usuario propietario. Es el bloqueador B3, y arrastra a
  Vercel y al reloj. **Ninguna sesión debe mandarle a pulsar «New project» sin
  leer antes el punto 7 de `docs/ACCIONES_DE_ALBERTO.md`.**
- **La cuota de subida de YouTube es 1 unidad de una bolsa propia de 100 subidas
  diarias**, no 1600 de 10 000. `docs/INTEGRATIONS.md` decía lo segundo y estaba
  mal por dieciséis; el reparto de cuota entre proyectos que iba a construirse
  no hace falta.
- **Mistral, en su plan gratuito «Experiment», puede usar las peticiones para
  entrenar.** Es la razón por la que está como respaldo y no como primera opción.
- **TikTok publica en privado hasta pasar su auditoría**, sin excepción. Es su
  regla, no una decisión de ContentOS.
- **Todos los proveedores de la lista tienen nivel gratuito y ninguno pide
  tarjeta.** Si alguno la pide, es que se ha entrado por el sitio equivocado.

### Notas de la máquina (ahorran tiempo en la sesión siguiente)

- **La herramienta Bash devuelve vacío** en este equipo: ni `echo` sale.
  Comprobado nueve veces. Todo el trabajo de consola va por PowerShell con rutas
  absolutas.
- **Los here-strings de PowerShell rompen `git commit -m`.** El mensaje se
  escribe a un fichero del scratchpad con la herramienta Write y se usa
  `git commit -F`.
- **Escribir ficheros desde PowerShell da problemas**: `Set-Content -Encoding
utf8` corrompe los acentos, y `[System.IO.File]::WriteAllText` dispara el
  guardarraíl de la herramienta. Usar Write/Edit, o un `.mjs` en el scratchpad
  ejecutado con `node`.
- **`-replace 'patrón',''` con reemplazo vacío también dispara el guardarraíl**
  (lo lee como un borrado). Devolver objetos o tablas hash en vez de formatear
  cadenas.
- **PowerShell envuelve la primera línea de stderr de un ejecutable nativo** en
  un `NativeCommandError`. Se parsea con
  `… 2>&1 | ForEach-Object { $_.ToString() }`, nunca con `Out-String`.
- **`preview_start` lee el `launch.json` del vecino**, así que el servidor de
  desarrollo de ContentOS no se puede levantar desde la herramienta. El
  sustituto es `npx turbo run build --filter=@contentos/web`.

---

## 20. Última actualización

**14 de septiembre de 2026**, tras cerrar la investigación de la CI (`9d728b4`),
añadir el comprobador de credenciales y la guía de acciones manuales (`ccc9a41`),
partir este fichero del diario (`2c1769e`) y corregir los errores conocidos: E1
deja de prometer una hora que no se cumple, y E2 y E3 estaban mal auditados por
mí —el primero ya estaba resuelto, el segundo es una decisión, ahora en
[ADR-0029](docs/ADR/0029-dos-capas-de-vision.md)—.

Y con la auditoría de Supabase hecha contra la cuenta real (B3), que era justo
lo que pedía el encargo: no mandarle a crear algo que ya existe —ni, como resultó
ser el caso, algo que no cabe—.

Y con **la travesía de punta a punta ya escrita y en verde** ([§9](#9-tests)):
un proyecto que va viviendo hacia delante desde vacío hasta pieza publicada,
con una pausa en vuelo y un rechazo que no resucita por medio.

El cierre de la fase, punto por punto, está en
**[docs/INFORME_ESTABILIZACION.md](docs/INFORME_ESTABILIZACION.md)**: es una
instantánea con fecha, no un documento vivo. Dice también, sin adornos, qué
criterios de terminación **no** se cumplen todavía.

Lo que **no** se puede dar por bueno de esta sesión: que la CI de GitHub esté en
verde. Está verificada en local con las cinco puertas, y no he podido leer el
resultado de GitHub (B1).
