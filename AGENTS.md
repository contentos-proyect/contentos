# ContentOS — traspaso para el agente que toma el control

Escrito el 01/10/2026 por Claude (que llevó el proyecto hasta aquí) para Codex.
**Desde hoy el responsable de todo el proyecto eres tú**, de principio a fin:
código, pruebas, base de datos, despliegues, conexiones y seguimiento de lo que
el sistema hace solo. Alberto decide; tú ejecutas y le informas.
Es el punto de entrada. El detalle histórico está en [RETOMAR.md](RETOMAR.md);
la arquitectura, en [docs/](docs/). Cuando algo de aquí choque con el código,
manda el código: compruébalo antes de afirmarlo.

## 1. Qué es y para quién

ContentOS es un community manager autónomo: investiga, planifica, escribe
guiones, monta vídeos con voz, pide permiso, publica, mide y aprende. Se habla
con él a través de **GINO** (chat dentro de la web). Producción:
**https://contentos-web.vercel.app**. Su dueño es **Alberto** (no programador).

## 2. Reglas con Alberto (no negociables)

1. **Todo en español**, también los avisos cortos entre pasos y sobre todo el
   resumen final, en lenguaje llano y sin jerga. Se ha quejado muchas veces de
   textos en inglés: quiere poder leer lo que haces mientras lo haces.
2. **«Evaluar» es solo evaluar.** Si pide evaluar o explicar, informa y
   propone; no arregles, no hagas commit ni despliegues sin su «sí». Si pide
   construir o ejecutar, tienes autonomía total.
3. **Secretos:** nunca pongas, repitas ni pegues contraseñas, claves o tokens
   en ningún sitio. Las claves las pone Alberto en Vercel. No descifres
   variables de Vercel (solo lista nombres). Si una clave aparece en una
   captura o en el chat, no la uses y recomienda rotarla.
4. **Decisiones suyas:** encender la publicación real (`PUBLISH_LIVE`), los
   niveles de autonomía y cualquier gasto de dinero.
5. **Calidad antes de subir:** pruebas del paquete tocado + `npm run
verify:rapido` (formato, lint, tipos, paridad de documentación) en verde.
   Si cambia algo visible, compruébalo en local en el navegador.
6. **Migraciones:** se aplican a mano en producción **antes** de subir el
   código que las usa (ver §5). Son inmutables.
7. **Tras cada despliegue, limpia Vercel:** deja solo el despliegue que sirve
   producción y uno de respaldo (ver §5).
8. **Cuida su límite de uso:** trabaja con lecturas acotadas (grep, rangos de
   líneas); nada de lanzar muchos agentes en paralelo sin necesidad.
9. **Trampas de este equipo (Windows):** no edites TypeScript con `node -e` ni
   heredocs que lleven comillas invertidas o `${}` (Bash las destroza en
   silencio); usa edición de ficheros. Los escapes `‑` / ` ` acaban
   como carácter literal invisible: genéralos con `String.fromCharCode`.

## 3. Mapa del código

Monorepo npm workspaces + Turborepo, TypeScript estricto, pruebas con Vitest.

| Paquete             | Qué hace                                                                                                                                                                                                                                                                                                         |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web`          | Next.js **16.3.8** (App Router). ¡No es el Next que conoces! Lee `node_modules/next/dist/docs/` antes de usar una API. Pantallas, acciones de servidor (`'use server'`, cada una empieza con `await exigirSesion()`; hay una prueba que lo exige), rutas `/api/*`, `proxy.ts` cierra todo salvo rutas nombradas. |
| `packages/engine`   | Motor de flujos (DAG). Pasos con capacidad (READ/WRITE/PUBLISH…), aprobaciones, reintentos, carriles **inline** (Vercel) y **heavy** (GitHub Actions `heavy.yml`). `tick.ts` es el latido. Origen `untrusted` ⇒ siempre pide aprobación (ADR-0009).                                                              |
| `packages/agents`   | Todos los pasos (`builtin.ts` registra pasos y flujos; `wiring.ts` lo cablea). Carpetas: research, content, plan, video, media, publish, learning, comentarios, biblioteca, gino, drive, avisos.                                                                                                                 |
| `packages/db`       | Postgres (Supabase) en producción y **PGlite** en local y pruebas (`createTestDb` de `@contentos/db/testing`). Migraciones en `packages/db/migrations/` (0001–0038). Tabla `objects`: archivos ≤ 8 MB locales; R2 privado configurable para vídeos y archivos grandes, hasta 512 MB.                             |
| `packages/video`    | Plantillas → EDL (`templates.ts`) y render con **Remotion 4** (FFmpeg de respaldo).                                                                                                                                                                                                                              |
| `packages/media`    | Voz (Cloudflare Aura‑2), transcripción (Groq Whisper), visión (Gemini), imagen (Cloudflare), bancos libres (`bancos.ts`: Pexels/Pixabay).                                                                                                                                                                        |
| `packages/publish`  | YouTube, Instagram, Facebook (+ ensayo). Bandeja de comentarios (`comentarios.ts`).                                                                                                                                                                                                                              |
| `packages/adapters` | Router de modelos de texto gratuitos (Groq, Gemini, Mistral, OpenRouter…).                                                                                                                                                                                                                                       |

El **reloj**: `pg_cron` cada 5 min llama a `app.reloj_latir()`, que solo
despierta a Vercel (`/api/worker/tick`) si `app.reloj_hay_trabajo()` da motivo;
tope 48 llamadas/día. Ritmos en `apps/web/lib/ritmos.ts`.

## 4. Cómo trabajar en local

```bash
npm install
npm run db:migrate          # migra la PGlite local (.data/contentos); sin DATABASE_URL no toca producción
npm run verify:rapido       # formato + paridad + lint + tipos
npx vitest run              # dentro de cada paquete (apps/web, packages/*)
npm run dev --workspace=@contentos/web   # web en http://localhost:3100 (ver .claude/launch.json)
```

- Para el servidor de desarrollo **antes** de migrar (PGlite es en proceso).
- Cuenta SOLO local para entrar: `.data/cuenta-local-de-prueba.json` (no la
  pegues en el chat). En local no hay claves de modelos.
- FFmpeg está instalado vía winget; Remotion renderiza en local (la primera vez
  descarga Chrome Headless).

## 5. Producción y accesos (dónde están las cosas, nunca sus valores)

**Vercel** — equipo `team_S3isJyUOLmFlOuBIqkY6xjsH`, proyecto
`prj_pJZbC2qB7IYvEJigz9AlM5DZbBPm` (`contentos-web`, raíz `apps/web`, plan
Hobby). Token en la variable de usuario de Windows `VERCEL_TOKEN` (caduca hacia
el 14/12/2026; Bash no la hereda, léela desde PowerShell con
`[Environment]::GetEnvironmentVariable('VERCEL_TOKEN','User')`). API REST con
`?teamId=`: `GET /v9/projects/{id}/env` (nombres), `POST /v13/deployments`
`{name, deploymentId, target:'production'}` para redesplegar,
`GET /v4/aliases/contentos-web.vercel.app` → despliegue que sirve producción,
`DELETE /v13/deployments/{id}` para limpiar. Un push a `main` despliega solo;
un push solo de documentación queda CANCELED (bórralo).

**Supabase** — proyecto `nmmwkxlgfotnrkvvkiqa`. Para consultas y escrituras:
API de gestión `POST https://api.supabase.com/v1/projects/nmmwkxlgfotnrkvvkiqa/database/query`
con el token de la variable de usuario `CONTENTOS_SUPABASE_TOKEN`.
**Ojo:** existe otra organización de Supabase (DinerControl): no la toques.
Migración nueva en producción = ejecutar su SQL dentro de `begin; … commit;`
y en la misma transacción
`insert into schema_migrations (version, checksum)` con
`checksum = sha256(contenido del .sql con saltos LF)[0..16]` (lo mismo que
`packages/db/src/migrate.ts`). Tablas de proyecto: `select
app.enable_project_isolation('tabla')`; tablas globales: RLS sin políticas +
revoke a `anon`/`authenticated`.

**GitHub** — repo privado `contentos-proyect/contentos`. El `gh` de la máquina
está en otra cuenta: usa el token que va dentro de la URL del remoto `origin`
(`git push` funciona tal cual). Los secretos de Actions los pone Alberto a mano.
`heavy.yml` (render pesado) lo despierta Vercel con `GITHUB_DISPATCH_TOKEN`; el
28/09 daba 401 (mirar `system_heartbeat` clave `heavy_dispatch`); hay cron de
respaldo cada 6 h. A GitHub le faltan `CONTENTOS_KEK` y claves de modelos.

**Google (YouTube y Drive)** — proyecto de Cloud `contentos-508803`, app OAuth
en **modo prueba**: el permiso caduca a los 7 días y hay que reconectar.

**Meta (Instagram/Facebook)** — app `1708301246914243`, porfolio propio
`957914999971851`. **Bloqueada desde el 29/09** («API access blocked», también
con la clave de la app): reconectar no lo arregla, es cosa de Meta.

**Telegram** — bot `contentos_alberto_bot`, `TELEGRAM_BOT_TOKEN` en Vercel,
webhook `/api/telegram` (secreto HMAC derivado del token). Chat de Alberto
vinculado y verificado el 30/09 (`telegram_chats`). Sonda sin sesión:
`POST /api/telegram` da 401 con clave puesta y 404 sin ella.

**Sondas** — `GET /api/worker/tick` separa reloj, producción, integraciones y backup;
`healthy: true` exige las cuatro comprobaciones satisfactorias, no solo el reloj.
una ruta con cookie inventada debe dar 307 a `/login`.

## 6. Estado a 01/10/2026

> Esta sección es histórica. Actualización 02/10: once mejoras implementadas,
> migración 0031 aplicada y simulacro PostgreSQL real en verde (53 tablas,
> commit 85f62c7). GINO conversa también por Telegram, con historial y salud;
> conversar nunca ejecuta acciones y las órdenes siguen en la web. No hay Ollama
> ni navegación web conversacional. R2/backup de producción pendientes. Leer
> primero la actualización vigente de RETOMAR y la revisión integral del 02/10.

Funciona en producción: investigación, plan con calendario, guiones, textos
por red, vídeo con **voz en off + subtítulos** (Remotion en GitHub Actions),
aprobaciones en la web y **por Telegram** (vídeo + Aprobar/Rechazar), **bandeja
de comentarios** (leer, clasificar, proponer respuesta; cada respuesta pide
permiso; en Telegram se cambia el texto contestando al aviso) y **material
libre** (`library.stock`: busca clips/fotos en Pexels/Pixabay, un modelo mira
las vistas previas antes de bajar, guarda con autor, tope 150 MB/proyecto;
`plan.video` y `video.cycle` v2 ponen un clip por escena a pantalla completa
con velo).

- Único proyecto con piloto automático: **ropa-infantil**
  (`01a08c9e-df57-710d-adc8-aa2f01640f59`). Solo YouTube conectado
  (`@joseescalona-v5z`). Programaciones: plan (12 h), avisos (2 h),
  comentarios (4 h), biblioteca (semanal; primera el 01/10 09:17 UTC),
  competencia, aprendizaje, mantenimiento.
- `PUBLISH_LIVE` **apagado**: todo lo aprobado se ensaya, nada sale de verdad.
  0 publicaciones reales. Coste en modelos: cero (capas gratuitas).
- Base de datos ~27 MB de 500 MB.
- Últimos commits: `ffba3cf` material libre, `c799c15`/`03e2df8`
  comentarios, `449d8dd` Telegram. Árbol limpio.

## 7. Pendiente

**De Alberto** (recuérdaselo, no lo hagas tú):

1. Poner `PEXELS_API_KEY` (y opcional `PIXABAY_API_KEY`) en Vercel y pulsar
   **Redeploy**. Sin eso `library.stock` solo dice que falta la clave.
2. Reconectar YouTube en Conexiones (nuevo permiso `youtube.force-ssl` para
   leer/contestar comentarios; el 30/09 YouTube negó la lectura).
3. Subir 3–5 pistas de música (Biblioteca de audio de YouTube) con «música» en
   el nombre.
4. Desbloquear la app de Meta; rotar la contraseña de la base, el token de
   GitHub y el del bot (salieron en el chat o en capturas); pasar Google a
   producción; decidir `PUBLISH_LIVE`; decidir Metricool (propuesto para TikTok).

**Técnico** (tuyo):

- Cuando exista la clave de Pexels: comprobar la primera vuelta de
  `library.stock` (salida del paso, `assets` con `origin='external'`,
  `stock_seen`) y el siguiente `plan.video`: que el render con clips quepa en
  el tiempo de GitHub Actions y que el vídeo se vea bien.
- Revisar que `plan.cycle` saque el paso `social` (Mistral/Groq arreglados el
  30/09).
- Huecos externos: estadísticas de Facebook, publicador de TikTok y secretos
  que faltan en GitHub Actions; comprobar disparo bajo demanda. R2 y backup
  están implementados desde el 02/10, pero no operativos sin configurar sus
  secretos y verificar las cuentas. Migraciones actuales: 0001–0038; Postgres
  conserva objetos pequeños y referencias a R2 para vídeos/archivos grandes.

## 8. Dónde leer más

- Actualización 18/10: calendario manual, historial oficial textual, conector
  opcional y Atención WhatsApp con aprendizaje revisable por número. Estado y
  pruebas en [docs/AMPLIACION_2026-10-18.md](docs/AMPLIACION_2026-10-18.md);
  cuentas y primer envío pendientes, con guía en
  [docs/ACTIVAR_ASISTENTES.md](docs/ACTIVAR_ASISTENTES.md). No confundir código
  publicado con WhatsApp conectado ni activar envíos al retomar.

- [docs/OPERACION_AUTONOMA.md](docs/OPERACION_AUTONOMA.md): mejoras del 02/10,
  activación de R2/backups y orden de comprobaciones externas.
- [RETOMAR.md](RETOMAR.md): §17 notas fechadas de cada día (lo más reciente
  arriba), §18 instrucciones para retomar, §14 errores conocidos, §16 qué no tocar.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/WORKFLOW_ENGINE.md](docs/WORKFLOW_ENGINE.md),
  [docs/SECURITY.md](docs/SECURITY.md), [docs/ADR/](docs/ADR/),
  [docs/ACCIONES_DE_ALBERTO.md](docs/ACCIONES_DE_ALBERTO.md).
- `.env.example`: todas las variables, con enlaces para conseguir cada clave.
- Notas de trabajo de Claude (accesos, trampas, preferencias de Alberto), una
  por fichero: `C:\Users\Alberto Local\.claude\projects\C--Users-Alberto-Local-Desktop-ContentOS\memory\`
  (índice en `MEMORY.md`). Lo esencial ya está resumido arriba.
- `apps/web/AGENTS.md` y `docs/AGENTS.md`: reglas específicas de esas carpetas.
