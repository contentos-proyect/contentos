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

## ⚠️ Lo primero: las claves viven en DOS sitios

Esto se descubrió el 14/09/2026 mirando la pantalla de Ajustes de la
instalación pública, y explica una confusión que esta misma guía provocaba:

| Sitio                                         | Qué lee                          | Cómo se comprueba                                 |
| --------------------------------------------- | -------------------------------- | ------------------------------------------------- |
| **Tu portátil**                               | `.env.local` en la raíz del repo | `npm run doctor`                                  |
| **La instalación en Vercel** (la que trabaja) | Variables del panel de Vercel    | abrir **`/ajustes`** en la web y leer la pantalla |

**`npm run doctor` solo ve el primero.** Corre en tu ordenador y mira tu
fichero; no tiene forma de preguntarle a Vercel qué variables tiene puestas. Así
que _«el doctor dice que no hay nada configurado»_ y _«producción tiene cinco
proveedores conectados»_ pueden ser verdad **a la vez**, y hoy lo son.

Regla práctica, para no perder una tarde:

- ¿Vas a probar algo **en tu ordenador** (`npm run dev`, GINO en local)? La
  clave va en `.env.local` y se comprueba con `npm run doctor`.
- ¿Quieres que lo use **el sistema que trabaja solo**? La clave va en **Vercel**
  → _Settings → Environment Variables_, y **hay que volver a desplegar** para
  que la coja. Se comprueba abriendo `/ajustes`.
- ¿Las dos cosas? Entonces la misma clave en los dos sitios. Y para
  `CONTENTOS_KEK` esto **no es opcional**: valores distintos en cada sitio
  significan que cada sitio lee credenciales distintas y ninguno entiende las
  del otro.

---

## Estado real, en una tabla

Los estados son los del [§32 del encargo](#vocabulario-de-estados) y se leen de
izquierda a derecha: nada llega a `VERIFICADO` sin pasar por los anteriores.

| Proveedor / pieza      | Capacidad en ContentOS           | En tu portátil        | **En producción**          | Variable(s)                                    | Te toca a ti                                            |
| ---------------------- | -------------------------------- | --------------------- | -------------------------- | ---------------------------------------------- | ------------------------------------------------------- |
| Google AI Studio       | Texto · visión · OCR             | NO CONFIGURADO        | ✅ **CONECTADO**           | `GOOGLE_AI_API_KEY`                            | nada                                                    |
| Groq                   | Texto · transcripción            | NO CONFIGURADO        | ✅ **CONECTADO**           | `GROQ_API_KEY`                                 | nada                                                    |
| OpenRouter             | Texto · visión (modelos `:free`) | NO CONFIGURADO        | ✅ **CONECTADO**           | `OPENROUTER_API_KEY`                           | nada                                                    |
| Cloudflare Workers AI  | Generar imagen · respaldo de voz | NO CONFIGURADO        | ✅ **CONECTADO**           | `CLOUDFLARE_ACCOUNT_ID` `CLOUDFLARE_API_TOKEN` | nada                                                    |
| Mistral                | Respaldo para leer capturas      | NO CONFIGURADO        | ✅ **CONECTADO**           | `MISTRAL_API_KEY`                              | nada                                                    |
| Vercel                 | Dónde vive la web                | —                     | ✅ **desplegado**          | (varias)                                       | nada                                                    |
| GitHub (token del PAT) | Leer los fallos de la CI         | —                     | ✅ **VERIFICADO**          | —                                              | nada                                                    |
| Base de datos          | Dónde vive todo                  | PGlite, en disco      | ✅ **Supabase**            | `DATABASE_URL`                                 | nada, ya está                                           |
| ↳ y esa base           | Su API REST llevaba días caída   | —                     | ✅ **arreglada 14/09**     | —                                              | nada, resuelto                                          |
| Supabase (mi acceso)   | Que pueda leerla yo solo         | —                     | ✅ **con token**           | `CONTENTOS_SUPABASE_TOKEN`                     | nada, hecho el 14/09                                    |
| **El reloj**           | Que el motor avance solo         | —                     | ✅ **latiendo cada 5 min** | `WORKER_SECRET`                                | nada, hecho el 15/09                                    |
| CONTENTOS_KEK          | Cifrar credenciales de cuenta    | falta en `.env.local` | ✅ **puesta**              | `CONTENTOS_KEK`                                | solo si quieres usarlo en local                         |
| Carril pesado          | Sondar y montar vídeo largo      | —                     | ✅ **con timbre**          | `GITHUB_REPOSITORY` `GITHUB_DISPATCH_TOKEN`    | nada, hecho el 15/09                                    |
| FFmpeg                 | Sondar, cortar y montar vídeo    | —                     | ❌ no encontrado           | `FFMPEG_PATH`                                  | nada, es mío                                            |
| Google Cloud (OAuth)   | Subir a YouTube · leer Drive     | —                     | NO CONFIGURADO             | `GOOGLE_CLIENT_ID` `GOOGLE_CLIENT_SECRET`      | [punto 10](#10-google-cloud-youtube-y-drive)            |
| Meta                   | Instagram y Facebook             | —                     | NO CONFIGURADO             | `META_APP_ID` `META_APP_SECRET`                | [punto 11](#11-y-12-meta-instagram-y-facebook-y-tiktok) |
| TikTok                 | TikTok                           | —                     | NO CONFIGURADO             | `TIKTOK_CLIENT_KEY` `TIKTOK_CLIENT_SECRET`     | [punto 12](#11-y-12-meta-instagram-y-facebook-y-tiktok) |
| Sentry                 | Ver los errores de producción    | —                     | NO CONFIGURADO             | `SENTRY_DSN`                                   | opcional                                                |

**De dónde sale la columna de producción:** de la pantalla `/ajustes` de
`contentos-web.vercel.app`, leída el 14/09/2026 a las 14:47. No es una
suposición ni una lista escrita a mano: esa pantalla la construye
`apps/web/lib/sistema.ts` preguntándole a cada adaptador si está disponible, así
que un proveedor sale ahí **solo si su clave está puesta y el adaptador la da
por buena**.

**Y lo que esa columna NO significa.** `CONECTADO` quiere decir que la clave
existe y el adaptador la acepta. **No** quiere decir que se haya hecho una
llamada de verdad: los cinco marcan `0` peticiones hoy. Para eso hace falta que
el motor se mueva, y ahora mismo no se mueve.

---

## Por dónde empezar

No hace falta hacerlo todo, ni en un día. Y la lista es **más corta que ayer**,
porque tres de las tandas que había aquí ya están hechas: el permiso del token,
las claves de los cinco proveedores y la instalación en Vercel.

**El estado de hoy cabe en una frase: está todo montado y no se mueve.**

1. **[Una captura de los errores de Postgres](#15-los-111-errores-por-hora-de-postgres)** · 30 segundos, y **es lo primero**: la base está rechazando 111 de cada 113 peticiones y nadie sabe por qué.
2. **[El token de Supabase para ContentOS](#16-darle-a-contentos-su-propia-conexion-con-supabase)** · 5 minutos. Con esto dejo de pedirte capturas y miro yo, en solo lectura y atado a tu proyecto. Arregla el punto 1 para siempre.
3. **[Encender el reloj](#9-el-reloj-que-el-motor-avance-solo)** · el cambio con más consecuencia que queda. El motor lleva **casi cuatro días parado**: sin esto, ContentOS es una web, no un sistema autónomo. **Pero después de saber qué pasa con el punto 1**, no antes.
4. **[CONTENTOS_KEK en Vercel](#2-contentos_kek-la-clave-maestra)** · 1 minuto, y antes de conectar la primera cuenta. No sale en la pantalla de Ajustes, así que si falta te enteras al conectar YouTube, que es el peor momento.
5. **[La retención de despliegues en Vercel](#8-vercel-la-instalacion-publica)** · 2 minutos, y cuanto antes mejor: lo que se acumula no se puede restar después.

Lo de las plataformas (YouTube, Meta, TikTok) va después, y tiene su propio
ritmo porque **depende de revisiones ajenas que tardan días**.

---

## 0. ¿Qué base de datos es la de producción? — ✅ CONTESTADO

> **Contestado el 14/09/2026 a las 14:54**, con una captura del panel de
> Supabase. Ya no hay que hacer nada aquí; se deja escrito porque de esto cuelga
> el reloj del punto 9.

Es **Supabase**, y la buena noticia es que trae las tres extensiones que el
reloj necesita:

| Dato                | Valor                                     |
| ------------------- | ----------------------------------------- |
| Organización        | `contentos-proyect's Org` · plan **FREE** |
| Proyecto            | `contentos` · rama `main` (PRODUCTION)    |
| Referencia          | `nmmwkxlgfotnrkvvkiqa`                    |
| Región              | South America (São Paulo) · `sa-east-1`   |
| Máquina             | NANO · `t4g.nano`                         |
| Estado              | Healthy · CPU 3 % · disco 14 % · RAM 53 % |
| Conexiones          | 7 de 60                                   |
| Copias de seguridad | **ninguna**                               |

**Y aquí me equivoqué yo, por segunda vez el mismo día y de la misma manera.**
Este apartado decía, en mayúsculas, «**No es Supabase**». Lo decía porque
consulté tu cuenta de Supabase y salían dos proyectos, los dos de DinerControl.
Lo que no se me ocurrió es que **tienes dos organizaciones**, y que la consulta
solo alcanzaba una. Otra vez medí lo que tenía a mano y lo di por el todo. Queda
escrito porque el error importa más que el dato: **cuando yo diga «no existe»,
léelo siempre como «no lo veo desde donde miro»**.

**La separación con DinerControl no solo se sostiene: esto la demuestra.** El
acceso que yo tengo a Supabase pertenece a la organización `vullamypcfzxavwdimhx`
y **no alcanza** a `contentos`. Son cuentas de organización distintas, y por eso
no puedo leer los registros de esta base yo solo — ver el [punto 15](#15-los-111-errores-por-hora-de-postgres).

---

## 1. Permiso de Actions en el token de GitHub — ✅ HECHO

> **Hecho el 14/09/2026 y comprobado.** El token contesta `200` en
> `/actions/workflows` y `/actions/runs`, y con eso se leyeron las siete
> ejecuciones rojas del 13 y el 14: **las siete fallaron en el mismo paso**, el
> de formato, y ninguna por una prueba ni por un tipo. Está contado en
> [el informe §1](INFORME_ESTABILIZACION.md#1-fallos-de-ci-encontrados).
>
> Lo que tardaba media hora ahora tarda veinte segundos. Se queda escrito el
> resto del apartado por si algún día hay que rehacerlo o renovar el token, que
> **caduca el 11/12/2026**.

**Para qué sirve.** Cuando la CI se pone roja, lo único que llega es un
correo con el asunto y un enlace. Sin este permiso yo no puedo abrir ese enlace:
el token lee el código pero **no** los registros de Actions.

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

> **🟡 Esto ya no hace falta, y conviene saber por qué se queda escrito.**
>
> Producción **ya tiene una base en la nube** y **no es Supabase** (ver el
> [punto 0](#0-que-base-de-datos-es-la-de-produccion)). Así que este apartado
> dejó de ser un paso pendiente: es la guía de un camino que no se tomó.
>
> Se queda por dos razones. La primera, que lo de abajo sobre el **pooler en
> modo transacción** vale igual para cualquier Postgres gestionado con pooler
> delante, y es el tipo de detalle que tumba producción un martes. La segunda,
> que si algún día hay que mudarse a Supabase, el procedimiento está escrito.
>
> **⛔ Y el aviso de la cuota sigue siendo cierto**, comprobado otra vez hoy:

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

## 8. Vercel (la instalacion publica) — ✅ HECHO, con un pendiente

> **Hecho.** La instalación existe y funciona: **`contentos-web.vercel.app`**,
> con la base en la nube y cinco proveedores conectados.
>
> **Y ya no queda ninguno. Corregido el 15/09/2026, mirando el panel.** Este
> apartado mandaba a **Settings → Security → Deployment Retention Policy** «con
> prisa por cómo se cobra». Las dos mitades estaban mal:
>
> - **Esa sección no está en Security.** Security tiene Build Logs, Git Fork
>   Protection, OIDC y «Recently Deleted Deployments» —y ahí dice, hoy, que no
>   hay ningún despliegue borrado—.
> - **Y esta cuenta es Hobby, que no factura.** El razonamiento de GB-mes del
>   [ADR-0023](ADR/0023-presupuesto-vercel.md) vale para Pro. Hobby no tiene
>   excedentes: cuando se pasa de los límites deja de servir, no cobra. Así que
>   no hay nada que se acumule ni nada que corra prisa.
>
> La API lo confirma desde el otro lado: `PATCH /v9/projects` rechaza
> `deploymentExpiration` («should NOT have additional property»). Se lee —hoy 30
> días para todo, conservando los 10 últimos— pero no se escribe. **Es una
> función de plan de pago, y por eso no aparece.**
>
> El resto del apartado se queda como referencia para cuando haya que repetirlo.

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

> **🔴 Y ahora hay una medida de lo que cuesta que no lo esté.**
>
> La pantalla de producción dice **`latido hace 334251s`**. Son **3 días y 21
> horas** desde la última vuelta del motor. Ese número no es una estimación: sale
> de la marca que el motor deja en la base **al terminar cada vuelta**
> (`system_heartbeat`, clave `tick`, escrita en `packages/engine/src/tick.ts:147`).
>
> Con un proyecto activo —«Ropa infantil»—, **en cola 0, en curso 0**, y
> **tres trabajos muertos** esperando en la cola de fallidos.
>
> Traducido: el sistema está encendido, tiene claves, tiene base, tiene proyecto…
> y lleva casi cuatro días sin mover una ficha. **No está roto**: hace
> exactamente lo que dice el código, que es avanzar solo cuando alguien lo
> empuja. Lo que falta es quien lo empuje.
>
> **Antes de ejecutar lo de abajo hay que contestar el
> [punto 0](#0-que-base-de-datos-es-la-de-produccion).** Estas cinco líneas de
> SQL necesitan `pg_cron`, `pg_net` y `vault`, que trae Supabase y no trae todo
> Postgres gestionado. Si tu base no los tiene, **no las fuerces**: dímelo y le
> damos otra forma al latido —hay al menos dos, y ninguna cuesta dinero—.
>
> **Mientras tanto, cómo se empuja a mano.** Y conviene ser exacto, porque yo
> mismo estuve a punto de escribir aquí que basta con abrir la web, y **no
> basta**: mirar una pantalla no mueve nada. Lo que da una vuelta del motor es
> **hacer algo** —aprobar una pieza, lanzar un ciclo, crear un proyecto—: cada
> una de esas acciones termina llamando al motor antes de contestar
> (`apps/web/app/acciones.ts`). O sea que hoy ContentOS avanza **al ritmo al que
> tú lo usas**, que es justo lo que el reloj viene a arreglar.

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

## 13. El carril pesado: el timbre que falta

**Para qué sirve.** Sondar un vídeo o montar un render dura minutos y no cabe en
una función de Vercel. Ese trabajo lo hace **GitHub Actions**, despertado bajo
demanda por el latido: se paga por trabajo hecho, no por preguntar si lo hay.

**Lo que hay hoy, medido:** el flujo existe y **funciona** —la última ejecución
de `Carril pesado` terminó en verde—. Lo que no existe es el timbre. La pantalla
de Ajustes lo dice con todas las letras: `Falta GITHUB_REPOSITORY y
GITHUB_DISPATCH_TOKEN`. Sin esas dos variables **nadie despierta a nadie**, y el
trabajo largo se queda en la cola esperando a que alguien lo drene a mano con
`npm run worker:heavy`.

- **Dónde van:** en **Vercel** → _Settings → Environment Variables_.
  ```
  GITHUB_REPOSITORY=contentos-proyect/contentos
  GITHUB_DISPATCH_TOKEN=el_mismo_token_del_punto_1
  ```
- **Es el mismo token que ya tienes**, el que caduca el 11/12/2026. Con
  `Actions: Read` no basta para esto: para disparar el flujo necesita
  **`Contents: Read and write`**, que ya tenía desde antes (es con lo que se
  empuja).
- **Cómo comprobarlo:** abrir `/ajustes` y ver que esa tarjeta cambia de
  `sin configurar` a **`Se despierta solo en contentos-proyect/contentos`**.
- **Cuándo hacerlo:** cuando haya vídeo de por medio. Hasta entonces no estorba
  que falte, y por eso no está en la lista de arriba.

---

## 14. Lo que no te toca a ti, pero deberías saber que está ahí

Tres cosas que salieron al leer producción. **Ninguna es acción tuya**: las
apunto aquí porque son tuyas de saber, no de hacer.

- **Tres trabajos muertos.** `atascados 3` en la pantalla: agotaron sus
  reintentos y esperan en la cola de fallidos. Se ven en **`/actividad`**. No
  bloquean nada —el resto de la cola sigue— pero cada uno es algo que se pidió y
  no salió. Con la base identificada ([punto 0](#0-que-base-de-datos-es-la-de-produccion))
  se puede mirar por qué murieron.
- **FFmpeg no está en la instalación pública.** `FFmpeg no encontrado`. Es la
  pieza que convierte un vídeo de una hora en texto más ocho fotogramas, o sea
  **la que sostiene todo el ahorro**: sin ella, a los modelos habría que
  mandarles el archivo. Mientras no haya vídeo no se nota, y cuando lo haya, es
  problema mío de empaquetado, no tuyo de credenciales.
- **La primera llamada real sigue sin hacerse.** Los cinco proveedores marcan
  `0` peticiones hoy. Están conectados y nunca les hemos pedido nada de verdad.

---

## 15. Los 111 errores por hora de Postgres

> **✅ RESUELTO el 14/09/2026, y sin la captura.** No era la aplicación: era
> PostgREST contra sí mismo. `db_schema` estaba vacío en la configuración del
> proyecto, así que la API REST recargaba su caché contra un esquema centinela
> inexistente (`pg_pgrst_no_exposed_schemas`, error `3F000`) cada ~32 s y
> `/rest-admin/v1/ready` devolvía 503. Arreglado con `db_schema = "public,
graphql_public"` por la Management API. Verificado: `GET /rest/v1/projects`
> → 200 con fila real, y cero apariciones del error en los registros
> posteriores. **Ojo al matiz:** esto NO era la causa del motor parado —la
> aplicación entra por conexión directa a Postgres, no por REST—.
>
> El resto del apartado se queda como referencia de cómo se diagnosticó.

**Esto es lo más urgente que hay ahora mismo, y necesito treinta segundos
tuyos** para saber qué es. No es una petición de credenciales: es una captura.

En el panel de Supabase, en la última hora:

| Servicio          | Peticiones | Errores   |
| ----------------- | ---------- | --------- |
| **POSTGRES**      | 113        | **111**   |
| Realtime          | 1          | 0         |
| Auth              | 0          | 0         |
| Edge Functions    | 0          | 0         |
| Storage           | 0          | 0         |
| **Tasa de éxito** |            | **2,6 %** |

**Qué significa eso, en cristiano:** algo le está hablando a la base **unas dos
veces por minuto, durante toda la hora, y falla casi siempre**. El dibujo de
barras es regular, como un metrónomo, así que no es alguien navegando por la
web: es un proceso automático repitiendo. Y esto **no se ve desde `/ajustes`**;
solo se ve desde aquí.

**Lo que ya he descartado**, para que no perdamos tiempo los dos:

- **No es el reloj.** La migración `0014_reloj.sql` lo dice en su línea 13:
  _«Esta migración NO activa nada: solo crea las funciones.»_ Y aunque
  estuviera programado, cuando le faltan los secretos **devuelve un texto, no
  falla** (línea 79). No produciría errores.
- **No es falta de sitio ni de máquina.** CPU 3 %, disco 14 %, RAM 53 %, y 7
  conexiones de 60. La base va sobrada.
- **No es un problema de seguridad conocido.** El propio Advisor de Supabase
  dice «No security, performance or health issues found».

O sea que **no lo sé**, y no me lo voy a inventar. Los candidatos que quedan
—credenciales caducadas reintentando, una tabla que no existe, un proceso viejo
que quedó colgado— se distinguen leyendo **una sola línea** del registro.

- **Dónde entrar:** <https://supabase.com/dashboard/project/nmmwkxlgfotnrkvvkiqa>
  → en la barra de la izquierda, **Logs** → **Postgres Logs**.
- **Qué hacer:** mandarme una captura de **tres o cuatro de esas líneas rojas**.
  Con el texto del error me basta.
- **Qué NO hacer:** no hace falta que toques nada, ni que me des ninguna clave.
  Solo mirar.

**Por qué merece la pena antes que encender el reloj:** el reloj lo que hace es
despertar al motor para que trabaje contra esta base. Si la base está
rechazando casi todo lo que le llega, encender el reloj sería ponerle gasolina a
un motor con el tubo de escape tapado. Primero saber qué falla.

---

## 16. Darle a ContentOS su propia conexión con Supabase

> **✅ HECHO el 14/09/2026.** El token vive en la variable de usuario de
> Windows `CONTENTOS_SUPABASE_TOKEN` y caduca hacia el **13/12/2026**. En la
> práctica se usa por la **Management API** (`api.supabase.com/v1/projects/…`)
> antes que por el MCP: es de escritura y no obliga a reiniciar la aplicación.

**Esto arregla el problema de raíz**, en vez de que me mandes capturas cada vez.
Y de paso contesta la duda de si las conexiones de MCP se pisan entre proyectos:
**no se pisan**, porque cada repositorio tiene el suyo.

Cómo está montado hoy, comprobado leyendo los ficheros:

| Repositorio      | Fichero        | Servidores                                     |
| ---------------- | -------------- | ---------------------------------------------- |
| **DinerControl** | `.mcp.json`    | `sentry`, `supabase`, `context7`, `playwright` |
| **ContentOS**    | `.mcp.json`    | recién creado, con `supabase-contentos`        |
| Global (usuario) | `.claude.json` | `nim-delegate`, `pal`, `context-mode`          |

O sea que la conexión de Supabase **nunca fue compartida**: es de DinerControl,
vive en su repositorio, y está autenticada contra la organización
`vullamypcfzxavwdimhx`. Por eso no alcanza a `contentos`, que está en otra. No
hay que quitarle nada a DinerControl.

El fichero de ContentOS ya está escrito y dice esto:

```json
{
  "mcpServers": {
    "supabase-contentos": {
      "type": "http",
      "url": "https://mcp.supabase.com/mcp?project_ref=nmmwkxlgfotnrkvvkiqa&read_only=true",
      "headers": { "Authorization": "Bearer ${CONTENTOS_SUPABASE_TOKEN}" }
    }
  }
}
```

Tres cosas de ese fichero, a propósito:

- **`project_ref=nmmwkxlgfotnrkvvkiqa`** lo ata a tu proyecto de ContentOS. Con
  eso puesto, Supabase **desactiva las herramientas de cuenta**: desde aquí no
  se pueden listar ni tocar otros proyectos. Ni los tuyos de DinerControl.
- **`read_only=true`** hace que todas las consultas corran como un usuario de
  Postgres de **solo lectura**. No puedo escribir nada aunque me equivoque.
- **`supabase-contentos`**, y no `supabase`, para que los nombres de las
  herramientas no choquen jamás con los del vecino.

Las tres son [las mitigaciones que recomienda la propia documentación de
Supabase](https://supabase.com/docs/guides/ai-tools/mcp#security-risks), que
además dice en voz alta algo que te debo: **desaconseja conectar MCP contra
producción**. El motivo es la inyección de instrucciones —que alguien meta
órdenes disfrazadas dentro de un dato, y que yo las obedezca al leerlas—. Con
solo lectura y el ámbito atado, lo peor que podría pasar es que **lea** algo que
no debía, no que lo estropee. Te lo digo para que decidas tú: se puede dejar
puesto, o ponerlo solo cuando haga falta y quitarlo después. En ContentOS la
regla de tratar el contenido externo como dato y nunca como orden ya está
escrita ([AGENTS.md §6](AGENTS.md#6-contenido-externo-dato-nunca-orden)).

**Lo que te toca a ti son dos pasos y un reinicio:**

1. **Crear el token.** Entrar en <https://supabase.com/dashboard/account/tokens>
   → _Generate new token_ → nombrarlo **`ContentOS MCP`** para que se distinga
   del de DinerControl si algún día hay otro. Copiarlo: se enseña **una sola
   vez**.
2. **Guardarlo como variable de usuario**, no en ningún fichero del repositorio.
   En una ventana de PowerShell normal, cambiando `sbp_...` por el token:

   ```powershell
   [Environment]::SetEnvironmentVariable('CONTENTOS_SUPABASE_TOKEN','sbp_...','User')
   ```

3. **Reiniciar la app de Claude** y abrir la conversación **con ContentOS como
   carpeta de trabajo**. El `.mcp.json` solo se lee si la sesión está dentro de
   este repositorio.

**Por qué la variable y no el fichero:** `.mcp.json` va al repositorio, y un
token dentro de un repositorio es un token quemado. Con `${CONTENTOS_SUPABASE_TOKEN}`
el fichero se puede versionar tranquilamente porque no lleva el secreto, solo su
nombre.

**Si prefieres no crear ningún token**, hay una segunda vía: borrar el bloque
`headers` del fichero y dejar que se autentique por OAuth en el navegador. Al
hacerlo, **la pantalla pregunta qué organización autorizas** — hay que elegir
`contentos-proyect's Org`, que es justo el paso que se falló la primera vez. Es
más limpia en cuanto a secretos, pero depende de un diálogo interactivo que en
esta versión de la app no siempre aparece; por eso propongo la del token.

---

## 17. Los demás MCP: Vercel, Sentry y los que no tienen cuenta

Sí, pasa lo mismo con todos, **pero cada servicio lo resuelve de una manera
distinta**, y eso cambia el trabajo que da cada uno. Comprobado en la
documentación oficial de cada uno el 14/09/2026, no de memoria:

| Servicio       | ¿Se puede atar a un proyecto?  | Cómo se ata                                         | ¿Admite token en vez de OAuth?  |
| -------------- | ------------------------------ | --------------------------------------------------- | ------------------------------- |
| **Supabase**   | ✅ sí, por parámetro en la URL | `?project_ref=…&read_only=true`                     | ✅ sí, cabecera `Authorization` |
| **Vercel**     | ✅ sí, pero **desde su CLI**   | `vercel link` y luego `vercel mcp --project`        | ❌ solo OAuth                   |
| **Sentry**     | ✅ sí, por **ruta** en la URL  | `https://mcp.sentry.dev/mcp/{org}/{proyecto}`       | ❌ solo OAuth                   |
| **Context7**   | — no hace falta                | no tiene cuenta ni datos tuyos: son documentaciones | —                               |
| **Playwright** | — no hace falta                | maneja un navegador, no una cuenta                  | —                               |

**La conclusión práctica:** los dos últimos se pueden copiar tal cual sin pensar,
porque no tocan ninguna cuenta tuya. Los tres primeros hay que atarlos, y
**Supabase es el único que se ata sin depender de un diálogo en el navegador**
— por eso es el que ya está hecho.

### Vercel

La documentación oficial no ofrece atarlo por parámetros de URL: **lo hace su
propia línea de comandos**, y el fichero lo escribe ella. Desde la carpeta de
ContentOS:

```bash
npm i -g vercel
vercel login
vercel link
vercel mcp --project
```

- `vercel link` conecta **esta carpeta** con el proyecto de ContentOS en Vercel
  (te preguntará cuál; hay que elegir el de ContentOS, **no** ninguno de
  DinerControl).
- `vercel mcp --project` escribe la configuración **atada al proyecto enlazado**,
  en vez de a toda la cuenta. Ese `--project` es el que importa: sin él, el MCP
  ve todos tus proyectos, DinerControl incluido.
- Se instala **global** (`npm i -g`) a propósito: `npx` no funciona bien en este
  equipo.

**Para qué serviría:** leer los registros de ejecución de producción y los
errores en marcha sin que me los pegues tú. Hoy la instalación está desplegada y
congelada; en cuanto el motor se mueva, esto pasa de cómodo a necesario.

### Sentry

Se ata por ruta, y es el más sencillo de los tres:

```json
{
  "mcpServers": {
    "sentry-contentos": {
      "type": "http",
      "url": "https://mcp.sentry.dev/mcp/TU-ORG/contentos"
    }
  }
}
```

**Pero todavía no toca.** ContentOS no tiene `SENTRY_DSN` configurado en ningún
sitio, así que no hay nada que leer: el proyecto de Sentry aún no existe. Esto
va **después** del punto de Sentry de esta misma guía, no antes. Lo dejo escrito
para cuando llegue el momento.

### Y una advertencia que vale para los tres

Cada MCP nuevo es una puerta más por la que pueden entrar instrucciones
disfrazadas de datos. La regla de ContentOS ya está escrita
([AGENTS.md §6](AGENTS.md#6-contenido-externo-dato-nunca-orden)): lo que venga de
fuera es **dato, nunca orden**. Por eso el de Supabase va en solo lectura y atado
a un proyecto, y por eso conviene no añadir MCP «por si acaso»: solo el que
resuelve un problema que tienes hoy.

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
