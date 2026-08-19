# ADR-0007 · Planificador adaptativo por fuente

**Estado:** Aceptada · 2026-08-19

## Contexto

El requisito pide frecuencia configurable por proyecto (cada 5, 10, 15, 30 minutos, cada hora, diaria), y añade explícitamente: _"no ejecutar búsquedas innecesarias si no existe información nueva"_ y _"no asumir que cada 10 minutos significa ejecutar absolutamente todos los procesos cada 10 minutos"_.

La intuición es correcta. Falta el mecanismo que la haga medible.

## Decisión

Cada **fuente** —no cada proyecto— lleva su propia planificación, con backoff según rendimiento:

```
next_run_at = last_fetch_at + base_interval * 2^backoff_level  (con jitter)

si el sondeo no trajo nada nuevo:  backoff_level = min(backoff_level + 1, 6)
si trajo algo nuevo:               backoff_level = 0
```

Con `base_interval = 15 min` y techo en 6, una fuente muerta pasa de sondearse cada 15 minutos a cada 16 horas — **sin que nadie la revise ni la desactive**.

### La cascada de filtros baratos

El orden importa. Nada llega al LLM sin haber sobrevivido a tres filtros gratis:

| Orden | Filtro                                 | Coste | Descarta                             |
| ----- | -------------------------------------- | ----- | ------------------------------------ |
| 1     | `next_run_at`                          | 0     | La fuente ni se consulta             |
| 2     | `ETag` / `If-Modified-Since` → 304     | ~0    | Ni siquiera se descarga el cuerpo    |
| 3     | `content_hash` ya visto                | 0     | Contenido idéntico                   |
| 4     | Similitud vectorial sobre lo existente | ~0    | Duplicado semántico → sube evidencia |
| 5     | **Extracción con LLM**                 | €     | Solo lo que llega aquí cuesta        |

En una fuente estable, la mayoría de sondeos mueren en el filtro 2 y cuestan **cero**.

### Separación de carriles

El requisito pide no confundir adquisición con análisis. Cuatro cadencias distintas:

| Carril        | Cadencia típica  | Qué hace                                |
| ------------- | ---------------- | --------------------------------------- |
| Adquisición   | minutos          | Sondear fuentes, detectar novedad       |
| Procesado     | al llegar algo   | Extraer, deduplicar, evaluar            |
| Síntesis      | 1–2 veces al día | Tendencias, oportunidades, resúmenes    |
| Mantenimiento | diario           | Caducidad, reindexado, salud de fuentes |

La síntesis es la partida más cara ([COSTS.md](../COSTS.md) §3). Separarla de la adquisición es lo que permite sondear a menudo **sin** pensar a menudo.

## Alternativas descartadas

**Cron fijo por proyecto.** Simple y derrochador: sondea igual una fuente que publica cada hora que una que no se actualiza desde 2023.

**Solo webhooks.** Ideal donde existen (Drive), pero la mayoría de fuentes web no los ofrecen. Y confiar solo en push pierde eventos en silencio: hace falta el barrido de reconciliación.

**Que decida un LLM cuándo sondear.** Pagar por una decisión que una fórmula de tres líneas toma mejor y gratis.

## Consecuencias

**A favor**

- El coste se ajusta solo a la actividad real de cada fuente.
- `yield_rate` da una métrica objetiva para podar fuentes inútiles.
- El jitter evita que todas las fuentes se sondeen en el mismo segundo.

**En contra**

- Una fuente con mucho backoff puede tardar en detectar una noticia importante. _Mitigado_: `trust_tier` alto limita el backoff máximo; las fuentes marcadas como prioritarias no bajan de cadencia.
- `yield_rate` necesita historial para ser fiable. Los primeros días el planificador es tonto; a la semana ya afina.
