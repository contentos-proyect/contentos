# Informe de estabilización

> **Instantánea del 14 de septiembre de 2026.** Responde uno a uno a los
> dieciséis puntos que pide §39 del encargo. Es una foto con fecha, no un
> documento vivo: el estado que se mantiene al día está en
> [RETOMAR.md](../RETOMAR.md). Si los dos discrepan, manda RETOMAR.

---

## 1. Fallos de CI encontrados

**Siete ejecuciones rojas**, del 13 y el 14 de septiembre. Todas fallaron en el
**primer** paso del flujo y ninguna llegó a ejecutar los siguientes.

No los he leído desde GitHub, y eso está medido, no supuesto: el token contesta
`200` en `/repos/contentos-proyect/contentos` y `403` en `/actions/runs`,
`/actions/workflows` y `/commits/{sha}/check-runs` (B1). Así que la
investigación se hizo **reconstruyendo cada commit en una copia de trabajo y
pasándole prettier a mano**, hasta reproducir el fallo en local.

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
| GitHub Actions            | ⚠️ **SIN CONFIRMAR** — no puedo leerlo (B1)        |

**No doy esta fase por cerrada por esto.** §40 pide `GITHUB CI ✅` y lo que hay
es `LOCAL VERIFY ✅`. Se mira a mano en
https://github.com/contentos-proyect/contentos/actions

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

| #   | Qué                                             | Tipo            | Quién      |
| --- | ----------------------------------------------- | --------------- | ---------- |
| B1  | El token no lee `Actions`: no veo la CI         | credencial      | Alberto    |
| B2  | No existe `.env.local`: cero credenciales       | manual          | Alberto    |
| B3  | **Supabase: la cuota gratuita está agotada**    | infraestructura | Alberto    |
| B4  | No hay instalación en Vercel                    | infraestructura | Alberto    |
| B5  | El reloj (pg_cron) está escrito, no activado    | infraestructura | Alberto    |
| B6  | Meta exige revisión de app para publicar        | aprobación      | Meta       |
| B7  | TikTok publica en privado hasta pasar auditoría | aprobación      | TikTok     |
| B8  | La API de vídeo de OpenRouter, sin verificar    | disponibilidad  | yo, con B2 |

**B3 es el que manda.** No es «crear el proyecto de Supabase»: es que **no cabe
uno más** en el plan gratuito de su cuenta —los dos activos son de DinerControl—.
Sin base en la nube no hay Vercel, sin Vercel no hay reloj, y sin reloj no hay
operación autónoma. Las salidas son suyas y son cuatro; están en
[RETOMAR §6](../RETOMAR.md#6-bloqueadores). **No he tocado nada de DinerControl
para resolverlo, ni lo haré.**

## 8. Acciones manuales que hacen falta de Alberto

Por lo que desbloquea, no por dificultad:

1. **Permiso `Actions: Read` en el token** (2 minutos). Convierte investigar un
   fallo de CI de media hora en veinte segundos.
2. **`CONTENTOS_KEK`** (1 minuto). Sin ella no se puede conectar ninguna cuenta:
   es la llave con la que se cifra todo lo demás.
3. **Cloudflare y Google AI Studio** (15 minutos). Con eso el sistema genera
   imágenes y lee capturas de verdad, gratis.
4. **Decidir qué hacer con Supabase** (B3).
5. Después: OAuth de Google/YouTube, y el reloj.

## 9. Guías exactas creadas

**[docs/ACCIONES_DE_ALBERTO.md](ACCIONES_DE_ALBERTO.md)** — una entrada por
acción, y cada una lleva: URL oficial, la navegación del panel pantalla a
pantalla, **el nombre exacto de la variable**, dónde se pega, el fallo común, y
**la línea concreta que tiene que salir después** para saber que funcionó.

Está escrita para hacerse sin preguntarme nada y sin buscar nada por su cuenta.

## 10. Credenciales verificadas

**Ninguna. 0 verificadas · 0 configuradas · 0 rechazadas · 18 sin configurar.**
Medido con `npm run doctor` el 14/09/2026.

`npm run doctor` se escribió en esta fase precisamente para esto: distingue
«la variable tiene texto» de «el servicio contestó que la clave sirve». Antes
`isAvailable()` solo miraba si había texto dentro, que es como dar por buena una
llave por el peso del llavero (`ccc9a41`).

## 11. Estado del planificador

**Escrito, probado y NO activado.** El motor solo avanza cuando alguien abre la
web o corre `npm run worker`.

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

1. **La CI de GitHub sigue sin confirmar** (B1). Es el único punto del encargo
   que no puedo cerrar yo.
2. **Nada ha tocado un servicio real.** Los dobles están hechos desde la
   documentación, y la documentación miente: la cuota de YouTube que se daba por
   buena estaba mal **por dieciséis**. Por eso el registro de
   [INTEGRATIONS §9](INTEGRATIONS.md) se rellena **antes** de tocar cada
   integración.
3. **La cola no se ha probado contra Postgres de verdad con varias conexiones.**
   PGlite serializa, así que `SKIP LOCKED` se ejercita pero la carrera no se
   reproduce ([ADR-0016](ADR/0016-pglite.md)).
4. **El corredor pesado nunca ha corrido en GitHub Actions**, solo sus piezas por
   separado.
5. **La primera subida a YouTube es irreversible si se hace mal.** Va con
   `PUBLISH_LIVE` apagado primero, y el adaptador fuerza `private`.
6. **El almacén de funciones de Vercel se cobra en GB-mes**: es una integral.
   Borrar deja de sumar, pero no resta lo acumulado. Poner la Deployment
   Retention Policy en el plazo más corto **el día del despliegue**, no después.

## 16. Siguiente prioridad

**Por orden, y el primero no es mío:**

1. **Alberto: el permiso de `Actions` en el token.** Dos minutos, y cierra el
   único punto abierto de la investigación de CI.
2. **Alberto: `CONTENTOS_KEK` + Cloudflare + Google AI.** Quince minutos, y el
   sistema empieza a trabajar de verdad en local, gratis.
3. **Yo: verificar cada una con `npm run doctor`** según se ponga, y rellenar su
   fila en INTEGRATIONS §9.
4. **Alberto: decidir qué hacer con Supabase** (B3). Hasta entonces, Vercel, el
   reloj y la travesía contra servicios reales no se pueden hacer.
5. **Yo: repetir la travesía subiendo un peldaño cada vez** —ensayo, arenero,
   real sin destruir, real con aprobación— según vayan entrando credenciales.

---

## Criterio de terminación (§40)

**Esta fase NO está terminada.** Así queda, punto por punto:

| Criterio                           | Estado                                     |
| ---------------------------------- | ------------------------------------------ |
| LOCAL VERIFY                       | ✅                                         |
| GITHUB CI                          | ⚠️ sin confirmar (B1)                      |
| BUILD                              | ✅                                         |
| REPOSITORY STABLE                  | ✅                                         |
| EXTERNAL BLOCKERS IDENTIFIED       | ✅ ocho, clasificados por quién los cierra |
| MANUAL GUIDES CREATED              | ✅ `docs/ACCIONES_DE_ALBERTO.md`           |
| CONFIGURED PROVIDERS VERIFIED      | ❌ no hay ninguno configurado (B2)         |
| SCHEDULER VERIFIED                 | ✅ leído y probado · ⚠️ no activado (B5)   |
| TIMEZONE VERIFIED FOR AMERICA/LIMA | ✅ medido, con un error corregido (E5)     |
| PUBLICATION GUARDRAILS VERIFIED    | ✅                                         |
| REAL-WORLD E2E TESTS PERFORMED     | ⚠️ solo el peldaño DRY RUN                 |
| RETOMAR.md UPDATED                 | ✅                                         |
| DOCUMENTATION UPDATED              | ✅                                         |

Lo que falta para cerrarla **no es código**: son cuatro credenciales, una
decisión sobre Supabase y un permiso de token.
