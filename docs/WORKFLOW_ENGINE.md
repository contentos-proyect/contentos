# ContentOS — Motor de workflows

El componente que hace que el sistema siga trabajando con el ordenador apagado.

---

## 1. Principio

> **El estado vive en Postgres. El proceso es desechable.**

Cualquier worker puede morir en cualquier momento — despliegue, timeout, corte de red, error — y el trabajo continúa donde estaba. Ningún dato importante vive en memoria de proceso.

## 2. Los workflows son datos, no código

Un workflow es una fila con un DAG en JSON. Añadir uno nuevo, o cambiar el de un proyecto, **no requiere desplegar**.

```jsonc
{
  "key": "ingest_video",
  "version": 3,
  "concurrency": { "key": "project", "limit": 2 },
  "steps": [
    { "key": "import", "uses": "asset.import", "lane": "inline", "timeout_s": 300, "retries": 3 },
    {
      "key": "transcribe",
      "uses": "media.transcribe",
      "lane": "container",
      "timeout_s": 1800,
      "retries": 2,
      "needs": ["import"],
      "cost_estimate_cents": 30,
    },
    {
      "key": "analyze",
      "uses": "agent.content_analyst",
      "lane": "inline",
      "needs": ["transcribe"],
    },
    { "key": "research", "uses": "agent.research", "lane": "inline", "needs": ["analyze"] },
    {
      "key": "factcheck",
      "uses": "agent.factcheck",
      "lane": "inline",
      "needs": ["analyze", "research"],
    },
    {
      "key": "plan_edit",
      "uses": "agent.video_planner",
      "lane": "inline",
      "needs": ["analyze", "factcheck"],
    },
    {
      "key": "render_9x16",
      "uses": "media.render",
      "lane": "container",
      "needs": ["plan_edit"],
      "with": { "aspect": "9:16" },
      "cost_estimate_cents": 120,
    },
    {
      "key": "render_16x9",
      "uses": "media.render",
      "lane": "container",
      "needs": ["plan_edit"],
      "with": { "aspect": "16:9" },
      "cost_estimate_cents": 120,
    },
    { "key": "copy", "uses": "agent.social_copy", "lane": "inline", "needs": ["analyze"] },
    {
      "key": "review",
      "uses": "human.approval",
      "capability": "PUBLISH",
      "needs": ["render_9x16", "render_16x9", "copy"],
    },
    {
      "key": "publish",
      "uses": "social.publish",
      "needs": ["review"],
      "retries": 5,
      "capability": "PUBLISH",
    },
  ],
}
```

Nótese que `render_9x16` y `render_16x9` **no dependen entre sí**: el motor los ejecuta en paralelo automáticamente. El paralelismo se deduce del grafo; no se programa.

## 3. Máquina de estados de un paso

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> ready: dependencias cumplidas
  ready --> running: worker toma el job
  running --> succeeded: ok
  running --> failed: error terminal
  running --> retrying: error reintentable
  retrying --> ready: backoff cumplido
  running --> awaiting_approval: requiere capacidad gobernada
  awaiting_approval --> ready: aprobado
  awaiting_approval --> cancelled: rechazado o caducado
  running --> ready: lease vencido (reaper)
  failed --> [*]
  succeeded --> [*]
  cancelled --> [*]
```

**Clasificación de errores** — el motor decide solo, según el tipo:

| Clase            | Ejemplos                                  | Acción                                        |
| ---------------- | ----------------------------------------- | --------------------------------------------- |
| `retryable`      | 5xx, timeout de red, 429                  | Backoff exponencial + jitter                  |
| `rate_limited`   | 429 con `Retry-After`                     | Espera lo que diga la cabecera, no adivina    |
| `terminal`       | 400, validación fallida, archivo corrupto | Falla el paso, marca el run, emite evento     |
| `needs_auth`     | 401, token caducado                       | Pausa, marca la integración, avisa al usuario |
| `needs_approval` | La política exige autorización            | `awaiting_approval`                           |

Distinguir `rate_limited` de `retryable` importa de verdad: con la cuota de YouTube (§7 de [INTEGRATIONS.md](INTEGRATIONS.md)) un reintento ciego quema el presupuesto diario en minutos.

## 4. Reanudación: por qué sale gratis

Cada paso persiste su `output` en `run_steps`. Relanzar un run es:

```
para cada paso en orden topológico:
    si estado == 'succeeded' → saltar, usar output guardado
    si no → ejecutar
```

Eso es memoización, y es exactamente lo que hacen los motores de ejecución durable comerciales. Como ya necesitábamos guardar cada salida **para observabilidad**, la reanudación no cuesta nada extra. Es el motivo de no alquilar un motor externo en fase 1. Ver [ADR-0004](ADR/0004-motor-propio-sobre-pgmq.md).

**Condición para que esto sea correcto:** los handlers deben ser idempotentes. Cada uno recibe `idempotency_key = {run_id}:{step_key}` y debe usarla contra el servicio externo cuando este lo soporte.

Para efectos externos sin idempotencia nativa (publicar), patrón de dos fases:

```
1. INSERT publication (status='publishing', idempotency_key)   ← commit
2. llamar a la plataforma
3. UPDATE publication SET external_id, status='published'      ← commit
```

Si el proceso muere entre 2 y 3, al reanudar encuentra una fila en `publishing` y **reconcilia** consultando la plataforma por `idempotency_key` en vez de volver a publicar a ciegas.

## 5. Concurrencia y equidad

`concurrency: { key: "project", limit: 2 }` significa: como mucho 2 pasos de este workflow por proyecto a la vez. Se implementa con un contador en `SELECT ... FOR UPDATE` al tomar el lease.

Un proyecto que renderiza cinco vídeos **no puede** dejar sin CPU a los demás. El worker recorre las colas en _round-robin ponderado por proyecto_, no por orden de llegada. Sin esto, el proyecto más activo monopoliza el sistema — y es justo el requisito §16 de tu documento.

**Prioridades** (cola separada por nivel):

| Prioridad | Qué va aquí                                                                    |
| --------- | ------------------------------------------------------------------------------ |
| 0 crítica | Salud del sistema, renovación de credenciales, reconciliación de publicaciones |
| 3 alta    | Peticiones interactivas del usuario, publicaciones programadas                 |
| 5 normal  | Investigación, análisis, generación                                            |
| 8 baja    | Reprocesado, backfill, mantenimiento, limpieza                                 |

Con el presupuesto al 90%, las colas 5 y 8 se pausan; 0 y 3 siguen.

## 6. El tick

Cada minuto, `pg_cron` dispara `/api/worker/tick`. El tick es **corto y acotado** — nunca hace el trabajo, solo lo reparte:

```
1. schedules vencidos        → crear runs
2. sources con next_run_at   → encolar fetch  (planificador adaptativo)
3. steps 'ready'             → encolar en pgmq según carril y prioridad
4. leases vencidos           → devolver a 'ready' (reaper)
5. aprobaciones caducadas    → cancelar
6. drenar un lote de la cola inline
7. presupuestos              → aplicar umbrales
```

Idempotente y con `pg_try_advisory_lock`: si dos ticks se solapan, el segundo sale sin hacer nada. Los ticks solapados son la causa habitual de trabajo duplicado en este tipo de sistemas.

## 7. Leases y heartbeat

Un worker que toma un paso pone `lease_until = now() + timeout`. Mientras trabaja, lo renueva. Si el proceso muere, el lease vence y el _reaper_ devuelve el paso a `ready` con `attempt + 1`.

Esto es lo que hace que un despliegue a mitad de trabajo no pierda nada. Con Fluid Compute, un apagado ordenado además permite liberar el lease de inmediato en vez de esperar el vencimiento.

## 8. Cancelación

`runs.cancel_requested = true`. Se comprueba en cada frontera de paso. **No se mata un paso a media ejecución**: se le deja terminar y no se lanza el siguiente. Matar un render a la mitad deja archivos huérfanos en el almacenamiento y ficheros temporales sin limpiar.

## 9. Cola de mensajes muertos

Tras agotar reintentos: el mensaje va a la DLQ de `pgmq`, el paso queda `failed`, el run queda `failed`, y se emite un evento `severity='error'` que aparece en el panel y en el resumen. El Maintenance Agent revisa la DLQ periódicamente y agrupa fallos por causa raíz — diez fallos del mismo token caducado son **una** alerta, no diez.

## 10. Coste por paso

Cada paso escribe en `cost_ledger`. Antes de encolar un paso con `cost_estimate_cents`, el `BudgetGuard` comprueba el margen restante. Si no cabe, el paso queda `awaiting_approval` con motivo `budget` en lugar de fallar. Así un proyecto que se queda sin presupuesto **se pausa de forma recuperable** — pulsas aprobar o subes el límite y sigue.

## 11. Observabilidad: responder a las preguntas de tu §23

| Pregunta                             | Consulta                                                      |
| ------------------------------------ | ------------------------------------------------------------- |
| _¿Por qué no se publicó este vídeo?_ | `run_steps` del run → primer paso no `succeeded` + su `error` |
| _¿Qué agente falló?_                 | `run_steps.step_key` → `workflow.steps[].uses`                |
| _¿Qué API devolvió error?_           | `run_steps.error.provider` y `.status`                        |
| _¿Cuánto costó?_                     | `SELECT sum(cost_cents) FROM cost_ledger WHERE run_id = ...`  |

Las cuatro se responden con SQL sobre tablas que ya existen. Sin instrumentación adicional, sin depender de un dashboard de terceros — que además es el modo de que el propio sistema pueda contestártelas en lenguaje natural.

## 12. Puerto `Executor`

```ts
interface Executor {
  enqueue(job: Job, opts: { lane: Lane; priority: number; delayMs?: number }): Promise<JobId>
  poll(lane: Lane, batch: number): Promise<LeasedJob[]>
  ack(id: JobId): Promise<void>
  fail(id: JobId, err: StepError): Promise<void>
  extendLease(id: JobId, ms: number): Promise<void>
}
```

Fase 1 implementa `PgmqExecutor`. Si algún día el volumen justifica un motor externo (Trigger.dev, Temporal, Vercel Workflow), se añade otra implementación **sin tocar agentes ni workflows**: el dominio ya es nuestro y no se negocia.
