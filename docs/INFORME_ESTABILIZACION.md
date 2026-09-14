# Informe de estabilización

> **Instantánea del 14 de septiembre de 2026.** Responde uno a uno a los
> dieciséis puntos que pide §39 del encargo. Es una foto con fecha, no un
> documento vivo: el estado que se mantiene al día está en
> [RETOMAR.md](../RETOMAR.md). Si los dos discrepan, manda RETOMAR.
>
> **Revelada esa misma tarde.** Entre la primera versión y esta pasaron dos
> cosas, y las dos cambian respuestas: Alberto dio el permiso `Actions: Read`
> —así que la CI **ya se lee**, y lo que aquí eran deducciones son ahora
> registros— y se vio la pantalla de Ajustes de la **instalación pública**, que
> desmintió tres apartados de esta misma hoja. Lo que decían y lo que resultó
> ser está en cada sitio, sin borrar lo anterior: un informe que se corrige a sí
> mismo en silencio no sirve para saber de qué fiarse.

---

## 1. Fallos de CI encontrados

**Siete ejecuciones rojas**, del 13 y el 14 de septiembre. Todas fallaron en el
**primer** paso del flujo y ninguna llegó a ejecutar los siguientes.

Con el permiso puesto ya están **leídos uno a uno**, y son estos:

| Ejecución     | Commit    | Cuándo (UTC) | Paso que falló |
| ------------- | --------- | ------------ | -------------- |
| `34749089506` | `8752a1d` | 13/09 09:11  | #5 Formato     |
| `34749210287` | `4e212d7` | 13/09 09:15  | #5 Formato     |
| `34775616521` | `43d9b4c` | 13/09 18:45  | #5 Formato     |
| `34809394518` | `ff8b0a4` | 14/09 05:22  | #5 Formato     |
| `34825771024` | `045e003` | 14/09 09:02  | #5 Formato     |
| `34827297135` | `b3ce4eb` | 14/09 09:19  | #5 Formato     |
| `34827411099` | `e426516` | 14/09 09:20  | #5 Formato     |

**El mismo paso las siete veces**, y siempre el mismo trabajo (`verify`). El
registro dice exactamente lo mismo cada vez:

```
> prettier --check "**/*.{ts,tsx,mjs,json,md}" …
Checking formatting...
[warn] packages/agents/src/plan/plan.test.ts
[warn] packages/agents/src/publish/publish.test.ts
[warn] Code style issues found in 2 files. Run Prettier with --write to fix.
##[error]Process completed with exit code 1.
```

Ni una prueba caída, ni un tipo mal, ni un build roto: **siete rojos por
formato**. Lo que cambia entre ejecuciones son solo los ficheros de la lista.

_Cómo se hizo antes del permiso, y por qué queda escrito:_ el token contestaba
`200` en `/repos/contentos-proyect/contentos` y `403` en `/actions/runs`, así
que la investigación se hizo **reconstruyendo cada commit en una copia de
trabajo y pasándole prettier a mano** hasta reproducir el fallo. La causa raíz
que salió de ahí es **la misma** que dicen los registros. Se deja anotado
porque una deducción que luego se confirma es la única forma de saber si el
método valía.

## 2. Causas raíz

**Una sola, y no siete.** `npm run verify` corría **tres** puertas
(`lint typecheck test`) y `.github/workflows/ci.yml` corría **cinco**:
`format:check` y `build` vivían solo en el fichero de la CI.

Consecuencia exacta: un fichero mal formateado pasaba la verificación local en
verde y tumbaba la CI media hora después. El ritual local decía «listo» y el
remoto decía «roto», por el mismo commit.

## 3. Arreglos

Tres capas, para que la causa no pueda volver:

1. `verify` corre ahora **las cinco puertas**.
2. `ci.yml` no ejecuta ninguna por su cuenta: llama a `npm ci` y a
   `npm run verify`. Una sola lista, por construcción.
3. `scripts/paridad-ci.mjs` tumba la verificación si `ci.yml` vuelve a ejecutar
   algo que no sea esos dos comandos, o si `verify` pierde una puerta. Corre
   como **primer paso del propio `verify`**, o sea también dentro de la CI: el
   vigilante se vigila.

Más `.githooks/pre-push`, versionado, que se instala solo con `npm install`.

Commit: `9d728b4`.

## 4. Estado final de CI

| Qué                       | Estado                                             |
| ------------------------- | -------------------------------------------------- |
| `npm run verify` en local | ✅ verde · cinco puertas · 28/28 tareas · salida 0 |
| GitHub Actions            | ✅ **verde y confirmado leyéndolo**                |

Las **cinco ejecuciones posteriores al arreglo**, todas en verde y ninguna roja
por medio:

| Ejecución     | Commit    | Cuándo (UTC) | Resultado  |
| ------------- | --------- | ------------ | ---------- |
| `34862253280` | `9d728b4` | 14/09 15:27  | ✅ success |
| `34864735434` | `2c1769e` | 14/09 15:49  | ✅ success |
| `34866098953` | `ba8005b` | 14/09 16:02  | ✅ success |
| `34884050302` | `1b68a0a` | 14/09 18:58  | ✅ success |
| `34886344558` | `4c902b5` | 14/09 19:21  | ✅ success |

`4c902b5` es la punta de `main`. Y el otro flujo, **Carril pesado**, también
verde en su última vuelta (`34881505595`, `fddd19c`).

O sea que el arreglo no es una teoría: el commit que lo introduce (`9d728b4`,
14/09 10:26) es el primero de la racha verde, y el último rojo es de 09:20 del
mismo día, una hora antes. **§40 `GITHUB CI` pasa a ✅.**

## 5. Recuento de pruebas

**1033 pruebas en 55 ficheros**, todas en verde. Sumadas de la última ejecución
de `npm test` sobre los nueve paquetes.

Creado en esta fase:

- `packages/agents/src/e2e.test.ts` — la travesía entera, 9 etapas.
- `packages/agents/src/usage-store.test.ts` — el día del contador de cuota.
- `scripts/paridad-ci.mjs` + su verificación — la paridad local/CI.

## 6. Estado del build

✅ `build` pasa, y desde este arreglo pasa **también en local**: antes solo
existía dentro de la CI, que es precisamente por qué nadie lo veía fallar hasta
media hora después.

## 7. Bloqueadores externos

| #   | Qué                                              | Tipo            | Quién      |
| --- | ------------------------------------------------ | --------------- | ---------- |
| B1  | ~~El token no lee `Actions`~~ · **CERRADO**      | credencial      | —          |
| B2  | No hay `.env.local` **en el portátil**           | manual          | Alberto    |
| B3  | ~~Supabase: cuota agotada~~ · **DEJÓ DE MANDAR** | infraestructura | Alberto    |
| B4  | ~~No hay instalación en Vercel~~ · **CERRADO**   | infraestructura | —          |
| B5  | **El reloj no late: el motor lleva días parado** | infraestructura | Alberto    |
| B6  | Meta exige revisión de app para publicar         | aprobación      | Meta       |
| B7  | TikTok publica en privado hasta pasar auditoría  | aprobación      | TikTok     |
| B8  | La API de vídeo de OpenRouter, sin verificar     | disponibilidad  | yo, con B2 |
| B9  | ~~Sin saber qué Postgres es~~ · **CERRADO**      | información     | —          |
| B10 | FFmpeg no existe en la instalación pública       | infraestructura | yo         |
| B11 | **Postgres rechaza 111 de cada 113 peticiones**  | infraestructura | los dos    |
| B12 | Sin acceso propio a Supabase (token + reinicio)  | credencial      | Alberto    |

**Esta tabla decía otra cosa por la mañana, y conviene ver qué la cambió.**
Decía que no había instalación en Vercel (B4) y que no había ninguna credencial
puesta (B2). Las dos afirmaciones venían de mirar **este ordenador**, que es
donde yo puedo mirar. La pantalla de Ajustes de `contentos-web.vercel.app`
enseña otra cosa: la instalación existe, `DATABASE_URL` apunta a una base **en
la nube**, y hay **cinco proveedores gratuitos conectados** —Gemini, Groq,
OpenRouter, Cloudflare y Mistral—. O sea que B2 era verdad de un sitio y
mentira del otro.

De ahí sale la corrección que más vale de todo este apartado: **las claves viven
en dos sitios** —el portátil y el panel de Vercel— y `npm run doctor` **solo ve
el primero**. Un informe que diga «cero credenciales» sin decir dónde miró está
mal escrito, y este lo estaba.

**Corrección de las 14:54, y es la segunda del mismo día por la misma causa.**
Lo que sigue a este párrafo afirmaba que producción **no** corre sobre Supabase.
Es falso: corre sobre Supabase, proyecto `contentos` (`nmmwkxlgfotnrkvvkiqa`,
`sa-east-1`), en la organización `contentos-proyect's Org`. La deducción se hizo
listando la cuenta y viendo dos proyectos de DinerControl, sin contemplar que
**hay dos organizaciones** y que la consulta solo alcanzaba una. El párrafo se
deja escrito, tachado por este, porque el patrón del error vale más que el dato:
**dos veces el mismo día se confundió «no lo veo» con «no existe»**, primero con
las credenciales de Vercel y ahora con la base. Y se deja porque el límite de
Supabase sigue existiendo y ahora sí afecta: el plan es **free**, con **dos
organizaciones** del mismo propietario.

~~**B3 dejó de mandar, y no porque se resolviera.** La cuota de Supabase sigue
agotada: leída hoy otra vez, la cuenta tiene los mismos **dos** proyectos
activos, `DinerControl` y `dinercontrol-prod`. Producción, por tanto, **no corre
sobre Supabase**. Comprobado además que no se está colando en las bases del
vecino: en las dos, `information_schema` devuelve **cero** tablas de ContentOS
(`system_heartbeat`, `provider_usage`, `runs`, `run_steps`, `content_plan_slots`,
`knowledge_items`, `approvals`). La vecindad sin dependencia se sostiene.~~

**Lo único de ese párrafo que sigue en pie, y es lo importante, es el
aislamiento.** Las dos bases de DinerControl devuelven **cero** tablas de
ContentOS, y ahora hay una prueba mejor: el acceso a Supabase que hay conectado
pertenece a la organización `vullamypcfzxavwdimhx` y **no alcanza** al proyecto
`contentos`. No es que se haya decidido no mirar: es que no se puede. La
vecindad sin dependencia se sostiene, y por construcción.

**B9 cerrado, y en su lugar manda B11.** Ya se sabe qué Postgres es, y es
Supabase, así que trae `pg_cron`, `pg_net` y `vault`: **el reloj de
`0014_reloj.sql` sirve tal cual** y B5 deja de ser un problema de diseño para
ser uno de ejecución. Lo que ha aparecido en su lugar es peor: esa base
**rechaza 111 de cada 113 peticiones** que recibe, a un ritmo constante de dos
por minuto. Descartado el reloj como culpable (`0014_reloj.sql:13` dice que la
migración no activa nada, y la línea 79 muestra que sin secretos **devuelve
texto en vez de fallar**), descartada la falta de recursos (CPU 3 %, disco 14 %,
RAM 53 %, 7 conexiones de 60) y con el Advisor de Supabase sin quejas. **La
causa está sin determinar**, y determinarla cuesta leer una línea del registro
de Postgres — para lo cual hace falta B12, la conexión propia.

**De aquí sale también una consecuencia de facturación que antes no aplicaba:**
el plan **free** de Supabase se cuenta por propietario sobre todas sus
organizaciones, y ahora hay **dos** organizaciones y **tres** proyectos activos
([FAQ de facturación](https://supabase.com/docs/guides/platform/billing-faq)).
Eso no bloquea nada hoy, pero explica por qué B3 no se puede dar por muerto.

## 8. Acciones manuales que hacen falta de Alberto

Por lo que desbloquea, no por dificultad. La lista es **otra** desde esta tarde:
las tres primeras de la mañana ya están hechas.

1. ~~Permiso `Actions: Read`~~ · **hecho**, y la CI se lee (§1 y §4).
2. ~~Claves de los proveedores~~ · **hechas en Vercel**, cinco y gratuitas.
3. ~~Instalación pública~~ · **hecha**: `contentos-web.vercel.app`.
4. **Decir qué Postgres es el de producción** (B9, 1 minuto). Decide si el reloj
   puede ser el escrito o hay que darle otra forma. Es lo primero.
5. **Hacer que el motor vuelva a latir** (B5). Es lo que convierte una
   instalación encendida en un sistema que trabaja.
6. **`CONTENTOS_KEK` en Vercel** (1 minuto). Sin ella no se conecta ninguna
   cuenta: es la llave con la que se cifra todo lo demás. No aparece en la
   pantalla de Ajustes, así que si no está puesta se descubre al conectar
   YouTube, que es el peor momento para descubrirlo.
7. Después: OAuth de Google/YouTube, y mirar los **tres trabajos muertos** que
   hay en producción.

La guía paso a paso de cada una está en
[docs/ACCIONES_DE_ALBERTO.md](ACCIONES_DE_ALBERTO.md).

## 9. Guías exactas creadas

**[docs/ACCIONES_DE_ALBERTO.md](ACCIONES_DE_ALBERTO.md)** — una entrada por
acción, y cada una lleva: URL oficial, la navegación del panel pantalla a
pantalla, **el nombre exacto de la variable**, dónde se pega, el fallo común, y
**la línea concreta que tiene que salir después** para saber que funcionó.

Está escrita para hacerse sin preguntarme nada y sin buscar nada por su cuenta.

## 10. Credenciales verificadas

Hay que partir la respuesta en dos, porque las claves viven en dos sitios y cada
uno se mira de una forma:

| Dónde                 | Estado                                                      | Con qué se mira  |
| --------------------- | ----------------------------------------------------------- | ---------------- |
| Este portátil         | **0 configuradas · 18 sin configurar**, no hay `.env.local` | `npm run doctor` |
| Instalación en Vercel | **5 conectadas**, todas gratuitas                           | pantalla Ajustes |

Las cinco de producción, leídas de la pantalla: **Google AI Studio (Gemini)**
`0/1400 hoy`, **Groq** `0/2000 hoy`, **OpenRouter** (rutas `:free`),
**Cloudflare Workers AI** `0/300` transcripción y `0/40` imagen, y **Mistral**.
Los dos pestillos, cerrados: ni gasto ni publicación real.

**Pero «conectada» no es «verificada», y los ceros lo demuestran.** Que esas
cinco aparezcan ahí significa que la clave está puesta y el adaptador la da por
disponible; los contadores a cero significan que **hoy no se les ha pedido
nada**. Sigue sin haber una llamada real hecha y vista de punta a punta, que es
lo que §32 llama `VERIFICADO`. Con el motor parado (B5) tampoco puede haberla.

`npm run doctor` se escribió en esta fase precisamente para esto: distingue
«la variable tiene texto» de «el servicio contestó que la clave sirve». Antes
`isAvailable()` solo miraba si había texto dentro, que es como dar por buena una
llave por el peso del llavero (`ccc9a41`).

## 11. Estado del planificador

**Escrito, probado y NO activado.** El motor solo avanza cuando alguien abre la
web o corre `npm run worker`.

Y ahora hay una medida de cuánto cuesta eso, que por la mañana no existía. La
pantalla de producción dice **`latido hace 334251s`**: son **3 días y 21 horas**
desde la última vuelta del motor. Ese contador sale de `system_heartbeat` con
clave `tick`, que escribe `tick.ts:147` **al final de cada vuelta**, así que no
es una estimación: es la marca que dejó la última.

Es exactamente el fallo que describe [ADR-0023](ADR/0023-presupuesto-vercel.md)
visto desde fuera. Un sistema que se anuncia como «gestiona el contenido de los
próximos treinta días» lleva casi cuatro días sin mover una ficha, con un
proyecto activo y sin que nada avise. No está roto —hace justo lo que dice el
código— pero **sin reloj, ContentOS no es autónomo: es una web**.

Y le acompañan **tres trabajos en `dead`** (`jobs.state = 'dead'`, la consulta
está en `queries.ts:1282`): agotaron sus reintentos en algún momento antes de
esa última vuelta. Por qué murieron no se sabe desde aquí —el motivo vive en la
base de producción, a la que no tengo credenciales— y se lee en `/actividad`.

Lo que sí está verificado, leyendo el código:

- El planificador es **por intervalo**, no por hora de reloj:
  `where s.enabled and s.next_run_at <= now() and p.status = 'active'`
  ([`scheduler.ts:61`](../packages/engine/src/scheduler.ts)).
- **Suelo de una hora** entre vueltas (`INTERVALO_MINIMO_S = 3600`), en el
  código y no en un formulario, para que ninguna pantalla ni fila vieja pueda
  saltárselo. La razón es de dinero: la CPU activa del plan gratuito son 4 horas
  **al mes** ([ADR-0023](ADR/0023-presupuesto-vercel.md)).
- **Un proyecto en pausa no genera ejecuciones y tampoco se le mueve
  `next_run_at`**: al reanudarlo, cada programación vencida dispara una sola vez.
- **Idempotencia por ventana**: `schedule:<clave>:<ventana>`, así que un tick
  repetido no duplica trabajo.
- El reloj **no es un cron de Vercel** y es a propósito: es pg_cron dentro de
  Supabase preguntando cada 5 minutos y llamando a la web solo si hay trabajo.
  `apps/web/vercel.json` no tiene clave `crons`.

## 12. Verificación de zona horaria

Medido en este equipo, no supuesto:

```
Postgres (PGlite local)   TimeZone = Etc/GMT+5   current_date = fecha de Lima
Node (el proceso)         TZ sin definir         toISOString() = fecha UTC
Equipo                    America/Lima           desfase -300 min
```

Tres hallazgos:

1. **El planificador no depende de la zona horaria en absoluto.** Compara
   `next_run_at <= now()`, los dos `timestamptz`. No hay expresión cron, ni hora
   del día, ni conversión: no puede desviarse por la zona porque nunca pregunta
   qué hora es localmente. Para `America/Lima` esto significa que **no hay nada
   que configurar** y ninguna promesa horaria que verificar.
2. **Un error real, encontrado y corregido** (E5). `provider_usage` tenía dos
   definiciones de «hoy»: el router apuntaba el gasto en fecha UTC y el panel lo
   leía con `current_date`. Con la sesión en `Etc/GMT+5`, **de 19:00 a 23:59
   cada día el panel enseñaba «0 peticiones» con el sistema trabajando**. El
   router nunca se equivocó —lee y escribe con la misma definición, la cuota se
   respetaba—; mentía la pantalla. Ahora hay **una sola** definición
   (`diaDeCuota()` en [`packages/core/src/dia.ts`](../packages/core/src/dia.ts))
   y una prueba que fuerza el desacuerdo desde dos sesiones separadas por 26
   horas.
3. **Lo que cambiará al desplegar, dicho por adelantado** (E1b). En Supabase la
   sesión será UTC, así que el `current_date` del plan
   (`plan/handlers.ts:93` y `:473`) cambiará de día a las **19:00 hora de Lima**,
   no a medianoche. No rompe nada hoy —el plan mira un día por delante— pero es
   justo la columna de zona horaria del proyecto que falta en E1, y es función
   nueva: no se abre en esta fase.

## 13. Pruebas reales realizadas

**Peldaño alcanzado: DRY RUN.** Los de arriba —arenero, real sin destruir, real
con aprobación— **no**, y no por falta de código: falta B2 (credenciales) y B3
(base en la nube).

`packages/agents/src/e2e.test.ts` recorre el circuito entero con **un solo
proyecto que va viviendo hacia delante**, sin limpiar tablas entre etapas. Los
dobles están solo en los bordes; el publicador es el de ensayo de verdad:

| Etapa | Qué demuestra                                                           |
| ----- | ----------------------------------------------------------------------- |
| A     | Un proyecto recién creado está vacío y no se rellena solo               |
| B     | La investigación deja hallazgos **con procedencia**                     |
| C     | El freno para un ciclo **en vuelo**, y al soltarlo sigue donde estaba   |
| D     | Un rechazo cancela, y veinte vueltas después **sigue cancelado**        |
| E     | El día siguiente sigue el mismo plan y saca la pieza del hueco que toca |
| F     | Con el visto bueno, la pieza sale al canal conectado                    |
| G     | Una segunda vuelta el mismo día no publica nada otra vez                |
| H     | El aprendizaje mide lo que hay —nada— y no concluye nada                |
| I     | El proyecto vecino no se ha enterado de nada                            |

**Ninguna prueba ha hablado nunca con un servicio real.** Todos los dobles están
construidos desde la documentación oficial, no grabados de respuestas reales.

## 14. Guardarraíles añadidos

- **Rechazar cancela de verdad.** Antes una aprobación rechazada se aplazaba, no
  se cancelaba: el trabajo seguía vivo esperando otra vuelta. Ahora
  `REJECT → CANCELLED`, y la etapa D de la travesía comprueba que veinte ticks
  después no ha vuelto a `planned` (`b3ce4eb`).
- **La bandeja dice que rechazar deshace el trabajo preparado**, en vez de
  dejarlo a la imaginación (`e426516`).
- **Paridad local/CI**, `scripts/paridad-ci.mjs` (`9d728b4`).
- **El calendario deja de prometer una hora que nadie programa** (`ba8005b`),
  con `formato.test.ts` vigilando que nadie vuelva a formatearla a mano.
- **Una sola definición del día de cuota**, con prueba desde dos zonas horarias
  extremas.
- Y los dos que ya existían y siguen siendo los importantes: **publicar pasa por
  una persona** ([ADR-0013](ADR/0013-publicacion-hitl.md)) **y además por
  `PUBLISH_LIVE`**. Dos cierres independientes a propósito.

## 15. Riesgos que quedan

1. **Producción está encendida y parada, y nada avisa de ello.** Casi cuatro
   días sin latir, tres trabajos muertos, y para enterarse hay que abrir la web
   a mano y leer una píldora. Es el riesgo con más filo de esta lista porque no
   se manifiesta como un error: se manifiesta como que no pasa nada.
2. **Nada ha tocado un servicio real.** Los dobles están hechos desde la
   documentación, y la documentación miente: la cuota de YouTube que se daba por
   buena estaba mal **por dieciséis**. Por eso el registro de
   [INTEGRATIONS §9](INTEGRATIONS.md) se rellena **antes** de tocar cada
   integración.
3. **La cola no se ha probado contra Postgres de verdad con varias conexiones.**
   PGlite serializa, así que `SKIP LOCKED` se ejercita pero la carrera no se
   reproduce ([ADR-0016](ADR/0016-pglite.md)).
4. **El corredor pesado corre en GitHub Actions y no lo despierta nadie.** Esto
   también hay que corregirlo respecto a la mañana: el flujo `Carril pesado`
   lleva días ejecutándose y terminando en verde (la última, `34881505595`). Lo
   que no existe es el timbre: la instalación pública dice
   `Falta GITHUB_REPOSITORY y GITHUB_DISPATCH_TOKEN`, así que el trabajo largo
   —sondar vídeo, renderizar— **espera en la cola a que alguien lo drene**.
5. **FFmpeg no está en la instalación pública.** La pantalla lo dice:
   `FFmpeg no encontrado`. Es la pieza que destila un vídeo de una hora en texto
   más ocho fotogramas, o sea la que sostiene el ahorro entero. Sin ella, todo
   lo de vídeo se queda en la cola aunque sobre cuota en los proveedores.
6. **La primera subida a YouTube es irreversible si se hace mal.** Va con
   `PUBLISH_LIVE` apagado primero, y el adaptador fuerza `private`.
7. **El almacén de funciones de Vercel se cobra en GB-mes**: es una integral.
   Borrar deja de sumar, pero no resta lo acumulado. Poner la Deployment
   Retention Policy en el plazo más corto **el día del despliegue**, no después.

## 16. Siguiente prioridad

**Por orden, y el primero no es mío.** La lista de la mañana se quedó corta el
mismo día: se escribió pensando que había que montar la instalación, y resulta
que ya estaba montada. La de verdad es esta:

1. **Alberto: decir qué Postgres es el de producción** (B9). Un minuto, y es lo
   primero porque **decide el punto 3**: si trae `pg_cron`, `pg_net` y `vault`,
   el reloj es el que ya está escrito; si no, hay que darle otra forma.
2. **Yo: qué mató a los tres trabajos.** Con la respuesta del punto 1 se puede
   mirar; sin ella, solo se puede leer `/actividad` a mano.
3. **Los dos: encender el reloj**, de la forma que permita esa base. Es el
   cambio con más consecuencia de todos: convierte la instalación en un sistema
   que trabaja.
4. **Yo: la travesía subiendo un peldaño cada vez** —ensayo, arenero, real sin
   destruir, real con aprobación—. Con cinco proveedores ya conectados, el
   peldaño de arenero **se puede intentar esta misma semana**, y eso también es
   nuevo desde esta mañana.
5. **Alberto: `CONTENTOS_KEK` en Vercel**, antes de conectar la primera cuenta.
6. **Yo: rellenar INTEGRATIONS §9** con lo que conteste cada servicio real, no
   con lo que prometa su documentación.

---

## Criterio de terminación (§40)

**Esta fase NO está terminada.** Así queda, punto por punto:

| Criterio                           | Estado                                              |
| ---------------------------------- | --------------------------------------------------- |
| LOCAL VERIFY                       | ✅                                                  |
| GITHUB CI                          | ✅ **verde y leído** · 5 verdes seguidas            |
| BUILD                              | ✅                                                  |
| REPOSITORY STABLE                  | ✅                                                  |
| EXTERNAL BLOCKERS IDENTIFIED       | ✅ diez · dos cerrados hoy · dos nuevos             |
| MANUAL GUIDES CREATED              | ✅ `docs/ACCIONES_DE_ALBERTO.md`                    |
| CONFIGURED PROVIDERS VERIFIED      | ⚠️ **5 conectados en Vercel · 0 con llamada real**  |
| SCHEDULER VERIFIED                 | ✅ leído y probado · ❌ **parado hace 4 días** (B5) |
| TIMEZONE VERIFIED FOR AMERICA/LIMA | ✅ medido, con un error corregido (E5)              |
| PUBLICATION GUARDRAILS VERIFIED    | ✅ los dos pestillos, cerrados en producción        |
| REAL-WORLD E2E TESTS PERFORMED     | ⚠️ solo el peldaño DRY RUN                          |
| RETOMAR.md UPDATED                 | ✅                                                  |
| DOCUMENTATION UPDATED              | ✅                                                  |

**La fase sigue sin estar terminada, pero ya no por lo mismo.** Por la mañana
faltaban un permiso, unas credenciales y una instalación. Eso está. Lo que falta
ahora es de otra clase y es más corto de decir:

> **Está todo montado y no se mueve.** Falta encender el reloj —y antes, saber
> sobre qué base se puede encender— y ver al sistema hacer una vuelta entera
> contra servicios de verdad.

Y una advertencia sobre cómo leer esta hoja a partir de mañana: **no vuelve a
actualizarse**. Es la foto del 14/09. Lo que se mantiene al día es
[RETOMAR.md](../RETOMAR.md).
