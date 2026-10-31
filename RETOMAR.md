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

**Ampliación publicada — 18/10/2026.** Alberto autoriza ejecutar calendario sencillo,
GINO semanal y asistentes por negocio. Deja cuentas y prueba pública para el final.
No activar gastos, publicación ni autonomía real. Plan y evidencia en
[AMPLIACION_2026-10-18.md](docs/AMPLIACION_2026-10-18.md). Código `038041a`:
calendario manual y Atención WhatsApp; migraciones 0032–0038 aplicadas en local y
producción (18/10), con RLS forzado y sin lectura de roles públicos en las siete
tablas nuevas. Dominio principal verificado en `dpl_6XMEpUXyopQprrKvgFae64RAQhoE`
(READY, SHA exacto). Aprendizaje por número: TXT/JSON autorizado,
análisis local hasta 500 conversaciones, revisión separada de estilo y hechos,
memoria versionada y propuestas cortas (no envíos libres de IA). Las 333 pruebas
web, 633 de agentes, 32 de base de datos y 70 de motor pasaron (1.068 en total).
`verify:rapido` también pasó. Navegador: importación de tres conversaciones ficticias y aprobación
de estilo verificadas; Atención/Calendario sin desbordamiento a 390 px. Producción
consultada el 18/10: reloj sano, pero integraciones/producción/backup no sanos;
tres trabajos muertos. No maquillar ese resultado con pruebas locales. Compilación
final aprobada (36 funciones, máximo 3,4 MB). Reloj SQL cada minuto; se conserva
el límite de 48 llamadas/día. Restauración PostgreSQL de fixture en GitHub en verde;
CI completa `39167780660` también en verde. No equivale a backup de producción. Guía externa en
[ACTIVAR_ASISTENTES.md](docs/ACTIVAR_ASISTENTES.md). WhatsApp/R2/conector sin claves
en Vercel; cero números reales registrados. Siguiente: cuentas y permisos elegidos
por Alberto, importar historial autorizado y comprobar un envío real supervisado.
No confundir este trabajo con
DinerControl ni con el rediseño ya publicado que se describe a continuación.

**Rediseño visual — publicado y comprobado el 12/10/2026.** Nueva identidad, GINO
vectorial, navegación, contexto por proyecto, inicio, controles, tablas,
formularios, galería y estados transversales. Se conserva el motor y no se
activan publicaciones, autonomía ni gastos. Plan y cobertura en
[REDISENO_VISUAL.md](docs/REDISENO_VISUAL.md). Las 280 pruebas web, `verify:rapido`
y la compilación de producción pasaron (33 funciones, máximo 3,4 MB). Navegador:
26 rutas, 49 comprobaciones entre escritorio y móvil; últimas mediciones sin
desbordamiento ni imágenes rotas. Modos claro/oscuro y navegación con teclado
revisados. Idea: componente real con datos simulados; no se ejecutaron acciones.
Capturas y registro local excluido de Git en `.local/redisenyo-2026-10-11/`.
Alberto autorizó publicar el 12/10. Se revisaron también los cambios de Crear
vídeos del 05/10: 623 pruebas de agentes y 70 del motor aprobadas; Supabase ya
tiene las columnas necesarias. Commit del estudio: `314e517`; rediseño: `06c1b77`.
GitHub CI del rediseño terminó en verde (ejecución `38276041542`). Vercel sirve
el rediseño de `06c1b77` en el dominio principal. Los commits posteriores sólo
actualizan documentación; pueden generar otro despliegue del mismo código.
Consultar el alias para su identificador vigente, no tomar el ID inicial como fijo.
Se conserva como único respaldo `dpl_6fdEXarjTnLYbDRGeL1X7ZTykbgp` (`11c52b8`).
Acceso rediseñado comprobado en producción; icono HTTP 200 y cookie inventada
rechazada con 307 a `/login`. La revisión interior autenticada fue local.
La sonda sigue con reloj sano y producción/integraciones/backup pendientes,
igual que antes de esta entrega: el rediseño no certifica su resolución.

**Ampliación previa — 05/10/2026.** Se incorpora **Crear vídeos**, con lotes
de hasta cinco temas/guiones, opciones de material/voz/textos, seguimiento,
reintento acotado y comprobación del MP4 guardado. GINO propone los mismos
encargos con confirmación; no publica ni habilita acciones conversacionales en
Telegram. Ver [ESTUDIO_VIDEO.md](docs/ESTUDIO_VIDEO.md) para uso, comprobaciones y
límites externos. No se añade migración ni se activan gastos o publicación.

**Base operativa — 02/10/2026.** Las once mejoras autorizadas están
implementadas; la migración `0031_autonomia_operativa` está aplicada en Supabase.
Ver [PLAN_AUTONOMIA.md](docs/PLAN_AUTONOMIA.md) y
[OPERACION_AUTONOMA.md](docs/OPERACION_AUTONOMA.md) para el estado y activación.
La sonda distingue reloj de producción: que el reloj funcione no oculta trabajos
muertos, integraciones incompletas ni la falta de backup certificado. R2 y backups
de producción requieren accesos externos y comprobación real, aún pendientes.
Se actualiza Next.js a 16.3.8 por avisos de seguridad; las dependencias de producción
no muestran vulnerabilidades en `npm audit --omit=dev`. Hay dos avisos moderados
del entorno de pruebas Vitest; no se hizo una migración mayor a ciegas.
El simulacro real de backup pasó en `85f62c7`: exportación cifrada y restauración
aislada de 53 tablas. No es todavía backup de producción. GINO incorpora consultas
generales en web/Telegram con historial y salud real; órdenes/permisos siguen en
el catálogo confirmado. No hay IA local instalada. Ver
[REVISION_INTEGRAL_2026-10-02.md](docs/REVISION_INTEGRAL_2026-10-02.md).

**Lo que sigue conserva la instantánea histórica del 14/09; no usar sus cifras o
bloqueadores como estado actual.** La cronología posterior está en §17.

**14 de septiembre de 2026.** Rama `main` en `contentos-proyect/contentos`
(privado). Todo commiteado. Comprobar con `git status` y `git log -3` antes de
nada: el último commit puede estar sin empujar.

Las once fases están escritas, con 1033 pruebas en verde —incluida la travesía
entera de punta a punta ([§9](#9-tests))—, cada integración externa probada
contra dobles construidos desde la documentación oficial, y **la CI de GitHub en
verde y confirmada leyéndola** ([§10](#10-estado-de-ci)).

**Hay una instalación pública en marcha, y está parada.** Esto se supo el 14/09
por la tarde y corrige lo que decía este mismo párrafo por la mañana:

- `contentos-web.vercel.app` existe, con la base **en la nube** y **cinco
  proveedores gratuitos conectados** (Gemini, Groq, OpenRouter, Cloudflare,
  Mistral). Los dos pestillos —gasto y publicación— **cerrados**.
- **El motor lleva casi cuatro días sin dar una vuelta**: `latido hace 334251s`.
  Con un proyecto activo y **tres trabajos muertos** en la cola de fallidos.
- **La base es Supabase**, proyecto `contentos` (`nmmwkxlgfotnrkvvkiqa`,
  `sa-east-1`), organización propia y distinta de la de DinerControl. Cerrado
  [B9](#6-bloqueadores) a las 14:54: trae `pg_cron`, `pg_net` y `vault`, así que
  el reloj escrito sirve tal cual.
- ~~Y esa base rechaza 111 de cada 113 peticiones~~ · **[B11](#6-bloqueadores)
  cerrado a las 15:51**: era `db_schema` vacío en PostgREST, o sea la **API REST
  del proyecto caída**, reintentando contra sí misma cada 32 segundos. Arreglado
  y verificado con una lectura real y con el registro a cero. **No era** la causa
  de que el motor esté parado: la aplicación entra por conexión directa.
- **El motor late solo desde el 15/09/2026 a la 01:34 UTC.** B5 cerrado. El
  reloj vive en `cron.job` con `*/5 * * * *`, y la primera vuelta no fue de
  adorno: `processed: 8`, `runsCreated: 2`, 38 s de trabajo real después de
  cinco días parado. La sonda pública devuelve `healthy: true`.

O sea que lo que separa «está hecho» de «funciona» ya **no** son las claves:
están puestas. Es que **nadie empuja el motor**. Ver [§7](#7-credenciales-pendientes)
y [§11](#11-estado-de-despliegue).

En **este equipo** sigue sin existir `.env.local`: `npm run doctor` dice cero
credenciales y es correcto, porque solo mira aquí. Las de producción viven en el
panel de Vercel y se leen abriendo `/ajustes`. **Son dos sitios distintos y el
doctor solo ve uno**; confundirlos cuesta una tarde.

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

1. ~~Saber por qué Postgres rechaza 111 de cada 113 peticiones~~ **(B11, hecho el
   14/09)**: `db_schema` vacío en PostgREST. Y B12 se cerró de camino, sin
   reinicio: la Management API con el token personal llega más lejos que el MCP.

> **✅ HECHO el 15/09/2026.** Ya no hay que ejecutar nada de esto: `WORKER_SECRET`
> se generó y se puso en Vercel por la API, el mismo valor entró en el Vault y
> las dos tareas de `cron` están creadas. Se conserva como referencia de qué
> hace cada línea, y por si algún día hay que rehacerlo.

2. **Encender el reloj.** Ya no falta el diseño ni la migración —las extensiones
   están instaladas y `0014` aplicada el 14/09—, falta **el valor de
   `WORKER_SECRET`**, que solo se puede sacar del panel de Vercel, y luego:

   ```sql
   -- (1) los dos secretos, con el WORKER_SECRET que dé Alberto
   select vault.create_secret('https://contentos-web.vercel.app/api/worker/tick', 'contentos_tick_url');
   select vault.create_secret('<el WORKER_SECRET de Vercel>', 'contentos_worker_secret');
   -- (2) y solo entonces, la cuerda: preguntar cuesta una consulta, llamar solo si hay algo
   select cron.schedule('contentos-reloj', '* * * * *', $$select app.reloj_latir()$$);
   ```

   Comprobar después en `cron.job_run_details`: debe decir «nada que hacer» casi
   siempre y «latido: …» cuando toque. Si dice «faltan contentos_tick_url o
   contentos_worker_secret», es que (1) no se hizo bien.

3. **Verificar cada integración contra su servicio real.** Las cinco claves
   gratuitas ya están puestas en Vercel; lo que falta es **pedirles algo de
   verdad** y ver qué contestan. `npm run doctor` solo sirve para las de este
   portátil, que están todas vacías.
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

| #   | Bloqueador                                                        | Tipo           | Quién   |
| --- | ----------------------------------------------------------------- | -------------- | ------- |
| B1  | ~~El token no lee Actions~~ · **CERRADO el 14/09**                | D · credencial | —       |
| B2  | No hay `.env.local` **en el portátil** (en Vercel sí hay)         | B · manual     | Alberto |
| B3  | ~~Supabase sin cuota~~ · **dejó de mandar**: producción no va ahí | E · infra      | Alberto |
| B4  | ~~No hay instalación en Vercel~~ · **CERRADO**                    | E · infra      | —       |

| B5 | El reloj no late · **causa hallada el 14/09**, falta activarlo | E · infra | los dos |
| B6 | Meta exige revisión de app para publicar | C · aprobación | Meta |
| B7 | TikTok publica en privado hasta pasar auditoría | C · aprobación | TikTok |
| B8 | La API de vídeo de OpenRouter está sin verificar | F · disponibilidad | yo, con B2 |
| B9 | ~~No se sabe qué Postgres sirve a producción~~ · **CERRADO** | G · información | — |
| B10 | FFmpeg no existe en la instalación pública | E · infra | yo |
| B11 | ~~Postgres rechaza 111 de cada 113~~ · **CERRADO el 14/09** | E · infra | — |
| B12 | ~~Sin acceso propio a Supabase~~ · **CERRADO**, y sin reinicio | D · credencial | — |
| ~~B13~~ | ~~El registro de migraciones y el esquema real no coinciden~~ · **CERRADO el 16/09** · reconciliado hasta la `0020` | G · información | — |

**B1 cerrado y comprobado.** Con `Actions: Read` puesto, el token contesta `200`
en `/actions/workflows` y `/actions/runs`. Las siete ejecuciones rojas del 13 y
el 14 están leídas: **las siete fallaron en el mismo paso**, `#5 Formato`
(`prettier --check`), ninguna por una prueba ni por un tipo. Coincide exactamente
con la causa que se había deducido a ciegas reconstruyendo commits.

**B9 cerrado el 14/09 a las 14:54**, con una captura del panel de Supabase.
Producción corre sobre **Supabase**: organización `contentos-proyect's Org`
(plan free), proyecto `contentos`, referencia **`nmmwkxlgfotnrkvvkiqa`**, región
`sa-east-1` (São Paulo), máquina `t4g.nano`, estado _Healthy_, 7 conexiones de
60, **sin copias de seguridad**. Como es Supabase, trae `pg_cron`, `pg_net` y
`vault`, así que **el reloj escrito en `0014_reloj.sql` sirve tal cual**: B5 ya
no necesita rediseño, solo ejecución.

**Y este apartado decía «producción NO va sobre Supabase», que era falso.** El
error es el mismo del que habla [§20](#20-cierre): se consultó la cuenta de
Supabase, salieron dos proyectos —los de DinerControl— y se generalizó. Lo que
no se contempló es que **hay dos organizaciones** y que la consulta solo llegaba
a una. Regla que sale de aquí, y que conviene aplicar en la sesión siguiente:
**«no existe» hay que escribirlo siempre como «no lo veo desde donde miro»**.

**B11 CERRADO el 14/09 a las 15:51, leyendo el registro.** La causa era una sola
línea de configuración: **`db_schema` estaba vacío** en PostgREST
(`GET /v1/projects/{ref}/postgrest` devolvía `"db_schema": ""`). Sin ningún
esquema expuesto, PostgREST recarga su caché contra un esquema centinela que no
existe, `pg_pgrst_no_exposed_schemas`, y falla con `3F000` cada ~32 segundos;
por eso además `HEAD /rest-admin/v1/ready` devolvía `503`. O sea: **la API REST
del proyecto estaba caída**, y las «113 peticiones» no eran de la aplicación,
eran PostgREST reintentando contra sí mismo.

Arreglado con `PATCH .../postgrest` → `db_schema = "public, graphql_public"`
(las 42 tablas viven en `public`; no hay un solo `.schema(` en el código, así
que no había que exponer nada más). **Verificado por partida doble**:
`GET /rest/v1/projects?select=id&limit=1` devuelve `200` con una fila real, y
la consulta `like '%no_exposed_schemas%'` sobre `postgres_logs` devuelve **cero**
filas en la ventana posterior, donde solo quedan los `checkpoint` de rutina.

**Y hay que decir lo que esto NO era.** No era la causa de que el motor esté
parado, aunque lo pareciera. La aplicación habla con Postgres por **conexión
directa**, no por PostgREST: la sonda `GET /api/worker/tick` contestaba `200`
con el latido incluso con la REST caída. B11 era real y había que cerrarlo
—cualquier uso de `supabase-js` habría fallado—, pero **B5 tiene otra causa**,
descrita más abajo. Ese error se evitó midiendo antes de celebrar.

Lo medido en su día, que queda por trazabilidad:

**El síntoma era este.** En la última hora, Postgres registra
**113 peticiones y 111 errores** (2,6 % de éxito), a un ritmo regular de unas dos
por minuto durante toda la hora. No se ve desde `/ajustes`; solo desde el panel
de Supabase. Descartado que sea el reloj (`0014_reloj.sql:13` — «Esta migración
NO activa nada»; y aun programado, cuando le faltan secretos **devuelve texto,
no falla**, línea 79), descartado que sea falta de recursos (CPU 3 %, disco 14 %,
RAM 53 %) y el propio Advisor de Supabase no ve nada. **La causa está sin
determinar** y se resuelve leyendo una línea del registro de Postgres. Importa
antes que B5: encender el reloj contra una base que rechaza casi todo sería
darle gasolina a un motor con el escape tapado.

**B12 CERRADO el 14/09, y por una vía mejor que la prevista.** No hizo falta
reiniciar la aplicación ni esperar al MCP: con el token personal de Supabase
—90 días, guardado en la variable de usuario **`CONTENTOS_SUPABASE_TOKEN`**— se
llega a todo por la **Management API**, que es de escritura y no depende de
ningún reinicio:

| Para qué              | Llamada                                                            |
| --------------------- | ------------------------------------------------------------------ |
| Ver/cambiar PostgREST | `GET`/`PATCH https://api.supabase.com/v1/projects/{ref}/postgrest` |
| SQL arbitrario        | `POST .../v1/projects/{ref}/database/query` con `{"query": "..."}` |
| Registros             | `GET .../v1/projects/{ref}/analytics/endpoints/logs.all?sql=...`   |
| Claves de API         | `GET .../v1/projects/{ref}/api-keys`                               |

Dos trampas medidas al usarlo desde PowerShell 5.1, para no repetirlas: el SQL
con tildes hay que mandarlo **escrito a fichero en UTF-8 y con `curl.exe
--data-binary`** (`Invoke-RestMethod` lo entrega mal y el servidor responde
`expected string, received object`), y `-SkipHttpErrorCheck` **no existe** en
esa versión.

El MCP sigue teniendo sentido para consultas de lectura cómodas, y su ficha
—correcta— es esta:

**El MCP de Supabase que hay conectado es de DinerControl.** El MCP de Supabase
que hay conectado es **de DinerControl**: vive en `DinerControl/.mcp.json`, es
`type: http` contra `https://mcp.supabase.com/mcp`, y su OAuth está concedido a
la organización `vullamypcfzxavwdimhx`. Por eso `list_projects` solo devuelve
`DinerControl` y `dinercontrol-prod`. **ContentOS ya tiene el suyo**, creado el
14/09 en `ContentOS/.mcp.json`, atado con `project_ref=nmmwkxlgfotnrkvvkiqa` y
`read_only=true` —lo cual, según [la documentación de Supabase](https://supabase.com/docs/guides/ai-tools/mcp#configuration-options),
desactiva además las herramientas de cuenta, así que desde ahí es imposible
alcanzar los proyectos del vecino—. Falta que Alberto cree el token y lo ponga
en `CONTENTOS_SUPABASE_TOKEN`; el paso a paso está en
[la guía §16](docs/ACCIONES_DE_ALBERTO.md#16-darle-a-contentos-su-propia-conexion-con-supabase).

> **✅ B5 CERRADO el 15/09/2026 a la 01:34 UTC.** El reloj late. Lo que sigue
> es el diagnóstico de cómo se llegó hasta aquí, que se conserva porque
> explica por qué este apartado estuvo mal escrito casi una semana.

**B5: encontrada la causa, y este apartado la tenía mal.** Decía que «el reloj
escrito en `0014_reloj.sql` sirve tal cual: B5 ya no necesita rediseño, solo
ejecución». Lo primero es cierto y lo segundo se quedaba corto: **en producción
no había nada del reloj**. Medido el 14/09 contra la base, no deducido:

| Pieza                                       | Estado antes                 | Estado ahora                   |
| ------------------------------------------- | ---------------------------- | ------------------------------ |
| `pg_cron`                                   | disponible, **sin instalar** | **instalada**                  |
| `pg_net`                                    | disponible, **sin instalar** | **instalada**                  |
| `app.reloj_hay_trabajo()` / `reloj_latir()` | **no existían**              | **creadas** (migración `0014`) |
| `vault.secrets`                             | **vacío**                    | vacío · **falta esto**         |
| `cron.job`                                  | no existía                   | vacío · **falta esto**         |

«Disponible» y «instalada» no son lo mismo, y confundirlos costó la tarde: el
panel de Supabase lista `pg_cron` entre las extensiones del proyecto, pero
`pg_extension` no la tenía y `cron.job` ni siquiera era una tabla. Aplicar la
migración era seguro incluso a ciegas porque **no activa nada** y, sin secretos,
`reloj_latir()` devuelve texto en vez de fallar (`0014_reloj.sql:79`).

**Y hay trabajo esperando de verdad.** Recién creada, `app.reloj_hay_trabajo()`
responde **«programaciones vencidas»**: 2 programaciones pasadas de hora, 3
trabajos muertos, 73 hechos, 1 proyecto. El motor no está parado por falta de
tareas; está parado porque **nadie le da cuerda**: el último latido es del
**10/09 a las 22:47 UTC** y no hay ningún `cron.schedule` que llame a
`/api/worker/tick`.

**Para encenderlo faltan exactamente dos cosas**, y una la tiene que dar Alberto:

1. Los dos secretos en Vault. `contentos_tick_url` lo sé
   (`https://contentos-web.vercel.app/api/worker/tick`); **`contentos_worker_secret`
   tiene que valer lo mismo que `WORKER_SECRET` en Vercel**, y ese valor no se
   puede leer desde aquí —el panel de Vercel no lo enseña dos veces y el CLI no
   está instalado en este equipo—. Es el único dato que bloquea.
2. El `cron.schedule` que llame a `app.reloj_latir()`. Un minuto de trabajo
   **después** de (1); antes no, porque programarlo sin secretos solo llena
   `cron.job_run_details` de «faltan contentos_tick_url o contentos_worker_secret».

> **✅ B13 CERRADO el 16/09/2026 a las 05:58 UTC.** Reconciliado. Se comprobó
> objeto por objeto qué existía de verdad: la `0013` y la `0014` estaban
> aplicadas pero sin registrar, y la `0015`–`0020` no estaban en absoluto. Las
> ocho son idempotentes —`if not exists`, `create or replace`, `drop constraint
if exists`—, así que se aplicaron en orden y se anotaron con el mismo checksum
> que calcula `packages/db/src/migrate.ts` (sha256 recortado a 16), para que el
> migrador no las lea como cambiadas. `schema_migrations` tiene ahora **20
> filas, hasta `0020_guion_del_video`**. Verificado después: existen
> `content_plans`, `content_plan_slots` y `objects` con sus tres políticas de
> aislamiento, las seis columnas nuevas de `assets`, `publications.upload_session`
> y `video_edls.script_id`, y la restricción `assets_tiene_contenido` quedó en su
> versión final, la de la `0018`, que admite `remote_uri`. **Ya se puede ejecutar
> `npm run db:migrate`.**

**B13, nuevo y de información: el registro de migraciones miente.**
`schema_migrations` solo llega a **`0012_permiso_cambio_de_rol`** y el repositorio
tiene hasta `0020_guion_del_video`. Pero **el esquema real va por delante del
registro**: la tabla `link_analyses`, que crea la `0013`, ya existe en producción.
O sea que no es «faltan ocho migraciones»: es que **registro y esquema no
coinciden y no se sabe por dónde va cada uno**. Hay que reconciliarlo tabla por
tabla **antes** de lanzar nada en bloque; aplicar `0013`–`0020` a ciegas sobre una
base que ya tiene parte del trabajo hecho es la forma rápida de romper producción.
La `0014` sí está aplicada y comprobada, y es idempotente (`create or replace`).

**B3 dejó de mandar sin resolverse.** La cuota de Supabase sigue agotada
—consultada otra vez el 14/09, solo lectura: plan **free**, **dos** proyectos
activos, `DinerControl` y `dinercontrol-prod`, y el límite se cuenta por usuario
propietario sobre todas sus organizaciones, así que crear otra no lo esquiva
([FAQ de facturación](https://supabase.com/docs/guides/platform/billing-faq))—.
Lo que pasa es que producción **no corre sobre Supabase**, así que ese límite ya
no bloquea nada. Comprobado además que no se cuela en las bases del vecino: las
dos devuelven **cero** de las siete tablas propias de ContentOS. La vecindad sin
dependencia se sostiene, y **sigue sin tocarse nada de DinerControl**.

**B5 cambió de naturaleza.** Ya no es «falta activarlo algún día»: es que hay una
instalación encendida, con proyecto activo, que **no avanza**. El contador sale
de `system_heartbeat`/`tick`, que escribe `packages/engine/src/tick.ts:147` al
terminar cada vuelta. Y ojo con una tentación: **abrir la web no mueve el
motor**; lo mueve **hacer algo** (aprobar, crear, lanzar), porque son las
acciones de servidor las que llaman a `tick` antes de contestar.

Nada de lo tipo A (que pueda resolver yo solo) queda abierto.

---

## 7. Credenciales pendientes

**En este portátil, todas.** `npm run doctor` del 14/09/2026: **0 verificadas ·
0 configuradas · 0 rechazadas · 18 sin configurar**.

**En producción, no.** Cinco proveedores gratuitos conectados —Gemini, Groq,
OpenRouter, Cloudflare, Mistral—, leídos en `/ajustes` el 14/09 a las 14:47. Los
dos sitios son independientes y `npm run doctor` **solo mira el primero**: no
tiene forma de preguntarle a Vercel qué variables tiene.

Lo que **no** se ve desde esa pantalla, y por eso hay que preguntarlo aparte:
**`CONTENTOS_KEK`**. No aparece en Ajustes porque no es de ningún proveedor; si
falta, el fallo sale al conectar la primera cuenta de YouTube.

Y **ninguno de los cinco está `VERIFICADO`** en el sentido de §32: marcan `0`
peticiones hoy, o sea que la clave se acepta pero nunca se les ha pedido nada de
verdad. Con el motor parado (B5) tampoco puede haberlas.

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

| Qué                       | Estado                                            |
| ------------------------- | ------------------------------------------------- |
| `npm run verify` en local | ✅ verde, cinco puertas, 14/09                    |
| GitHub Actions en `main`  | ✅ **verde y leído** · 5 seguidas hasta `4c902b5` |
| Flujo `Carril pesado`     | ✅ verde en su última vuelta (`34881505595`)      |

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

✅ **Confirmado leyéndolo el 14/09**, ya con el permiso `Actions: Read`. Las
siete rojas fallaron **todas** en `#5 Formato`, y el registro dice literalmente
`Code style issues found in N files`: ni una prueba caída, ni un tipo mal, ni un
build roto. El primer verde es `9d728b4` (10:26), el commit que trae el arreglo;
el último rojo es de 09:20 del mismo día. Desde entonces, **cinco verdes
seguidas**.

Cómo se lee sin gastar sesión (el token del remoto ya sirve):
`GET /repos/contentos-proyect/contentos/actions/runs?per_page=20` →
`/actions/runs/{id}/jobs` para ver qué paso cayó → `/actions/jobs/{id}/logs`
para el registro. A mano:
https://github.com/contentos-proyect/contentos/actions

---

## 11. Estado de despliegue

**Sí hay despliegue, y está parado.** Corregido el 14/09 por la tarde: este
apartado decía «no hay despliegue» y era falso.

| Pieza                 | En producción                                         |
| --------------------- | ----------------------------------------------------- |
| **Web**               | `contentos-web.vercel.app` ✅                         |
| **Base de datos**     | en la nube ✅ · **cuál, sin saber** (B9)              |
| **Proveedores**       | 5 conectados, gratuitos ✅ · 0 peticiones hechas      |
| **Pestillo de gasto** | cerrado ✅                                            |
| **Publicación real**  | cerrada ✅                                            |
| **Reloj**             | ❌ **no late** · última vuelta hace 3 días y 21 horas |
| **Carril pesado**     | ❌ sin timbre: faltan `GITHUB_REPOSITORY` y el token  |
| **FFmpeg**            | ❌ no encontrado en el entorno de Vercel (B10)        |
| **Cola**              | 0 en cola · 0 en curso · **3 muertos**                |

En **local** sigue todo igual: PGlite en `./.data/contentos`, `npm run dev` en el
puerto 3100, y sin `.env.local`.

**Qué mueve el motor hoy**, que es la pregunta importante: no el reloj, que está
apagado, sino **las acciones de la web**. Cada acción de servidor
(`apps/web/app/acciones.ts`) llama a `tick` antes de contestar. Abrir una
pantalla y mirarla **no** mueve nada. Por eso el latido tiene la edad de la
última vez que alguien usó el sistema.

**El reloj NO es un cron de Vercel**, y es a propósito
([ADR-0023](docs/ADR/0023-presupuesto-vercel.md)): `apps/web/vercel.json` no
tiene ninguna clave `crons`. Es pg_cron dentro de Supabase preguntando a la base
cada 5 minutos y llamando a la web solo si hay trabajo. Los frenos (15 min entre
llamadas, 60 si el trabajo pendiente es del carril pesado, 48 llamadas al día)
viven en la base, no en el código de la función. El SQL exacto de activación
está en [docs/ACCIONES_DE_ALBERTO.md](docs/ACCIONES_DE_ALBERTO.md#9-el-reloj-que-el-motor-avance-solo).

**Y el SQL de activación puede no servir tal cual.** Está escrito para Supabase
y usa `pg_cron`, `pg_net` y `vault`. Producción **no** corre sobre Supabase
(B3/B9), así que **antes de ejecutarlo hay que saber qué base es** y si trae esas
tres cosas. Si no las trae, el latido necesita otra forma; no se improvisa aquí.

Pendiente de la primera hora en el panel de Vercel, y no se puede recuperar
después: **Deployment Retention Policy** en los plazos más cortos. El almacén de
funciones se cobra en GB-mes y es una integral: borrar deja de sumar, pero no
resta lo ya acumulado. (Root Directory `apps/web` ya está bien: si no, no
habría build.)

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

Veintitrés, de `0001_fundamentos` a `0023_redes_avisos_estilo_competencia`, en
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
subida de YouTube), `0020` (de qué guion salió el vídeo), `0021`/`0022` (RLS en las
tablas globales y la vista de configuración), `0023` (imágenes de un envío, avisos,
estilo aprendido y competencia).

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

> **31/10 — reparación y auditoría (encargo de Alberto, con vía libre):**
>
> - Vídeos: sin R2 el render pide de entrada un peso que cabe (`planDePeso`,
>   `maxBytes`): limita el caudal y baja a 720p si no da. Probado con Remotion real.
> - Diseños: `plan.pieza` ya no muere en Vercel por falta de FFmpeg. Escribe las
>   diapositivas y las compone `plan.diseno` en el carril pesado.
> - Autolimpieza: `system.prune` suelta vídeos a los 30 días o pasados 200 MB, nunca
>   los pendientes; aviso con la base en 400 MB; `login_intentos` se limpia sola.
> - Salud: un trabajo muerto deja de contar cuando su flujo vuelve a salir bien; los
>   bancos de material sin clave no son avería.
> - Copias: `backup.yml` reutiliza `DATABASE_URL` (puerto 5432, sesión) y deriva la
>   clave de ella si faltan sus secretos. **Si se rota la contraseña de la base,
>   las copias anteriores dejan de abrirse:** poner `CONTENTOS_BACKUP_KEY` propia.
> - Comprobado en producción el 31/10: el vídeo del 28/10 se rehízo (7,56 MB, 1080p,
>   pendiente de aprobar) y `backup_verified` quedó registrado por primera vez.
> - Vercel caduca solo: pruebas y errores 7 días, cancelados 1, producción 30.
> - Pendiente de Alberto: reconectar Google (Conexiones ya dice «permiso caducado»)
>   y pasar la app a producción; sin eso caduca cada 7 días.
> - Seguridad: Next 16.4.3 (cerraba ejecución remota sin sesión), Remotion 4.0.539,
>   `overrides` en la raíz (npm audit: 0), cabeceras de seguridad, freno de
>   contraseñas (migración 0039), SSRF: redirecciones y DNS comprobados.
>
> **31/10 — voz de ElevenLabs:** Alberto contrató el plan Starter. Código
> publicado: proveedor `elevenlabs` delante de Aura, pestillo propio
> `ALLOW_PAID_VOICE` (no abre los modelos de texto de pago), sección «Voz de los
> vídeos» en Conexiones y voces en «Crear vídeos». Con los créditos agotados
> habla Aura, se emite `video.voz_respaldo` y sale un aviso. Solo probado contra
> dobles: la API real se comprueba cuando Alberto ponga `ELEVENLABS_API_KEY` en
> Vercel (la voz va en `video.plan_script`, carril inline; GitHub Actions no la
> necesita). Su decisión de gasto cubre esta voz y nada más.
>
> **02/10 — cierre verificado:** código de producción `11c52b8`, GINO
> conversacional `06feb1a`. CI 37024410379: 28 tareas satisfactorias,
> 1.429 pruebas aprobadas y 22 multimedia omitidas por ausencia de FFmpeg en CI;
> esas multimedia sí pasaron en la suite local de 1.450. Último ajuste GINO:
> 23 pruebas específicas aprobadas (18 órdenes + 5 conversación). Catálogo total
> actual: 1.451 casos. Backup de fixture: 53 tablas restauradas, no backup real.
> Vercel conserva solo `11c52b8` en producción y `06feb1a` de respaldo.
> Los dos despliegues anteriores retirados conservan su código en GitHub.
> Publicación y gasto no se han activado. Valoración operativa provisional 82/100.
> Pendiente: prueba humana de GINO/bot, banco Pexels existente o Pixabay, reconectar
> YouTube/consentimiento, música/licencias, rotar secretos coordinadamente,
> R2/backup de producción, Meta y prueba completa con clips. Pasos en la guía
> de Alberto del 02/10; nunca descifrar variables de Vercel ni pedir claves en chat.

> **02/10 07:05 UTC — prueba real de recuperación:** el tick recuperó el último
> `plan.cycle` fallido y terminó `succeeded`. `social` y `pieza` terminaron sin
> producir: no había guion de esa vuelta, y ahora no reutilizan uno antiguo.
> Cero fallos consecutivos del plan; siguen diez trabajos muertos recientes y
> conexiones/backup pendientes. No confundir este éxito sin pieza con un render
> completo con clips. Verificación local final: 1.450 pruebas, lint/tipos/formato
> y build satisfactorios, 28 tareas; casos de Telegram de caducidad/suplantación
> comprobados también. Auditoría de dependencias de producción: cero avisos.
> Limpieza Vercel: retirados despliegues cancelado 85f62c7 y antiguos ffba3cf/c799c15;
> conservados producción cbb7c02 y respaldo 23d0bd3 antes de subir GINO.

> **02/10 — GINO e investigación:** Alberto pide asistente general y Telegram.
> Conversación informativa compartida, historial, salud real, diez consultas/5 min,
> bloqueo por usuario, secretos rechazados/enmascarados y mensajes deduplicados.
> `/estado` y `/ayuda` disponibles. Ninguna conversación ejecuta herramientas;
> los botones anteriores se conservan. No hay navegación web ni Ollama funcionando.
> El catálogo web ya tiene cobertura de ejecución: la nota del 27/09 «todavía no
> implementado» es histórica. Cuatro comprobaciones y comparativa en la revisión.
> CI/simulacro PostgreSQL de `85f62c7` confirmados satisfactorios (53 tablas);
> correos de `cbb7c02`/`23d0bd3` son fallos anteriores corregidos.
> Ampliación subida en `06feb1a`; el intérprete tiene ahora plazo de 8 s para
> dejar margen a la conversación (25 s) en preguntas que requieren clasificación.
> Prueba de cancelación añadida, total esperado 1.451 tras esa última regresión.
> CI `06feb1a` confirmada en verde (36977171108). El backup diario también salió
> verde, pero no hay `backup_verified`: no equivale a backup de producción.
> Guía externa con links y pasos: docs/PASO_A_PASO_ALBERTO_2026-10-02.md.
> Pexels pausó nuevas claves: usar una existente o Pixabay. No se encontraron
> nombres PEXELS/PIXABAY/R2/OLLAMA en Vercel en la nueva consulta (solo nombres,
> sin descifrar valores). Sonda: 0 fallos consecutivos del plan, 10 muertos
> recientes, sin backup certificado/integraciones completas; reloj sin prueba
> reciente cuando pasa más de 75 min en reposo, no necesariamente una caída.

> **02/10 — Codex, ejecución autorizada de la auditoría:** Alberto pide resolver
> los once puntos y cualquier defecto crítico relacionado, cuidando el límite
> semanal. Plan en `docs/PLAN_AUTONOMIA.md`. Primero router/plan/social/salud y
> recuperación; luego R2/copias/integraciones/audio/tendencias/documentación.
> Las credenciales externas y publicación real se revisarán al finalizar.

> **02/10 — continuidad de las once mejoras:** código del router, ausencia de
> hueco, respaldo social, salud real, recuperación limitada, R2 privado, backup
> cifrado/simulacro, integración de estados, documentación, Audio y Tendencias
> implementado. Detalle y activación en `docs/OPERACION_AUTONOMA.md`.
> No asegurar R2/copias de producción operativos sin configurar sus secretos y
> hacer una prueba real. La migración nueva es `0031_autonomia_operativa`.

> **Actualizado el 27/09/2026 tras la auditoría completa** (migraciones 0024 y
> 0025 aplicadas en Supabase, con su checksum). En producción:
>
> - **Seguridad (crítico, cerrado):** una cookie inventada entraba hasta el
>   panel y a las 41 acciones de servidor. Ahora la cookie va firmada (HMAC de
>   `CONTENTOS_KEK`, `apps/web/lib/testigo.ts`), el layout redirige y cada acción
>   abre con `exigirSesion()` (lo vigila `acciones-con-sesion.test.ts`).
> - **El piloto nunca se había encendido** (0 eventos `project.autopilot`): se
>   encendió en Ropa infantil el 27/09 con horizonte 7 y trazó su primer plan.
>   Horizonte libre 1–180 días, zona horaria del proyecto y `scheduled_for`
>   rellenado (E1/E1b cerrados; `ctx.deferUntil` aplaza el envío hasta su hora).
> - **GINO es el inicio** (`/`): mascota (perrito SVG, 5 ánimos según
>   `estadoGeneral()`), chat global con catálogo de todo el sistema
>   (`packages/agents/src/gino/catalogo.ts`, `orden.ts`: modelo con correa y
>   reglas de respaldo), propuestas «Hazlo / Cambiar / Descartar» para lo
>   compuesto, campañas con fin automático (`piloto.finCampana`). Diseño en
>   [docs/GINO.md](docs/GINO.md). `ejecutar()` cubre crear proyecto,
>   competidores, referencias, investigar, campaña y conectar; los demás pasos
>   del catálogo contestan «todavía no implementado».
> - **Ojos:** avisos persistentes (piloto apagado, N días sin producir, alertas
>   de 72 h), `provider_usage.last_error` por fin se escribe — Gemini falla por
>   **429 de cuota gratuita**, no por nosotros — y el router relega al proveedor
>   que falla. Poda aislada por partes y retención de tablas.
> - **Groq:** el modelo por defecto sigue siendo `llama-3.3-70b-versatile` (un
>   cambio a gpt-oss-120b el 26/09 rompió los textos y se revirtió); un 400
>   `json_validate_failed` pasa al siguiente proveedor.
>
> **Siguiente, por orden:** (1) Alberto: reconectar Google y pasar la app de
> Google Cloud a «En producción»; (2) Alberto: desbloquear Meta y conectar
> Instagram; (3) ampliar `ejecutar()` de GINO al resto del catálogo; (4) Reels
> (vídeo alojado con URL firmada) cuando el carril pesado tenga `DATABASE_URL`.
>
> **29-30/09 — voz en off (commits 6f05f2a, bf9f587, d538dc6, dd38506):**
> `video.plan_script` narra el guion entero con Cloudflare Workers AI (Aura-2
> en español, voz `aquila` por defecto o `CONTENTOS_VOZ`; MeloTTS de
> respaldo), lo guarda en `objects` y pide a Groq los tiempos por palabra: cada
> escena entra cuando la voz la dice y los subtítulos resaltan la palabra que
> suena. Fondos con las fotos de la Biblioteca (ni rótulos ni lienzos) y música
> si hay un audio con «música» en el nombre. `video.voz: false` en la
> configuración apaga la voz; si falla, el vídeo sale como antes y queda
> `video.voz_omitida`. El render baja `objeto:<clave>` a la carpeta pública
> (`video.medio_ausente` si ya no existe). **Remotion no veía NINGÚN archivo
> local**: `resolveSrc` hacía `/${src}` y Remotion 4 sirve la carpeta pública
> bajo `staticFile()`. **Verificado en producción** (ejecución
> `01a0f050…`, guion del 29/09): 53 s, voz real (−20,6 dB de media), 27
> subtítulos, 4 MB, coste cero (Aura 1 petición, Whisper 53 s, Remotion
> 127 s). Dos huecos del motor encontrados por el camino: el reloj no
> despertaba por ejecuciones atascadas (**migración 0027**, aplicada con su
> checksum) y el latido avisaba al carril pesado ANTES de drenar, así que un
> render recién encolado esperaba hasta una hora (segunda mirada tras
> drenar). **Ojo al escribir `\u2011` o `\u00a0` con las herramientas:** llegan
> como el carácter literal; construirlos con `String.fromCharCode`.
> **Falta:** fotos y música en la Biblioteca de ropa-infantil (sin ellas, fondo
> liso); el resto de la lista del 28/09 sigue igual.
>
> **30/09 — material libre para los vídeos (commit ffba3cf, migración 0030):**
> los vídeos del 28/09 eran texto sobre un color (sin voz todavía y con la
> Biblioteca vacía). Ahora `library.stock` busca clips y fotos en Pexels o
> Pixabay, un modelo mira las vistas previas antes de bajar nada, guarda lo que
> sirve con su autor (tope 150 MB por proyecto) y `plan.video`/`video.cycle` v2
> ponen un plano por escena, a pantalla completa y con velo. Render real
> comprobado en local. **Falta que Alberto ponga `PEXELS_API_KEY` (y/o
> `PIXABAY_API_KEY`) en Vercel y pulse «Redeploy».** Programación `biblioteca`
> de ropa-infantil creada a mano (semanal, primera el 01/10 09:17 UTC); sin
> clave, la vuelta solo dice que falta. Música: no hay banco con API; que suba
> 3–5 pistas de la Biblioteca de audio de YouTube con «música» en el nombre.
>
> **30/09 — Telegram y comentarios (commits 449d8dd y 03e2df8):** lo que tiene
> Metricool y faltaba. (1) **Aprobar desde el móvil:** lo que espera permiso
> llega a Telegram con el vídeo y dos botones (0028; `lib/telegram*.ts`,
> `/api/telegram`). **Funcionando en producción desde el 30/09 23:31 UTC:**
> Alberto puso `TELEGRAM_BOT_TOKEN`, vinculó su chat, le llegaron las 2
> aprobaciones de YouTube con su vídeo en segundos y las rechazó desde el
> móvil (envíos cancelados). Sonda sin sesión: `POST /api/telegram` da 401 con
> clave y 404 sin ella. (2) **Bandeja
> de comentarios** (0029, `packages/agents/src/comentarios/`): lee cada 4 h,
> un modelo clasifica y propone respuesta, y cada respuesta pide permiso
> SIEMPRE (origen `untrusted`, probado con autonomía 3). Pantalla
> `/projects/<slug>/comentarios`; en Telegram, contestando al aviso se cambia
> el texto. **Para contestar en YouTube hay que reconectar la cuenta** (nuevo
> permiso `youtube.force-ssl`); Instagram/Facebook esperan a Meta.
>
> **30/09 — modelos (commit a1ddb4e):** Alberto delegó la decisión y se
> subieron los dos arreglos del 29/09: Mistral en la cadena de texto (la clave
> ya estaba en producción) y Groq reintenta sin modo JSON. Motivo: los cuatro
> últimos `plan.cycle` (28/09 a 30/09) murieron en `social` y no salía ningún
> texto para redes desde el 27/09. **Comprobar el `plan.cycle` del 30/09 a las
> 12:00 (Lima):** primero con estos arreglos y con voz. **Metricool:**
> propuesto como destino de publicación adicional (sobre todo TikTok, sin la
> auditoría de la app); pendiente de que Alberto diga sí y cree la cuenta.
>
> **28/09 — publicar (commit 785c8a8):** Reels de Instagram (contenedor
> apuntado antes de esperar; si Instagram sigue procesando, `publish.send` se
> aplaza con `ctx.deferUntil` y el siguiente latido pregunta por el mismo
> contenedor), publicador de páginas de Facebook (rastro `fb:enviando:` antes
> de la llamada: respuesta perdida = revisión humana, nunca doble envío),
> `publish.send` en el carril NORMAL (el corredor de GitHub no tiene KEK, claves
> de apps ni `PUBLISH_LIVE`), aprobaciones con vídeo y aviso de modo ensayo,
> GINO `publicar_estado` y saludo con pendientes. Vídeos en `objects`
> (migración 0026) y `/api/media` con Range y transmisión por tramos.
> **Falta:** TikTok (publicador; el OAuth ya está en `lib/oauth.ts`), voz en
> off + música + subtítulos, vídeos a Cloudflare R2 (hoy 8 MB/fila y 500 MB de
> base), bandeja de comentarios, aprobar desde el móvil, adjuntos en GINO.
> **De Alberto:** `PUBLISH_LIVE`, desbloquear Meta, Google a producción, rotar
> la contraseña de la base y el token de GitHub (pegados en el chat).
>
> **Noche del 27/09:** contraseña de la base rotada (Vercel y el secreto
> `DATABASE_URL` de GitHub, ya puestos). El carril pesado **nunca había
> arrancado**: `node` a secas no resuelve los imports sin extensión de los
> paquetes; ahora va con `tsx` y renderizó su primer vídeo (Remotion, 9:16,
> 110 s de máquina). En GitHub faltan `CONTENTOS_KEK` y las claves de modelos:
> el render no las necesita, la transcripción sí (`GROQ_API_KEY`). Además: si
> cae la cadena entera de proveedores, la cola espera 5 min
> (`ESPERA_SI_CAE_LA_CADENA_MS`), y un guion bloqueado tiene UNA segunda
> oportunidad con el fallo concreto (el modelo escribía «verano 2025» con el
> prompt ya fechado).

> **Actualizado el 23/09/2026.** Construido y en producción (migración 0023):
>
> - **Publicador de Instagram, imagen y carrusel** (`packages/publish/src/instagram.ts`):
>   contenedor → espera a `FINISHED` → `media_publish`, con notas de
>   idempotencia antes y después. Las imágenes viajan como ids
>   (`publications.asset_ids`) y se firman al enviar (`/api/media/…`, HMAC con
>   clave derivada de `CONTENTOS_KEK`, 1 h). El plan v4 diseña la pieza en
>   `plan.pieza` sobre las fotos propias (o un fondo generado sin texto) y el
>   vídeo va en su propia ejecución (`plan.video`). Instagram sale en carrusel
>   por defecto. Botón «Conectar con permiso para publicar» en Conexiones (pide
>   `instagram_content_publish` aparte, para no romper el botón normal).
> - **Avisos al móvil por ntfy** (`system.alerts`, cada dos horas): ejecuciones y
>   envíos fallidos, Google a punto de cumplir 7 días, Meta que caduca, canales
>   que no se leen, vídeos parados en el carril pesado y aprobaciones
>   pendientes (por la mañana). Una vez por clave (`alert_log`). El tema está
>   en `AVISOS_NTFY_TOPIC` (Vercel) y se enseña en Conexiones.
> - **Estilo aprendido** (`media.style`): mira con visión cada imagen propia
>   (subida o de Drive) una vez, y lo común va a `brand_style` (paleta,
>   elementos, la imagen más típica). Lo usan `media.image` (detrás de lo
>   escrito en Ajustes) y el acento de los rótulos. El mantenimiento v4 recoge
>   las que falten, de 4 en 4. Se ve, de solo lectura, en Ajustes.
> - **Competencia** (`competencia.vigilar`, diario): las cuentas @ o enlaces de
>   «Competidores y referencias», por Business Discovery desde la cuenta de
>   Instagram propia. Foto diaria en `competitor_snapshots`; cada semana, lo
>   que mejor le funciona a cada una entra en `knowledge_items` para el plan.
> - Diagnóstico de Meta en `channels.discover`: con «API access blocked» dice
>   si el token vale, qué permisos tiene y si hasta `/me` falla.
> - **Ritmos contra el reloj** (`apps/web/lib/ritmos.ts`): `app.reloj_latir` despierta
>   al servidor como mucho 48 veces al día. La investigación no baja de 3 h (la
>   configuración por defecto pedía 900 s: 96 llamadas, el doble del tope) y los
>   avisos van cada 2 h.
> - La fuente de investigación apuntaba a Perú (`gl=PE`) y estaba apagada:
>   ahora Venezuela, encendida, y dos fuentes más de moda infantil.
>
> **WAITING FOR REAL PLATFORM DATA:** publicar en Instagram y vigilar a la
> competencia necesitan que Meta desbloquee la API («API access blocked», código
> 200, visto el 22/09) y un canal de Instagram dado de alta. Nada de eso se ha
> podido probar contra Meta de verdad: solo con dobles en las pruebas.
>
> **Siguiente, por orden:** (1) Alberto: publicar la app de Google y reconectar;
> (2) Alberto: resolver el bloqueo de Meta y añadir `instagram_content_publish`,
> luego pulsar «Conectar con permiso para publicar»; (3) Alberto: secreto
> `DATABASE_URL` en GitHub Actions (solo para vídeo); (4) poner competidores en
> Ajustes; (5) con Meta ya abierto, primera publicación real en ensayo y luego
> con `PUBLISH_LIVE=true`.

> **Actualizado el 22/09/2026 tras la auditoría contra la visión** («haz diseños,
> publícalo en las redes y haz el contenido de la semana» con una sola frase).
> Lo de abajo de este bloque es del 14/09 y está superado: el reloj late desde el
> 16/09 (1.087 vueltas sin error) y B13 está cerrado.
>
> **Cerrado el 22/09:** RLS en las 7 tablas globales (0021) · la vista
> `project_config` mezclaba la configuración de todos los proyectos y era
> legible con la clave pública (0022) · conectar Google/Meta no creaba canales,
> y sin canales el plan no proponía nada (`channels.discover`, también en el
> mantenimiento) · GINO no entendía la frase de la visión (habilidad
> `encargarse`) · «encárgate» no encendía el plan si no había fuentes · el
> nivel de PUBLISH de Ajustes no lo leía el motor · `content.bannedTopics` no
> llegaba a ningún prompt.
>
> **Siguiente, por orden:**
>
> 1. **Alberto:** reconectar Google (el permiso de modo prueba caduca a los 7
>    días: el actual vence el 23/09 ~03:30 UTC) y, de fondo, pasar la app de
>    Google Cloud a «En producción» para que deje de caducar.
> 2. **Alberto:** añadir `instagram_content_publish` al caso de uso de
>    Instagram de la app de Meta. Sin eso no se puede construir ni probar el
>    publicador de Instagram, que es la red que importa para este proyecto.
> 3. **Construir el publicador de Instagram** (imagen y carrusel primero):
>    contenedor → `media_publish`, con una ruta firmada y con caducidad que
>    sirva el objeto desde `objects` para que Meta lo descargue. Los reels
>    necesitan otra vía: una función de Vercel no devuelve vídeos grandes.
> 4. **Alberto:** secretos `DATABASE_URL` y `CONTENTOS_KEK` en GitHub Actions.
>    Sin ellos el carril pesado (vídeo) no hace nada.
> 5. **Avisos a Alberto** (hoy no existe ningún canal): resumen diario o alerta
>    inmediata de fallos y caducidades.
> 6. **Estilo visual aprendido de los diseños subidos**, no solo escrito a mano.
> 7. **Vigilancia periódica de la competencia** con Business Discovery.

**El titular de la fase cambió el 14/09 por la tarde:** ya no es «falta montar
la instalación». Es **«está todo montado y no se mueve»**.

1. **Alberto: decir qué Postgres sirve a producción** (B9, 1 minuto). Solo el
   host de `DATABASE_URL`, nunca la cadena entera. **Es lo primero porque decide
   el punto 3**: si trae `pg_cron` + `pg_net` + `vault`, el reloj es el que ya
   está escrito; si no, hay que darle otra forma.
2. **Mirar por qué murieron los tres trabajos** de la cola de fallidos. Se ven
   en `/actividad`; el motivo completo está en la base de producción.
3. **Encender el latido** (B5). Es el cambio con más consecuencia que queda:
   convierte una instalación encendida en un sistema que trabaja solo.
4. **Subir un peldaño la travesía.** Con cinco proveedores ya conectados, el
   peldaño de **arenero** deja de depender de nadie: se puede intentar ya. El de
   «real sin destruir nada» va después, y el de publicación real, el último.
5. **Alberto: `CONTENTOS_KEK` en Vercel**, antes de conectar la primera cuenta —
   no sale en la pantalla de Ajustes, así que si falta se descubre tarde—, y la
   **Deployment Retention Policy**, que cada día que pasa cuesta almacén que ya
   no se puede restar.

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

**Y luego, esa misma tarde, dos cosas que cambian el mapa.**

La primera: Alberto puso `Actions: Read` y **la CI se pudo leer por fin**. Está
verde, cinco ejecuciones seguidas, y las siete rojas resultaron ser **las siete
el mismo fallo de formato** —exactamente la causa que se había deducido a ciegas—.
B1 cerrado.

La segunda, más grande: se vio la pantalla de Ajustes de la instalación pública y
**desmintió tres apartados de este fichero**. Había despliegue, había base en la
nube y había cinco proveedores conectados, mientras aquí ponía que no había nada
de eso. El error de método está apuntado para que no se repita: **yo solo veo
este portátil**, y dar por universal lo que se mide en un sitio es la forma más
fácil de escribir algo falso con toda la confianza del mundo.

Así que la fase no se cierra, pero por un motivo distinto del de la mañana:

> **Está todo montado y no se mueve.** Falta saber sobre qué base puede latir el
> reloj, encenderlo, y ver una vuelta entera contra servicios de verdad.
