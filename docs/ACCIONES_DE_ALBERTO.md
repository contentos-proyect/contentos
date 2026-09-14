# Acciones que solo puede hacer Alberto

Todo lo que ContentOS no puede resolver solo, con la guía exacta para cada cosa
y **cómo comprobar después que funciona de verdad**.

> **Antes y después de cualquiera de estas acciones:**
>
> ```bash
> npm run doctor
> ```
>
> Pregunta a cada proveedor de verdad y dice, credencial a credencial, si está
> `VERIFICADO`, `CONFIGURADO`, `RECHAZADO` o `NO CONFIGURADO`. Nunca imprime un
> secreto: solo los cuatro últimos caracteres. No gasta cuota de nadie: todas
> sus llamadas son lecturas.
>
> Última ejecución completa: **14/09/2026 — 18 variables, ninguna configurada.**
> No existe `.env.local` en este ordenador.

---

## Estado real, en una tabla

Los estados son los del [§32 del encargo](#vocabulario-de-estados) y se leen de
izquierda a derecha: nada llega a `VERIFICADO` sin pasar por los anteriores.

| Proveedor / pieza      | Capacidad en ContentOS                   | Estado           | Variable(s)                                    | Tipo de bloqueo | Cómo se verifica       |
| ---------------------- | ---------------------------------------- | ---------------- | ---------------------------------------------- | --------------- | ---------------------- |
| GitHub (token del PAT) | Leer los fallos de la CI · carril pesado | **IMPLEMENTADO** | `GITHUB_REPOSITORY` `GITHUB_DISPATCH_TOKEN`    | D · credencial  | `npm run doctor`       |
| CONTENTOS_KEK          | Cifrar credenciales de cuenta            | **IMPLEMENTADO** | `CONTENTOS_KEK`                                | B · manual      | `npm run doctor`       |
| Cloudflare Workers AI  | Generar imagen · respaldo de voz         | **IMPLEMENTADO** | `CLOUDFLARE_ACCOUNT_ID` `CLOUDFLARE_API_TOKEN` | D · credencial  | `npm run doctor`       |
| Google AI Studio       | Texto · visión · OCR                     | **IMPLEMENTADO** | `GOOGLE_AI_API_KEY`                            | D · credencial  | `npm run doctor`       |
| Groq                   | Texto · transcripción                    | **IMPLEMENTADO** | `GROQ_API_KEY`                                 | D · credencial  | `npm run doctor`       |
| OpenRouter             | Texto · visión (modelos `:free`)         | **IMPLEMENTADO** | `OPENROUTER_API_KEY`                           | D · credencial  | `npm run doctor`       |
| Mistral                | Respaldo para leer capturas              | **IMPLEMENTADO** | `MISTRAL_API_KEY`                              | D · credencial  | `npm run doctor`       |
| Supabase               | Base de datos desplegada                 | **IMPLEMENTADO** | `DATABASE_URL`                                 | E · infra ⛔    | `npm run doctor`       |
| Vercel                 | Dónde vive la web                        | **IMPLEMENTADO** | (varias)                                       | E · infra       | abrir la URL           |
| Reloj (pg_cron)        | Que el motor avance solo                 | **IMPLEMENTADO** | `WORKER_SECRET`                                | E · infra       | `system_heartbeat`     |
| Google Cloud (OAuth)   | Subir a YouTube · leer Drive             | **IMPLEMENTADO** | `GOOGLE_CLIENT_ID` `GOOGLE_CLIENT_SECRET`      | D · credencial  | conectar en Conexiones |
| Meta                   | Instagram y Facebook                     | **IMPLEMENTADO** | `META_APP_ID` `META_APP_SECRET`                | C · aprobación  | conectar en Conexiones |
| TikTok                 | TikTok                                   | **IMPLEMENTADO** | `TIKTOK_CLIENT_KEY` `TIKTOK_CLIENT_SECRET`     | C · aprobación  | conectar en Conexiones |
| Sentry                 | Ver los errores de producción            | **IMPLEMENTADO** | `SENTRY_DSN`                                   | E · infra       | provocar un error      |

**Ninguna fila está en `CONFIGURADO` todavía.** Es la foto honesta del
14/09/2026: el circuito de cada una está escrito y probado contra dobles, y
ninguna ha hablado nunca con el servicio real.

---

## Por dónde empezar

No hace falta hacerlo todo, ni en un día. Tres tandas, en este orden:

1. **[Permiso de Actions en el token](#1-permiso-de-actions-en-el-token-de-github)** · 2 minutos. Desbloquea que yo lea los fallos de la CI en vez de reconstruirlos commit a commit.
2. **[CONTENTOS_KEK](#2-contentos_kek-la-clave-maestra)** + **[Cloudflare](#3-cloudflare-workers-ai)** + **[Google AI](#4-google-ai-studio-gemini)** · 15 minutos. Con esto el sistema genera imágenes, lee capturas y escribe textos de verdad, en local y gratis.
3. **[Supabase](#7-supabase-la-base-de-datos-de-verdad)** + **[Vercel](#8-vercel-la-instalacion-publica)** + **[el reloj](#9-el-reloj-que-el-motor-avance-solo)** · una tarde. Es lo que convierte «gestiona los próximos treinta días» en algo que ocurre sin que nadie mire. **⛔ Empieza por leer el aviso del punto 7: tu cuota gratuita de Supabase está agotada y esa tanda no se puede terminar hoy.**

Lo de las plataformas (YouTube, Meta, TikTok) va después, y tiene su propio
ritmo porque **depende de revisiones ajenas que tardan días**.

---

## 1. Permiso de Actions en el token de GitHub

**Para qué sirve.** Hoy, cuando la CI se pone roja, lo único que llega es un
correo con el asunto y un enlace. Yo no puedo abrir ese enlace: el token que hay
en este repositorio lee el código pero **no** los registros de Actions. La
investigación del 14/09 hubo que hacerla reconstruyendo cada commit en una copia
de trabajo y pasándole prettier a mano. Con este permiso, un fallo de CI se lee
entero en veinte segundos.

- **URL oficial:** https://github.com/settings/personal-access-tokens
- **Cuenta necesaria:** la cuenta de GitHub **`contentos-proyect`** (no la
  personal `sanguialbert`; esa no ve este repositorio).
- **Navegación exacta:**
  1. Entra en la URL de arriba con la cuenta `contentos-proyect`.
  2. En la lista aparece el token que usa este repositorio. Es el que caduca el
     **11/12/2026**. Púlsalo.
  3. Baja a **Permissions → Repository permissions**.
  4. Busca la fila **Actions**. Ahora pone _No access_.
  5. Cámbiala a **Read-only**.
  6. _(Opcional, y recomendado)_ pon también **Checks** en **Read-only**: es lo
     que permite preguntar «¿pasó la CI en este commit?» sin descargar registros.
  7. Baja del todo y pulsa **Update token**.
- **Qué se copia:** nada. El token no cambia de valor y el `git push` sigue
  funcionando igual.
- **Variables:** para _empujar_ no hace falta ninguna: el token ya vive en el
  remoto local del repositorio. Para que yo pueda **leer** la CI, y de paso para
  el carril pesado, ese mismo token tiene que estar también en `.env.local`:
  ```
  GITHUB_REPOSITORY=contentos-proyect/contentos
  GITHUB_DISPATCH_TOKEN=el_mismo_token
  ```
  **Es un solo token con dos usos**: `Contents: Read and write` (empujar y
  disparar el carril pesado) más `Actions: Read` (leer la CI). Si no lo tienes
  guardado, su valor está en el remoto de este repositorio —`.git/config`, línea
  `url`—. Míralo tú: yo no lo imprimo nunca.
- **Notas de seguridad:** en Actions, _Read-only_ es lo mínimo que sirve y lo que
  hay que poner. No pongas _Read and write_: con escritura se pueden lanzar y
  cancelar ejecuciones, y aquí solo hace falta leer.
- **Cómo probar** (desde la carpeta del repositorio):
  ```bash
  npm run doctor
  ```
- **Resultado esperado:** dos filas en el bloque _Carril pesado (GitHub
  Actions)_:
  - `✅ GITHUB_DISPATCH_TOKEN · VERIFICADO · con permiso de escritura en Contents`
  - `✅ Leer los registros de la CI · VERIFICADO`
- **Fallo común:** editar el token de la cuenta equivocada. Si sigue sin
  funcionar, comprueba arriba a la derecha con qué cuenta has entrado.
- **Mientras tanto**, la CI se mira aquí:
  https://github.com/contentos-proyect/contentos/actions

---

## 2. CONTENTOS_KEK (la clave maestra)

**Para qué sirve.** Cifra las credenciales de las cuentas (el token de YouTube,
el de Drive, el de Instagram) antes de guardarlas en la base. **Sin ella no se
guarda ninguna cuenta**: conectar YouTube falla con «Falta CONTENTOS_KEK». No es
una clave de nadie, la generas tú y no se pide a ningún sitio.

Y hace algo que conviene entender, porque es lo que sostiene el aislamiento
entre proyectos: cada credencial se cifra **atada a su proyecto, su proveedor y
su etiqueta**. Si alguien copiara la fila del token de YouTube de _Vacas_ a
_Ropa infantil_, al usarla **no descifra**. El aislamiento deja de depender de
que las consultas estén bien escritas ([ADR-0008](ADR/0008-gestion-de-secretos.md)).

- **URL oficial:** ninguna. Se genera en tu ordenador.
- **Cuenta necesaria:** ninguna.
- **Cómo se crea** (en la carpeta del repositorio):
  ```bash
  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  ```
  Sale una línea de 64 caracteres hexadecimales. Esa es la clave.
- **Variable:** `CONTENTOS_KEK`
- **Dónde ponerla:** en `.env.local`, en la raíz del repositorio. **Ese fichero
  todavía no existe**: créalo copiando `.env.example`, que explica cada variable.
  ```
  CONTENTOS_KEK=aquí_los_64_caracteres
  ```
- **Notas de seguridad:**
  - **Guárdala en tu gestor de contraseñas AHORA.** Si se pierde, las
    credenciales guardadas quedan ilegibles para siempre y hay que reconectar
    cada cuenta a mano. No hay recuperación: eso es lo que significa que el
    cifrado funcione.
  - `.env.local` está en `.gitignore` y no se sube nunca.
  - Cuando despliegues, **la misma clave** tiene que estar en Vercel y en los
    secretos de GitHub (`heavy.yml` la usa). Distinta clave en cada sitio = cada
    sitio lee credenciales distintas.
- **Cómo probar:**
  ```bash
  npm run doctor
  ```
- **Resultado esperado:** `✅ CONTENTOS_KEK · VERIFICADO · cifra, descifra y
aísla por proyecto`. El doctor no se fía del formato: cifra un secreto de
  prueba, lo descifra, y **comprueba que desde otro proyecto NO se abre**.
- **Fallo común:** pegar la clave con un salto de línea o con comillas. Si el
  doctor dice `RECHAZADO · tiene 65 caracteres`, es eso.

---

## 3. Cloudflare Workers AI

**Para qué sirve.** Es quien **genera las imágenes** (Flux) y hace de respaldo
para transcribir audio. Sin estas dos variables, pedir una imagen encola el
trabajo y el paso falla diciendo exactamente qué falta —que es lo correcto: no
se finge una imagen.

Nivel gratuito: **10.000 neuronas diarias**, compartidas entre imagen y audio.
Por eso los dos adaptadores descuentan del mismo contador. **No pide tarjeta.**

- **URL oficial:** https://dash.cloudflare.com/profile/api-tokens
- **Cuenta necesaria:** una cuenta de Cloudflare (gratuita). Si no la tienes:
  https://dash.cloudflare.com/sign-up
- **Navegación exacta:**
  1. Entra en https://dash.cloudflare.com/profile/api-tokens
  2. **Create Token**.
  3. Baja hasta **Create Custom Token** y pulsa **Get started**.
  4. Ponle nombre: `ContentOS`.
  5. En **Permissions**, elige: **Account** · **Workers AI** · **Read**.
  6. En **Account Resources**, deja tu cuenta seleccionada.
  7. **Continue to summary** → **Create Token**.
  8. **Copia el token ahora.** Cloudflare no lo vuelve a enseñar nunca.
- **Y además hace falta el identificador de cuenta:** está en la barra de
  direcciones del panel, o en cualquier página de tu cuenta. Son **32
  caracteres hexadecimales**.
- **Variables:**
  ```
  CLOUDFLARE_ACCOUNT_ID=los_32_caracteres
  CLOUDFLARE_API_TOKEN=el_token_que_acabas_de_copiar
  ```
- **Dónde ponerlas:** `.env.local`.
- **Notas de seguridad:** **Read** basta y es lo que hay que poner. Un token con
  permisos de edición sobre la cuenta entera es un token que, si se filtra,
  permite tocar tus dominios. Workers AI · Read solo permite pedir inferencia.
- **Cómo probar:**
  ```bash
  npm run doctor
  ```
- **Resultado esperado:** `✅ Cloudflare Workers AI · VERIFICADO · token activo`.
  El doctor lo comprueba contra el endpoint oficial de verificación de tokens
  (`GET /user/tokens/verify`), que **no gasta neuronas**.
- **Fallo común:** pegar el **Zone ID** en vez del **Account ID**. Los dos son
  32 hexadecimales y se parecen. El doctor avisa si el formato no cuadra, pero
  no puede distinguir uno de otro: si el token verifica y las imágenes fallan
  con un 404, es esto.
- **Cómo verificar desde ContentOS de verdad:** abre GINO en un proyecto y
  escribe `genera una imagen de un plato de pasta servido`. Tiene que aparecer
  en la biblioteca.

---

## 4. Google AI Studio (Gemini)

**Para qué sirve.** Es el proveedor más completo de los gratuitos: escribe
textos, **lee capturas de pantalla** (la función «Analizar enlaces» vive de
esto) y hace OCR de fotogramas. Cuota gratuita amplia y **sin tarjeta**.

- **URL oficial:** https://aistudio.google.com/apikey
- **Cuenta necesaria:** una cuenta de Google cualquiera.
- **Navegación exacta:**
  1. Entra en https://aistudio.google.com/apikey
  2. **Create API key**.
  3. Elige un proyecto de Google Cloud o deja que cree uno.
  4. Copia la clave.
- **Variable:** `GOOGLE_AI_API_KEY`
- **Dónde ponerla:** `.env.local`.
- **Notas de seguridad:** esta clave da acceso a la API de Gemini de ese
  proyecto. No la pegues en ningún sitio que no sea `.env.local` y el panel de
  Vercel.
- **Cómo probar:** `npm run doctor` → `✅ Google AI Studio (Gemini) ·
VERIFICADO`.
- **Fallo común:** una clave restringida por IP o por referente. Desde un
  servidor no hay referente y la IP cambia; si el doctor dice `RECHAZADO ·
HTTP 403`, quita las restricciones o crea una clave sin ellas.

---

## 5. Groq

**Para qué sirve.** Transcribe audio (Whisper large v3 turbo) y escribe texto,
muy rápido. Es el primero de la lista para transcribir porque gana en calidad,
en velocidad y en cuota. **Sin tarjeta.**

- **URL oficial:** https://console.groq.com/keys
- **Cuenta necesaria:** cuenta de Groq (se crea con Google o GitHub).
- **Navegación exacta:** entrar → **Create API Key** → ponerle nombre → copiar.
  Groq tampoco la vuelve a enseñar.
- **Variable:** `GROQ_API_KEY`
- **Cómo probar:** `npm run doctor` → `✅ Groq · VERIFICADO`.

---

## 6. OpenRouter

**Para qué sirve.** Texto, y visión de respaldo, **solo con modelos que terminan
en `:free`**. Si se configura un modelo sin ese sufijo, el sistema deja de
considerarlo gratuito y lo mete bajo el pestillo del dinero, que es justo lo que
debe pasar.

- **URL oficial:** https://openrouter.ai/keys
- **Cuenta necesaria:** cuenta de OpenRouter.
- **Navegación exacta:** entrar → **Create Key** → nombre → copiar.
- **Variable:** `OPENROUTER_API_KEY`
- **Cómo probar:** `npm run doctor` → `✅ OpenRouter · VERIFICADO`. (Se
  comprueba contra `GET /api/v1/key`, no contra `/models`: ese último es público
  y un 200 ahí no demostraría que la clave vale.)

---

## 6b. Mistral (opcional)

Respaldo para leer capturas cuando Gemini agota cuota. **Aviso que conviene
leer:** en su plan gratuito «Experiment», Mistral puede usar las peticiones para
entrenar. Si el contenido de un proyecto no debe salir, no configures esto.

- **URL oficial:** https://console.mistral.ai/api-keys
- **Variable:** `MISTRAL_API_KEY`

---

## 7. Supabase (la base de datos de verdad)

**Para qué sirve.** Hoy la base vive en PGlite, un Postgres dentro del proceso
de Node, sobre `./.data/contentos`. Funciona y es real, pero **vive en este
ordenador**. Para que ContentOS trabaje con el portátil apagado, la base tiene
que estar en la nube. Y además es donde vive el reloj (punto 9).

> **⛔ Antes de intentarlo: tu cuota gratuita de Supabase está agotada.**
>
> Lo he comprobado hoy (14/09/2026) leyendo tu cuenta, solo lectura: tu
> organización —`sanguialbertcod@gmail.com's Org`, plan **free**— tiene **dos
> proyectos activos**, `DinerControl` y `dinercontrol-prod`, los dos en marcha.
> Y el plan gratuito de Supabase da derecho a **dos proyectos activos**, contados
> por usuario propietario sobre todas sus organizaciones; los proyectos en pausa
> no cuentan ([FAQ de facturación de Supabase](https://supabase.com/docs/guides/platform/billing-faq),
> verificado hoy).
>
> O sea: **«New project» te va a rechazar**, y crear otra organización no lo
> arregla porque el límite te sigue a ti. No es un fallo de ContentOS ni algo que
> yo pueda resolver desde aquí. Las salidas son tuyas, y ninguna es obvia:
>
> 1. **Pausar el proyecto de Supabase que ya no uses.** Yo no toco nada de
>    DinerControl, ni para mirar si uno de los dos está de más: esa decisión y esa
>    mano son tuyas.
> 2. **Pasar la organización a Pro** (de pago). No lo contrato ni lo activo sin
>    que me lo digas tú.
> 3. **Otro Postgres gestionado gratuito.** Antes de mandarte a ninguno hay que
>    verificar que soporta las cuatro extensiones de las que depende el sistema
>    —`pgvector`, `pgmq`, `pg_cron`, `pg_net`—. No te doy un nombre sin
>    comprobarlo.
> 4. **Quedarte como estás.** ContentOS funciona hoy entero sobre PGlite, en
>    local. Lo que no hay así es el reloj: nada avanza con el portátil apagado.
>
> Todo lo de abajo sigue siendo correcto **el día que haya sitio para el
> proyecto**; no lo intentes antes.

- **URL oficial:** https://supabase.com/dashboard
- **Cuenta necesaria:** cuenta de Supabase (plan gratuito, **con un hueco libre**
  — ver el aviso de arriba).
- **Navegación exacta:**
  1. **New project**. Región **europea** (la más cercana a donde estén los
     lectores; el plan gratuito no cobra por región).
  2. Guarda la contraseña de la base **en el gestor de contraseñas**: Supabase
     la enseña una vez.
  3. Cuando el proyecto esté listo: **Project Settings → Database → Connection
     string**.
  4. Elige **Transaction pooler**, el del **puerto 6543**.
- **Variable:** `DATABASE_URL`
- **⚠️ Esto no es un detalle:** tiene que ser el pooler en **modo transacción
  (6543)**, no el de sesión (5432). El modo sesión tiene techo de clientes —en
  otro proyecto del mismo usuario tumbó producción— y además **rompe el
  aislamiento por RLS**, que depende de que `SET LOCAL` muera con la
  transacción. El doctor mira el puerto y avisa.
- **Después, aplicar el esquema:**
  ```bash
  npm run db:migrate
  ```
  **Para el servidor de desarrollo antes de migrar.** PGlite es una base en
  proceso: si el servidor la tiene abierta mientras la CLI migra, cada uno
  trabaja sobre su copia y el último en volcar pisa al otro. El síntoma
  desconcierta: la migración dice «aplicada» y la tabla no existe.
- **Cómo probar:** `npm run doctor` → `✅ DATABASE_URL · VERIFICADO · conecta ·
N tablas · pooler en modo transacción`.

---

## 8. Vercel (la instalacion publica)

**Para qué sirve.** Es la instalación pública: la URL que abres desde el móvil y
la que recibe las llamadas del reloj.

- **URL oficial:** https://vercel.com/new
- **Cuenta necesaria:** la cuenta de Vercel **de ContentOS**. Si usas la misma
  que DinerControl, crea al menos un **equipo o proyecto aparte**: las variables
  de entorno de un proyecto no deben poder leerse desde el otro.
- **Navegación exacta:**
  1. **Add New → Project** → importar `contentos-proyect/contentos`.
  2. **Root Directory: `apps/web`.** Sin esto el build no encuentra nada.
  3. En **Environment Variables**, pegar las mismas de `.env.local` que apliquen,
     **más** `CONTENTOS_URL` con la URL pública que te dé Vercel.
  4. Deploy.
- **Después, en el panel** (esto no se puede hacer desde el código):
  **Settings → Security → Deployment Retention Policy**, con los plazos más
  cortos. El almacén de funciones se cobra en GB-mes y es una integral: borrar
  despliegues deja de sumar, pero no resta lo ya acumulado
  ([ADR-0023](ADR/0023-presupuesto-vercel.md)).
- **Notas de seguridad:** `PUBLISH_LIVE` **no** se pone en Vercel todavía. Que el
  sistema publique de verdad es una decisión aparte, y va después de ver el
  circuito entero funcionando con el pestillo cerrado.

---

## 9. El reloj (que el motor avance solo)

**Para qué sirve.** Es lo que convierte «gestiona el contenido de los próximos
treinta días» en algo que ocurre sin que nadie abra la web. **Está escrito y
probado, pero NO activo** ([ADR-0023](ADR/0023-presupuesto-vercel.md)).

**No es un cron de Vercel, y es a propósito.** Un cron de Vercel pregunta «¿hay
trabajo?» cada vez, encendiendo una función para casi siempre descubrir que no.
El plan Hobby da 4 horas de CPU activa al mes —unos 8 minutos al día— y sondear
así se las come en días. Aquí el reloj vive **dentro de Postgres**: pg_cron
pregunta a la base cada 5 minutos, y solo si hay trabajo llama a la web. Los
frenos también están en la base: 15 minutos entre llamadas, 60 si el trabajo
pendiente es del carril pesado, y 48 llamadas al día como techo.

**Sobre la hora:** `*/5 * * * *` significa «cada cinco minutos» y no depende de
ninguna zona horaria, así que aquí no hay nada que convertir a `America/Lima`.
La única tarea con hora fija es la limpieza del registro (`17 4 * * *`), que en
Supabase corre en **UTC**: son las **23:17 de Lima del día anterior**. Es un
borrado de filas viejas y da igual cuándo pase.

**Lo que sí está pendiente y hay que saber:** el plan de contenido guarda una
hora por hueco (`content_plan_slots.hour`) pensada como «hora local del
proyecto», y **hoy nadie la convierte a un instante real**: no existe columna de
zona horaria del proyecto y la publicación no se programa a esa hora, ocurre
cuando das el visto bueno. El calendario ya no te dice «09:00» sino «prevista
09:00», con el aviso de que la pieza sale cuando la apruebas —la hora del plan
es una recomendación suya, no una alarma—. Nunca ha publicado a destiempo: no
publica solo. Cuando quieras que la hora se cumpla de verdad hay que añadir la
zona horaria del proyecto y programar el envío; es una función nueva y está
apuntada como tal en RETOMAR.md (E1).

- **Requisitos previos:** Supabase (punto 7) y Vercel (punto 8) hechos, y
  `npm run db:migrate` aplicado hasta la migración `0014`.
- **Navegación exacta:** panel de Supabase → **SQL Editor** → pegar y ejecutar:
  ```sql
  create extension if not exists pg_cron;
  create extension if not exists pg_net;
  select vault.create_secret('https://TU-URL.vercel.app/api/worker/tick', 'contentos_tick_url');
  select vault.create_secret('EL_MISMO_WORKER_SECRET_DE_VERCEL', 'contentos_worker_secret');
  select cron.schedule('contentos-reloj', '*/5 * * * *', 'select app.reloj_latir()');
  select cron.schedule('contentos-reloj-limpieza', '17 4 * * *',
    $$delete from cron.job_run_details where end_time < now() - interval '3 days'$$);
  ```
- **Variable que hay que generar antes:** `WORKER_SECRET`, con el mismo comando
  que la clave maestra:
  ```bash
  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  ```
  Va en **Vercel** y, con el mismo valor, en el vault de Supabase (línea 4 de
  arriba). Protege `/api/worker/tick` de que lo llame cualquiera.
- **Cómo probar** (en el SQL Editor, al cabo de unos minutos):
  ```sql
  select at, detail from system_heartbeat where key = 'reloj';
  ```
- **Resultado esperado:** una fila reciente que dice qué decidió la última
  vuelta y cuántas llamadas lleva hoy.
- **Para pararlo:** `select cron.unschedule('contentos-reloj');`

---

## 10. Google Cloud: YouTube y Drive

**Para qué sirve.** Subir vídeos a YouTube y recoger material de una carpeta de
Drive. Las dos comparten proyecto de Google Cloud y **un solo par de
credenciales**.

- **URL oficial:** https://console.cloud.google.com/apis/credentials
- **Navegación exacta:**
  1. Crear un proyecto (o usar uno).
  2. **APIs & Services → Library**: activar **YouTube Data API v3** y **Google
     Drive API**.
  3. **APIs & Services → OAuth consent screen**: tipo **External**, rellenar lo
     mínimo, y **añadirte a ti como usuario de prueba**. En modo prueba no hace
     falta la revisión de Google, y los tokens caducan a los 7 días —suficiente
     para ver el circuito entero.
  4. **Credentials → Create Credentials → OAuth client ID → Web application**.
  5. En **Authorized redirect URIs**, pegar **exactamente** la que enseña la
     pantalla de Conexiones del proyecto. Sin `CONTENTOS_URL` puesta es:
     `http://localhost:3100/api/oauth/google/callback`
- **Variables:** `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`
- **Fallo común:** `redirect_uri_mismatch`. La URI tiene que coincidir **carácter
  a carácter**, incluida la barra final o su ausencia, y `http` frente a `https`.
- **Cómo verificar desde ContentOS:** proyecto → **Conexiones** → _Conectar
  Google_. Al volver, la cuenta aparece conectada y con fecha.
- **Aviso sobre la primera subida real:** todo el adaptador de YouTube está
  probado contra dobles construidos desde la documentación, no contra la API.
  **La primera vez va con `PUBLISH_LIVE` apagado**, para ver el circuito entero
  antes de que salga nada.

---

## 11 y 12. Meta (Instagram y Facebook) y TikTok

Estos dos son **tipo C: dependen de una aprobación ajena** y no se resuelven en
una tarde.

- **Meta** — https://developers.facebook.com. Publicar exige pasar su revisión de
  app, y la revisión exige un dominio con la instalación funcionando: el dominio
  `app.contentosredes.top` apuntando a Vercel es lo que fija la URI de
  redirección. Variables: `META_APP_ID`, `META_APP_SECRET`.
- **TikTok** — https://developers.tiktok.com. Hasta pasar su auditoría, **todo lo
  que se publique sale en privado**, sin excepción: es su regla, no una decisión
  de ContentOS. Variables: `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`.

Mientras tanto, ContentOS funciona con el canal de ensayo y con YouTube, que es
el único con adaptador real escrito y probado.

---

## Vocabulario de estados

Para que «funciona» quiera decir siempre lo mismo:

| Estado              | Qué significa exactamente                                        |
| ------------------- | ---------------------------------------------------------------- |
| **NO IMPLEMENTADO** | No hay código. No existe.                                        |
| **IMPLEMENTADO**    | Hay código y pruebas contra dobles. Nunca ha hablado con nadie.  |
| **CONFIGURADO**     | La credencial está puesta en `.env.local` o en el panel.         |
| **CONECTADO**       | Se ha hecho una llamada real y el proveedor ha contestado bien.  |
| **VERIFICADO**      | Se ha hecho el trabajo de verdad de punta a punta y se ha visto. |
| **EN VIVO**         | Está publicando o generando de verdad, con el pestillo abierto.  |

Que algo compile no es «funciona». Que pase las pruebas no es «funciona». Que un
doble conteste no es «funciona».

---

## Lo que NO hay que hacer

- **No contratar nada de pago.** Todo lo de esta lista tiene nivel gratuito y
  ninguno pide tarjeta. Si algo la pide, es que se ha entrado por el sitio
  equivocado.
- **No mezclar credenciales con DinerControl.** Ni las claves, ni la base, ni el
  proyecto de Vercel, ni el de Supabase ([ADR-0022](ADR/0022-vecindad-sin-dependencia.md)).
- **No abrir `PUBLISH_LIVE` hasta haber visto el circuito entero** con el
  pestillo cerrado, incluida una aprobación y un rechazo.
- **No pegar secretos en el chat.** Van a `.env.local` y al gestor de
  contraseñas. Para saber si una clave llegó bien, está `npm run doctor`.
