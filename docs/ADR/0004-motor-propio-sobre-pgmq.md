# ADR-0004 · Motor de workflows propio sobre pgmq

**Estado:** Aceptada · 2026-08-19

## Contexto

Hace falta ejecución durable: pasos con estado, reintentos, timeouts, reanudación, programación y prioridades — funcionando con el ordenador del usuario apagado.

La recomendación habitual es no construir un motor de ejecución durable, sino alquilarlo (Temporal, Trigger.dev, Inngest, Vercel Workflow). Es un consejo sensato en general.

## Decisión

**Motor propio, mínimo, sobre `pgmq` en la misma base de datos**, con un puerto `Executor` que permita sustituirlo más adelante sin tocar agentes ni workflows.

## Por qué construirlo, esta vez

Tres razones concretas:

**1. La reanudación sale gratis.** Ya necesitamos persistir la salida de cada paso — para observabilidad, para contabilizar coste y para responder _"¿por qué no se publicó este vídeo?"_. Con las salidas guardadas, reanudar es _"saltar los pasos ya completados"_. Eso es exactamente la memoización que hacen los motores comerciales. **La funcionalidad más difícil ya estaba pagada.**

**2. Encolado transaccional.** Con `pgmq`, encolar el job y escribir el estado del paso ocurren **en el mismo commit**. Con una cola externa hay dos sistemas que pueden desincronizarse: el job encolado pero la fila sin escribir, o al revés. Ese desajuste es el origen de la mayoría de bugs fantasma en sistemas así, y son bugs muy caros de diagnosticar.

**3. El dominio es nuestro de todas formas.** `runs`, `run_steps` y `cost_ledger` tienen que existir aunque alquilemos el motor, porque la atribución de coste por proyecto y las preguntas de auditoría son requisitos del producto, no del motor. Alquilar añadiría un segundo sistema de verdad que hay que **reconciliar** con el nuestro.

## Alternativas descartadas (por ahora)

**Temporal** — el más potente. Descartado: operarlo es un proyecto en sí, y su modelo de workers no encaja con funciones serverless.

**Trigger.dev** — muy buen encaje, y ejecuta tareas largas en su propia infraestructura, lo que resolvería también el carril `container`. **Es el primer candidato si el motor propio se queda corto.**

**Inngest** — excelentes step functions, pero los pasos corren en nuestra infraestructura, así que el límite de duración de la función sigue aplicando. No resuelve los renders.

**Vercel Workflow** — nativo y atractivo; mismo límite de duración por paso.

## Alcance del motor propio

Deliberadamente pequeño. **Sí:** DAG, dependencias, reintentos con backoff, leases y heartbeat, reaper, prioridades, concurrencia por proyecto, reanudación, cancelación, DLQ. **No:** versionado de workflows en vuelo, señales, timers de días, sagas complejas, ejecución distribuida entre regiones.

Si alguna vez hace falta algo de la segunda lista, es la señal para implementar `TriggerExecutor` y migrar.

## Consecuencias

**A favor**

- Cero dependencias nuevas y cero coste adicional.
- Sin estado dividido entre dos sistemas.
- Control total sobre prioridades y equidad entre proyectos.

**En contra**

- Es código nuestro que hay que probar bien: leases, reaper e idempotencia tienen aristas.
- Los casos límite de un motor comercial llevan años de pulido que nosotros no tenemos. _Mitigado_ manteniendo el alcance pequeño y el puerto abierto.
