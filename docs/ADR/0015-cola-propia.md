# ADR-0015 · Cola propia con SKIP LOCKED en vez de pgmq

**Estado:** Aceptada · 2026-08-19 · Modifica [ADR-0004](0004-motor-propio-sobre-pgmq.md)

## Contexto

[ADR-0004](0004-motor-propio-sobre-pgmq.md) eligió `pgmq` como cola: extensión de Postgres con visibility timeout y cola de mensajes muertos ya resueltos.

Al implementar apareció un obstáculo que no había considerado: **`pgmq` no existe en PGlite**, y PGlite es la única forma de ejecutar pruebas de base de datos en esta máquina, donde no hay Docker ni Postgres instalado ([ADR-0016](0016-pglite.md)).

Sin pruebas de la cola no hay pruebas del motor. Y sin pruebas del motor no hay forma honesta de afirmar que el sistema sigue trabajando con el ordenador apagado.

## Decisión

**Cola propia: una tabla `jobs` con `FOR UPDATE SKIP LOCKED`.** Sin extensiones.

```sql
select j.id from jobs j
 where j.id in (select id from con_cupo)
 order by j.priority, j.run_after, j.id
 limit $batch
   for update skip locked
```

Son unas 150 líneas y cubren lo que hacía falta: reclamación concurrente sin bloqueos, leases con vencimiento, reintentos con backoff, prioridades, idempotencia y cola de muertos.

## Por qué resulta ser mejor decisión, no solo más práctica

Tres razones que no vi al escribir ADR-0004:

**1. Portabilidad total.** La misma tabla funciona en PGlite, en Postgres local, en Supabase y en Neon. Cero riesgo de que un proveedor no traiga la extensión, y cero fricción para migrar de nube.

**2. La equidad entre proyectos necesitaba lógica propia de todas formas.** `pgmq` reparte por orden de llegada. El requisito era que un proyecto que renderiza cinco vídeos no deje sin CPU a los demás — eso es un cupo por proyecto calculado con una función de ventana sobre la consulta de reclamación. Con `pgmq` habría habido que hacerlo _encima_ de la cola, con dos fuentes de verdad.

**3. Ya teníamos que observar la cola.** `run_steps`, `cost_ledger` y `events` necesitan cruzarse con el estado de los trabajos para responder _"¿por qué no se publicó este vídeo?"_. Con la cola en una tabla propia, eso es un JOIN.

Nótese que la prueba de equidad **falló la primera vez**: el cupo solo contaba lo que ya estaba en vuelo, así que una sola reclamación de diez se llevaba los cinco trabajos del proyecto más ruidoso. La equidad existía entre lotes, que es como no existir. Se arregló con una función de ventana. Ese bug habría estado igual de presente construyendo sobre `pgmq`, pero más escondido.

## Alternativas descartadas

**Cambiar de motor de pruebas** (Docker con Postgres real). Habría permitido conservar `pgmq`, pero exige instalar Docker, arrancar un contenedor en cada ejecución de CI y varios segundos por suite. Mucho coste para conservar una extensión que no aporta nada que no tengamos.

**Simular `pgmq` en las pruebas.** Probar contra una imitación de la cola es no probar la cola.

**Cola externa** (QStash, SQS). Vuelve a introducir el estado dividido que ADR-0004 quería evitar, y añade un servicio externo con nivel gratuito limitado.

## Consecuencias

**A favor**

- Cero extensiones: el esquema corre en cualquier Postgres.
- La cola se prueba de verdad, con las mismas semánticas que en producción.
- El cupo por proyecto vive dentro de la propia reclamación, no encima.

**En contra**

- ~150 líneas nuestras que mantener. Cubiertas por 15 pruebas.
- Sin las optimizaciones de particionado que `pgmq` trae para volúmenes muy altos. Irrelevante a nuestra escala; si algún día importa, migrar es cambiar `queue.ts`.
