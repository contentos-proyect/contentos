# ADR-0010 · Router de modelos vía AI Gateway

**Estado:** Aceptada · 2026-08-19

## Contexto

El sistema hace muchas llamadas a modelos y de naturalezas muy distintas: desde "¿este documento habla de vacas, sí o no?" hasta "diseña la estrategia de contenido del trimestre".

Usar el mismo modelo para todo es la forma más rápida de arruinar el presupuesto (si se elige el bueno) o de obtener basura (si se elige el barato).

Además, hay que atribuir el gasto **por proyecto, agente, workflow, modelo y tarea**.

## Decisión

**Vercel AI Gateway** como punto único de entrada, con un router por tipo de tarea:

| Tarea                                                | Nivel      | Modelo |
| ---------------------------------------------------- | ---------- | ------ |
| extraer · clasificar · deduplicar · etiquetar        | `fast`     | Haiku  |
| resumir · analizar · escribir · guionizar            | `balanced` | Sonnet |
| estrategia · síntesis de aprendizaje · planificación | `deep`     | Opus   |

Cada agente declara el **tipo de tarea**, no el modelo. La configuración de proyecto puede sobrescribir el nivel; el código no cambia.

## Por qué el Gateway y no llamar al proveedor directamente

1. **Una sola clave** en vez de N credenciales de proveedor.
2. **Fallback automático** si un proveedor falla o va saturado: un agente autónomo que trabaja de madrugada no puede quedarse parado por una incidencia puntual.
3. **Uso contabilizado por petición**, que es justo lo que `cost_ledger` necesita para atribuir gasto. Sin esto habría que instrumentar el conteo de tokens a mano en cada llamada.
4. **Cambiar de modelo es cambiar una cadena de texto**, no instalar un SDK.

## Palancas de ahorro, en el orden en que las aplicaría

1. **Filtros previos sin LLM** ([ADR-0007](0007-planificador-adaptativo.md)) — descartan la mayor parte del ruido antes de gastar un token. _Es el ahorro grande._
2. **Caché de prompts** — el bloque de identidad y memoria del proyecto se repite en cada llamada de ese proyecto; cachearlo recorta la entrada de forma notable.
3. **Lotes** — clasificar 40 documentos en una llamada, no en 40.
4. **Escalada bajo demanda** — Haiku primero; si su confianza declarada baja del umbral, se reintenta con Sonnet. La mayoría de casos nunca escala.
5. **Frecuencia de síntesis profunda** — la partida más cara del proyecto de investigación y la más fácil de bajar ([COSTS.md](../COSTS.md) §3).

## Alternativas descartadas

**SDK del proveedor directamente.** Menos capas, pero sin fallback ni contabilidad unificada, y hay que instrumentar el coste a mano.

**Un modelo local para tareas baratas.** Atractivo en coste marginal, pero exige GPU siempre encendida (contradice "funciona con el ordenador apagado") o un servicio de inferencia adicional. **Reconsiderar** si el volumen de clasificación crece mucho: es justo el caso de uso donde un modelo pequeño local es competitivo.

**Que el modelo elija su propio nivel.** Pagar una llamada para decidir qué llamada hacer.

## Consecuencias

**A favor**

- Coste ajustado a la dificultad real de cada tarea.
- Atribución de gasto gratis, sin instrumentar.
- Resistente a incidencias de un proveedor.

**En contra**

- Una dependencia más en el camino crítico de toda llamada a modelo. _Mitigado_: la interfaz `ModelClient` permite llamar directo al proveedor si el Gateway diera problemas.
- El router hay que afinarlo con uso real: la primera asignación de tareas a niveles será una hipótesis, no una verdad.
