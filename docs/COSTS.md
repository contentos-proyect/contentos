# ContentOS — Costes

> ⚠️ Todos los precios son **estimaciones a partir de mi conocimiento hasta mayo de 2026** y deben verificarse. Sirven para dimensionar y comparar alternativas, **no para presupuestar**. Lo que sí es fiable es la _estructura_ del coste: qué partidas dominan y qué palancas las mueven.

---

## 1. Titular

**La infraestructura es barata. Los modelos son el coste.**

Con 3 proyectos activos y uso moderado, la infraestructura ronda los 20–45 $/mes y el gasto en IA puede ir de 30 $ a más de 300 $ según cómo esté configurado. Por eso el freno de presupuesto es una pieza de arquitectura y no una casilla de ajustes.

## 2. Infraestructura fija

| Partida       | Estimación       | Nota                                                                                           |
| ------------- | ---------------- | ---------------------------------------------------------------------------------------------- |
| Vercel        | 0–20 $/mes       | Si ya pagas Pro por DinerControl, ContentOS es **otro proyecto de la misma cuenta**: 0 $ extra |
| Supabase      | 0–25 $/mes       | Empezar en gratuito; subir a Pro cuando haga falta PITR o más conexiones                       |
| Cloudflare R2 | ~0,015 $/GB/mes  | **Sin coste de egreso** — es el motivo de elegirlo                                             |
| Sentry        | 0 $              | El plan gratuito sobra para un proyecto personal                                               |
| GitHub        | 0 $              | Repositorios privados incluidos                                                                |
| Dominio       | ya lo tienes     | Subdominio, sin coste añadido                                                                  |
| **Total**     | **~20–45 $/mes** | Con 100 GB de vídeo almacenado                                                                 |

## 3. Coste por proyecto de investigación

El escenario de tu §4: un proyecto tipo _VACAS_ con investigación autónoma continua.

**Supuestos** (cámbialos y cambia todo): 20 fuentes; planificador adaptativo activo; ~80 sondeos/día de los que ~24 traen contenido nuevo; extracción por lotes con Haiku; evaluación con Sonnet solo de lo que pasa el filtro; síntesis profunda con Opus una vez al día.

| Etapa                    | Modelo    | Volumen diario    | Coste/día aprox.           |
| ------------------------ | --------- | ----------------- | -------------------------- |
| Sondeo y filtros previos | _ninguno_ | 80 sondeos        | **0,00 $**                 |
| Extracción por lotes     | Haiku     | ~72k in / 12k out | ~0,13 $                    |
| Evaluación y tipado      | Sonnet    | ~40k in / 10k out | ~0,27 $                    |
| Síntesis diaria          | Opus      | ~30k in / 5k out  | ~0,80 $                    |
| Embeddings               | —         | ~24 docs          | ~0,01 $                    |
| **Total**                |           |                   | **~1,20 $/día ≈ 36 $/mes** |

**Lo importante de esta tabla es la primera fila.** El 70% de los sondeos termina en un `304 Not Modified` o en un hash ya visto, y cuesta exactamente cero. Sin el planificador adaptativo, esos 80 sondeos diarios pasarían por el LLM y esta tabla se multiplicaría por tres o cuatro.

**La segunda cosa importante: la síntesis con Opus es el 67% del total.** Bajarla a días alternos, o hacerla con Sonnet, deja el proyecto en ~15 $/mes con una pérdida de calidad pequeña. Es la primera palanca que tocaría.

## 4. Coste por vídeo procesado

Vídeo de 15 minutos, publicado en 3 formatos:

| Etapa                                   | Estimación            |
| --------------------------------------- | --------------------- |
| Transcripción (15 min de audio)         | ~0,08 $               |
| Análisis + FactCheck (Sonnet)           | ~0,20 $               |
| Planificación de edición → EDL (Sonnet) | ~0,15 $               |
| Render ×3 formatos (CPU en contenedor)  | ~0,05 $               |
| Textos sociales ×5 plataformas (Sonnet) | ~0,10 $               |
| Almacenamiento (original + renders)     | ~0,02 $/mes           |
| **Total**                               | **~0,60 $ por vídeo** |

Es sorprendentemente barato, y la explicación es el EDL: **los tres formatos no cuestan tres veces**, porque el pensamiento ocurre una sola vez y solo se recompila. Sin EDL, esa línea de 0,15 $ se triplicaría y además habría que revalidar tres salidas distintas.

## 5. Escenarios mensuales

| Escenario       | Proyectos                   | Vídeos/mes | IA     | Infra | **Total**  |
| --------------- | --------------------------- | ---------- | ------ | ----- | ---------- |
| **Conservador** | 2, síntesis días alternos   | 8          | ~25 $  | ~20 $ | **~45 $**  |
| **Típico**      | 4 activos                   | 30         | ~110 $ | ~35 $ | **~145 $** |
| **Intensivo**   | 8, síntesis diaria con Opus | 100        | ~350 $ | ~60 $ | **~410 $** |

## 6. Las palancas, por rentabilidad

1. **Filtros previos sin LLM** — ETag, hash, similitud vectorial. _Ya está en el diseño; es el ahorro grande._
2. **Nivel de modelo por tarea** — clasificar con Opus es tirar dinero por definición.
3. **Frecuencia de síntesis profunda** — la partida más cara y la más fácil de bajar.
4. **Caché de prompts** — el bloque de identidad del proyecto se repite en cada llamada; cachearlo recorta la entrada de forma notable.
5. **Lotes** — 40 clasificaciones en una llamada, no 40 llamadas.
6. **Backoff adaptativo** — las fuentes muertas dejan de costar solas, sin que nadie las revise.

## 7. El freno

`budgets.policy` por proyecto:

```jsonc
{
  "limit_cents": 5000, // 50 $/mes
  "thresholds": {
    "80": { "action": "notify" },
    "90": { "action": "pause_priority_gte", "value": 5 },
    "100": { "action": "pause_priority_gte", "value": 3 },
  },
}
```

Al 100% siguen vivas solo las prioridades 0 y menores: salud del sistema, renovación de credenciales y reconciliación de publicaciones. **Nunca se para lo que impide perder datos o dejar una publicación a medias.** Un proyecto sin presupuesto se queda quieto, no roto.

## 8. Lo que no está contado

Honestidad sobre los huecos:

- **Cuota de YouTube** — no es dinero, es un techo duro (§3 de [INTEGRATIONS.md](INTEGRATIONS.md)). Puede limitar más que el presupuesto.
- **API de X** — si se confirma su coste mensual, es una partida fija que duplicaría la infraestructura. Por eso propongo decidirla con datos. [ADR-0013](ADR/0013-publicacion-hitl.md)
- **Canva** — si el autorrelleno resulta ser de plan empresarial, no entra.
- **Tu tiempo** — el coste real de la fase 4 no es la factura de servidores.
