# ADR-0003 · Orquestación determinista, LLM en las hojas

**Estado:** Aceptada · 2026-08-19

## Contexto

El documento maestro describe un "Orchestrator Agent" que recibe órdenes, divide tareas, elige agentes, crea workflows, controla prioridades y supervisa estados.

La lectura literal es un LLM que decide, en cada ejecución, qué hacer a continuación. Es el patrón por defecto en la mayoría de frameworks de agentes.

## Decisión

**El orquestador es un ejecutor de DAG determinista.** El LLM se usa donde hay juicio genuino — investigar, evaluar, escribir, decidir estrategia — nunca para decidir qué paso viene después.

Una excepción: el `Planner Agent`, invocado solo ante peticiones abiertas en lenguaje natural. Su salida es un DAG que se guarda como workflow y a partir de ahí lo ejecuta el motor determinista. **Se piensa una vez, se ejecuta muchas.**

## Comparación

|                     | Orquestador-LLM                       | Orquestador-DAG     |
| ------------------- | ------------------------------------- | ------------------- |
| Coste por ejecución | 5–20k tokens solo en decidir          | **0 tokens**        |
| Reproducible        | No                                    | Sí                  |
| Depurable           | "¿por qué eligió eso?"                | Grafo visible       |
| Paralelismo         | Hay que pedírselo y a veces lo olvida | Se deduce del grafo |
| Reanudable          | Muy difícil                           | Trivial             |
| Fallos raros        | Frecuentes                            | Casi ninguno        |

## Por qué importa aquí en concreto

El pipeline de este sistema **no cambia**. Importar → transcribir → analizar → investigar → planificar → renderizar → publicar es el mismo orden siempre. Pagar a un modelo para que redescubra ese orden en cada ejecución es pagar por incertidumbre.

Con investigación autónoma continua, un orquestador-LLM llamado en cada tick multiplicaría el coste del sistema por tres o cuatro **sin aportar nada**: la decisión que tomaría es siempre la misma.

## Consecuencias

**A favor**

- Ahorro grande y estructural, no un ajuste fino.
- Ejecuciones reproducibles: mismo input, mismos pasos.
- El paralelismo sale del grafo, gratis.
- La reanudación es memoización de pasos completados.

**En contra**

- Menos "mágico": los workflows hay que definirlos.
- Un caso no previsto no se resuelve improvisando. _Mitigado_: el Planner genera DAGs nuevos cuando de verdad hace falta.
