# ADR-0014 · Prioridad de coste cero: gratis primero, de pago solo con permiso

**Estado:** Aceptada · 2026-08-19

## Contexto

Instrucción explícita del usuario: priorizar herramientas gratuitas, código abierto, niveles gratuitos y procesamiento local siempre que sea técnicamente viable. **No contratar, activar ni consumir servicios de pago sin autorización explícita.** Si algo exige pago obligatoriamente: dejar el adapter preparado, indicar la alternativa gratuita y seguir usando la gratuita.

Un sistema de agentes autónomos es justo el peor escenario para esto: gasta solo, de madrugada, sin que nadie mire.

## Decisión

**Ningún proveedor de pago se usa jamás salvo que `ALLOW_PAID_MODELS=true` esté puesto explícitamente.** Tener una clave configurada NO basta: el pestillo es una variable aparte, para que gastar dinero sea siempre un acto deliberado y no un descuido de configuración.

### Cadena de proveedores, gratis primero

| Orden | Proveedor                         | Coste              | Requiere tarjeta           |
| ----- | --------------------------------- | ------------------ | -------------------------- |
| 1     | Ollama local                      | 0 € siempre        | No                         |
| 2     | Google AI Studio (nivel gratuito) | 0 € hasta la cuota | No                         |
| 3     | Groq (nivel gratuito)             | 0 € hasta la cuota | No                         |
| 4     | OpenRouter (modelos `:free`)      | 0 €                | No                         |
| 5     | Anthropic / OpenAI                | de pago            | **Bloqueados por defecto** |

El router prueba en orden, salta los que no tienen credenciales, salta los que ya agotaron su cuota diaria y cae al siguiente ante un 429. **Con cero claves configuradas el sistema arranca igual**: simplemente no puede pensar todavía, y lo dice claramente en vez de fallar de forma rara.

### Infraestructura

| Pieza                 | Elección gratuita                                          | Cuándo dejaría de serlo |
| --------------------- | ---------------------------------------------------------- | ----------------------- |
| Base de datos (local) | **PGlite** — cero infraestructura                          | Nunca                   |
| Base de datos (nube)  | Supabase nivel gratuito                                    | Al superar 500 MB       |
| Cola                  | Tabla propia en Postgres ([ADR-0015](0015-cola-propia.md)) | Nunca                   |
| Reloj                 | `pg_cron` (incluido) o cron externo gratuito               | Nunca                   |
| Alojamiento           | Vercel Hobby                                               | Uso comercial           |
| Objetos               | Supabase Storage → R2 (10 GB gratis)                       | Al superar 10 GB        |
| Errores               | Sentry nivel gratuito                                      | Alto volumen            |
| CI                    | GitHub Actions en repo privado                             | 2.000 min/mes           |
| Transcripción         | **Whisper local**                                          | Nunca                   |
| Vídeo/imagen          | **FFmpeg + sharp**                                         | Nunca                   |

### Consecuencia de diseño más importante

El **procesamiento local** deja de ser una opción de la fase 4 y pasa a ser **el camino por defecto** para todo lo pesado: transcripción, render, imagen. Whisper y FFmpeg en el PC son gratis y sin cuota; la nube es el respaldo, no el plan.

Eso reordena la arquitectura: el carril `local` sube de prioridad, y el sistema debe funcionar razonablemente cuando ese carril está dormido (encolando el trabajo hasta que el PC vuelva) en vez de tratarlo como una excepción.

## Alternativas descartadas

**Vercel AI Gateway como única puerta** (lo que decía [ADR-0010](0010-router-de-modelos.md)). El Gateway es excelente — fallback, contabilidad unificada, una sola clave — pero enruta hacia modelos de pago. **Se conserva como una implementación más del puerto `ModelProvider`, detrás del pestillo.** El router propio hace lo mismo entre niveles gratuitos, que es lo que hace falta ahora.

**Un único proveedor gratuito.** Frágil: las cuotas gratuitas se agotan y las condiciones cambian sin aviso. Encadenar varios es lo que da continuidad real.

**Depender solo de modelos locales.** Contradice "funciona con el ordenador apagado". Ollama es el primero de la cadena, no el único.

## Consecuencias

**A favor**

- El coste de partida es literalmente 0 €/mes, infraestructura incluida.
- Gastar dinero exige un gesto explícito; ningún agente puede provocarlo solo.
- Encadenar proveedores da además tolerancia a fallos gratis.

**En contra**

- Los modelos de nivel gratuito son menos capaces que Opus o Sonnet. Las tareas de "estrategia" y "aprendizaje" saldrán peor hasta que se autorice pagar. _Aceptado_: la comparación se podrá hacer con resultados reales delante.
- Hay que mantener varios adapters en vez de uno.
- Las cuotas gratuitas obligan a llevar contabilidad de peticiones por día y proveedor. Ya existe `cost_ledger`, así que el coste añadido es pequeño.
