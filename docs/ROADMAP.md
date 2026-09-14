# ContentOS — Hoja de ruta

Nueve fases. Cada una **termina en algo que funciona de verdad**, no en un trozo de andamiaje. Cada una tiene criterios de aceptación comprobables: si no se pueden marcar, la fase no está hecha.

> Las estimaciones de esfuerzo son relativas (S/M/L/XL), no fechas. No sé cuántas horas le vas a dedicar, y una fecha inventada solo sirve para incumplirla.

---

## Estado a 13 de septiembre de 2026

| Fase                     | Estado             | Verificación                                             |
| ------------------------ | ------------------ | -------------------------------------------------------- |
| 0 · Cimientos            | **completa**       | canarios de aislamiento en CI                            |
| 1 · Fundación            | **completa**       | panel y latido verificados en navegador                  |
| 2 · Drive + Research     | **completa**       | 60 hallazgos reales · contradicciones · barrido de Drive |
| 4 · Edición (adelantada) | **motor completo** | MP4 reales con Remotion y FFmpeg                         |
| 3, 5–8                   | pendientes         |                                                          |

**1015 pruebas en verde, en 52 ficheros.** Lo verificado de punta a punta:

- Crear un proyecto desde la interfaz sin tocar código.
- El latido ejecuta workflows programados; otro proceso termina lo que este empezó.
- Investigación real contra un RSS público, con fuente y fecha.
- Cifras incompatibles entre fuentes: se avisa y **no se sobrescribe** ninguna.
- Los hallazgos se convierten en vídeo 9:16 y 1:1 desde un solo timeline.
- Un guion escrito se monta solo en vídeo, y el envío que se planifica apunta a
  ese archivo, en el formato que pide cada plataforma.
- Y con el Estratega encendido nadie tiene que lanzar nada: el ciclo del plan
  adelanta el hueco del día, lo escribe, lo monta y **deja la pieza en la bandeja
  esperando el visto bueno**. Publicar sigue pidiéndolo.
- Y decir que **no** cancela de verdad: cierra la ejecución, descarta los envíos
  que se habían dejado escritos y el calendario lo dice. Lo rechazado no puede
  salir con la siguiente aprobación.
- Un archivo que aparece en una carpeta de Drive se registra solo, con el hash de
  sus bytes, y arranca su comprensión sin que nadie toque nada.
- Aislamiento entre proyectos en datos, investigación y vídeo.
- Todo **sin gastar un céntimo y sin Docker**.

El motor de vídeo (fase 4) se adelantó a petición. El barrido de Drive cerró la
fase 2 el 13/09/2026: el código está entero y probado contra un doble de la API,
y lo único que falta para verlo con archivos de verdad es que Alberto conecte su
cuenta de Google en «Conexiones».

---

## Fase 0 — Cimientos y contratos · S

Sin código de producto. Solo el esqueleto sobre el que todo lo demás se apoya.

- Monorepo, TypeScript estricto, lint, formato, CI
- Regla de dependencias entre capas (falla el build si `core` importa un adapter)
- Proyecto Supabase + Vercel + Sentry enlazados
- Migración inicial: `projects`, `project_config_revisions`, RLS, extensiones
- **Canarios de aislamiento en CI, funcionando desde el primer día**
- `ProjectScope`, `PolicyEngine`, `BudgetGuard` como interfaces con implementación mínima

**Aceptación**

- [ ] `npm run verify` pasa en CI
- [ ] Existen dos proyectos de prueba; el canario cruzado **falla el build** si se rompe RLS a propósito
- [ ] Un `SELECT` sin `app.project_id` devuelve cero filas

> Los canarios van en la fase 0 y no en la 7 a propósito. Una suite de aislamiento escrita al final documenta el comportamiento que haya quedado; escrita al principio, lo impone.

---

## Fase 1 — Fundación · M

El sistema respira: hay proyectos, hay trabajos, y algo se mueve solo.

- Autenticación (Supabase Auth, un usuario)
- CRUD de proyectos + editor de configuración validado con Zod
- Motor de workflows: `runs`, `run_steps`, DAG, reintentos, leases, reaper
- `pgmq` + tick de `pg_cron` + drenaje inline
- Dashboard: lista de proyectos, actividad, trabajos, errores
- `events` + timeline
- `cost_ledger` + `BudgetGuard` operativos

**Aceptación**

- [ ] Creo un proyecto por la interfaz; **no toco código**
- [ ] Lanzo un workflow de prueba de 3 pasos; uno falla y reintenta solo
- [ ] **Cierro el navegador y el workflow termina igual**
- [ ] Mato el proceso a mitad de un paso; el reaper lo recupera
- [ ] Cada paso tiene coste registrado

> El tercer punto es _la_ prueba de la fase. Si no se cumple, no hay ContentOS.

---

## Fase 2 — Google Drive + Research Agent · L

Aquí aparece por primera vez el comportamiento que describías: creas _VACAS_, te vas, y a la vuelta hay trabajo hecho.

- ~~Adapter de Drive: OAuth, `changes.list` incremental, watches + renovación + barrido de reconciliación~~ → **hecho, y más simple: solo barrido.** Sin watches (un canal caducado deja de notificar sin dar error) y sin `changes.list` (su testigo es de la cuenta, no de la carpeta). [ADR-0025](ADR/0025-material-donde-esta.md)
- Fuentes por proyecto, planificador adaptativo, ETag/fingerprint
- Research Agent: fetch → extraer → deduplicar → evaluar → `knowledge_items`
- `claims` + detección de contradicciones
- Búsqueda híbrida (vectorial + léxica)
- **"Durante tu ausencia"**: resumen desde `events`
- **Consulta en lenguaje natural** sobre lo investigado, con citas

**Aceptación**

- [ ] Creo _VACAS_, activo investigación autónoma, **cierro todo 10 h**; a la vuelta hay hallazgos con fuente y fecha
- [ ] Pregunto _"¿qué encontraste sobre vacas en las últimas 10 horas?"_ y responde **con citas reales**
- [ ] Una fuente que no cambia deja de sondearse con frecuencia (backoff medible)
- [ ] Dos noticias del mismo hecho **no** crean dos entradas
- [ ] Dejo un archivo en Drive y aparece como activo sin tocar nada
- [ ] Una información contradictoria genera registro, **no** sobrescritura
- [ ] Coste diario del proyecto medido y por debajo del límite

> **Al final de esta fase el sistema ya es útil de verdad**, aunque no toque un solo vídeo. Es el punto donde recomiendo parar, usarlo unas semanas con dos o tres proyectos, y ajustar antes de seguir. Lo que aprendas ahí cambiará las fases siguientes.

---

## Fase 3 — Ingesta multimedia · L

- Subida + importación desde Drive, deduplicación por checksum
- Carril `heavy` drenado por GitHub Actions bajo demanda ([ADR-0020](ADR/0020-carriles-de-computo.md))
- Transcripción con marcas de tiempo por palabra
- Análisis: idioma, entidades, temas, afirmaciones, silencios, momentos destacados
- FactCheck contra la base de conocimiento
- Almacenamiento migrado a R2 si el egreso lo justifica

**Aceptación**

- [ ] Subo un vídeo de 20 min y obtengo transcripción, temas y momentos
- [ ] Detecta una afirmación falsa que meto a propósito
- [ ] Subir el mismo vídeo dos veces **no** lo procesa dos veces
- [ ] Un fallo a mitad de transcripción reanuda sin volver a pagar lo ya hecho

---

## Fase 4 — Edición automática · XL

La fase más grande y la más arriesgada.

- **Esquema EDL** + validación
- VideoPlanner: transcripción + análisis → EDL
- Compilador EDL → ffmpeg, con renderizado por segmentos y checkpoints
- Audio: limpieza, normalización a −14 LUFS (sin LLM)
- Subtítulos quemados con estilo por proyecto
- B-roll e imágenes con procedencia y licencia registradas
- Multiformato: 9:16 · 1:1 · 16:9 desde **un** EDL
- Miniaturas (`sharp`, Canva si resulta viable)
- Carril `local` para GPU

**Aceptación**

- [ ] Un vídeo hablado → versión editada con cortes, subtítulos y B-roll
- [ ] El mismo EDL produce los tres formatos **sin volver a llamar al LLM**
- [ ] Edito el EDL a mano y recompila; el resultado refleja el cambio
- [ ] Un render que falla al 80% reanuda desde el checkpoint

> Aquí es donde este proyecto se parecerá menos a lo esperado. La calidad de un montaje automático es un problema de criterio, no de ingeniería. El EDL existe para que puedas **intervenir** sin rehacer: revisas el timeline, cambias lo que no te gusta, recompilas. La ambición realista es _"me ahorra el 80% del trabajo"_, no _"no lo toco nunca"_.

---

## Fase 5 — Contenido y estrategia · M

> **Estado:** completa salvo el Trend Agent. Cada afirmación con cifra de un
> guion apunta a un `knowledge_item` del proyecto o el guion se rechaza.

- Trend Agent con momentum y caducidad
- Strategy Agent: ideas, calendario, formatos
- Script Agent: hooks, estructura, CTA
- Social Agent: títulos, descripciones, hashtags por plataforma
- Guardarraíles de marca y de citación

**Aceptación**

- [ ] El sistema propone ideas fundamentadas en investigación **de ese proyecto**
- [ ] Una idea con datos de otro proyecto **se bloquea y alerta**
- [ ] Los guiones respetan el tono de la memoria del proyecto
- [ ] Toda afirmación factual del guion apunta a un `knowledge_item`
- [x] El plan reparte el mes entre las cuentas **conectadas** —no entre una lista
      fija— y cada pieza se ofrece a la red que su hueco eligió, que es para la
      que se escribió el texto
- [x] El hueco cuenta en qué punto está hasta el final: «en cola para salir»
      cuando el envío existe y «publicado» cuando salió. Lo mueve quien mueve la
      publicación, porque cuando `plan.bind` corre todavía no hay ninguna

---

## Fase 6 — Publicación · L

> **Estado:** el motor está completo y probado sin credenciales
> ([ADR-0021](ADR/0021-publicar-sin-duplicar.md)): aprobación, verificación de
> cuenta en cada envío, idempotencia y reconciliación en dos fases. **YouTube ya
> tiene adaptador real** ([ADR-0027](ADR/0027-youtube-sesion-como-prueba.md)),
> probado contra dobles construidos desde la documentación oficial y detrás del
> pestillo `PUBLISH_LIVE`. Y **ya tiene qué subir**: el timeline recuerda de qué
> guion salió, y el planificador elige el formato que cada plataforma prefiere
> ([ADR-0028](ADR/0028-de-que-guion-salio-este-video.md)). Del resto de
> plataformas falta su OAuth y su auditoría, no código de motor.

Orden deliberado: de menos a más fricción.

1. YouTube — **adaptador escrito y con vídeo enlazado**; falta la subida real
2. Facebook + Instagram (misma familia OAuth)
3. TikTok (borrador/privado hasta pasar auditoría)
4. X — **solo si el análisis coste/beneficio sale a favor**

- Verificación de cuenta antes de publicar
- Programación, reintentos, reconciliación en dos fases
- Cola de aprobaciones en la interfaz, que **dice qué envíos va a soltar cada
  aprobación** y marca los que no tienen vídeo (`publications.run_id`)

**Aceptación**

- [ ] Publico en YouTube desde el sistema, con aprobación
- [x] Un intento de publicar con la cuenta de otro proyecto **se aborta**
- [x] Un reintento tras timeout **no** duplica la publicación
- [x] ~~La cuota de YouTube se reserva y se reparte entre proyectos~~ —
      innecesario: son 100 subidas diarias en bolsa propia, no 6
      ([INTEGRATIONS §3](INTEGRATIONS.md#3-plataformas-sociales))
- [x] `publications.media_path` lo rellena el planificador, desde el render del
      **mismo** guion (`video_edls.script_id`, migración `0020`) y en el formato
      que la plataforma prefiere. Sin render, el envío se planifica igual y se
      emite `publish.sin_video`, que avisa mientras todavía se puede renderizar
- [x] La bandeja de aprobaciones enseña **qué se va a publicar** —plataforma,
      cuenta, título— antes de que nadie dé el visto bueno, y señala en rojo el
      envío que no tiene archivo que subir
- [x] Con la cuenta conectada y el pestillo apagado, el sistema dice que **falta
      el pestillo**, no que falte la cuenta —y lo dice en Conexiones antes de
      intentarlo, no solo cuando el envío ya ha fallado
- [x] La pieza del día llega **sola** a la bandeja: el ciclo del plan termina
      arrancando un `publish.cycle` aparte (`plan.propose`, `plan.cycle` v3) y
      solo cuando hay a dónde y hay qué —canal conectado, vídeo montado, guion
      que pasó los guardarraíles—, una propuesta por guion. No se le pone horario
      al publicador a propósito: la puerta de aprobación se abre **antes** de que
      corra el paso, así que un reloj crearía una aprobación vacía cada vuelta
- [x] **Rechazar cancela.** El no cierra el paso y la ejecución
      (`cancelRejectedStep`, con barrido en el latido), deja los envíos en
      `cancelled` diciendo por qué y el hueco del calendario en «descartado». Y
      `publish.send` no mira los envíos de una ejecución cancelada: sin eso, como
      drena lo pendiente del proyecto y no lo de su run, lo rechazado salía con
      la siguiente aprobación por ser lo más antiguo de la cola

---

## Fase 7 — Aprendizaje · M

- Recogida de métricas programada
- Analytics Agent: comparación, retención, CTR
- Learning Agent: resultados → hipótesis → cambios de memoria, **siempre registrados**
- Panel de aprendizajes con evidencia

**Aceptación**

- [ ] Métricas recogidas automáticamente tras publicar
- [ ] El sistema propone un cambio de estrategia **con la evidencia que lo respalda**
- [ ] Todo cambio de memoria queda con motivo, evidencia y `run_id`
- [ ] Las reglas `locked` siguen intactas

---

## Fase 8 — Autonomía avanzada · M

- Rampa de confianza operativa por acción
- Maintenance Agent con acciones seguras automáticas
- Detección de anomalías de coste y de comportamiento
- Recuperación automática de integraciones caídas
- Informes periódicos

**Aceptación**

- [ ] Una acción sube de nivel tras K aprobaciones sin corrección
- [ ] Un rechazo la baja **de golpe**
- [ ] Un token caducado se renueva solo; si no puede, avisa
- [ ] `DELETE`, `FINANCIAL` y `ADMIN` **siguen pidiendo aprobación en el nivel máximo**

---

## Orden y dependencias

```mermaid
flowchart LR
  F0[0 Cimientos] --> F1[1 Fundación]
  F1 --> F2[2 Drive + Research]
  F1 --> F3[3 Multimedia]
  F2 --> F5[5 Estrategia]
  F3 --> F4[4 Edición]
  F4 --> F6[6 Publicación]
  F5 --> F6
  F6 --> F7[7 Aprendizaje]
  F7 --> F8[8 Autonomía]
  style F2 fill:#1e3a5f,color:#fff
  style F4 fill:#5f1e1e,color:#fff
```

Las fases 2 y 3 **pueden ir en paralelo** si te apetece cambiar de aire. La 4 es la de mayor riesgo (en rojo). La 2 es la de mayor valor por esfuerzo (en azul) — y por eso va primera.

## Cómo trabajaremos

- Cada fase, su rama; nada se mezcla a medias.
- Cada módulo con sus pruebas **antes** de pasar al siguiente, como pedías en tu §33.
- Al final de cada fase: recorrido de los criterios de aceptación, uno por uno, contigo delante.
- Los canarios de aislamiento corren en **cada** PR, de la fase 0 a la 8.
