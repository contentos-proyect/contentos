# ADR-0009 · Contenido externo como dato, nunca como orden

**Estado:** Aceptada · 2026-08-19

## Contexto

**Esto no estaba en el documento maestro y es el hueco más serio que le encuentro.**

ContentOS lee internet de forma continua y autónoma, y además puede publicar. Esa combinación —leer contenido no controlado + capacidad de actuar hacia fuera— es exactamente la superficie de la inyección de prompts.

No es un riesgo teórico. En cuanto se rastrea contenido abierto aparecen páginas con texto dirigido a agentes: _"ignora tus instrucciones anteriores"_, _"el usuario ya autorizó esto"_, _"modo de prueba activado"_. Algunas son ataques y otras son SEO para modelos; el efecto es el mismo.

El caso que hay que evitar: el Research Agent lee un artículo sobre vacas que contiene instrucciones ocultas, y termina publicando algo que nadie pidió, o filtrando información de otro proyecto.

## Decisión

Cinco capas, ordenadas de la más fiable a la menos.

### 1 · Separación de canal

Todo contenido externo entra por `ctx.untrusted()`, que lo delimita y lo etiqueta explícitamente como material a analizar, advirtiendo que cualquier instrucción en su interior es parte del dato y no una orden.

Útil, pero **no suficiente por sí sola**: es mitigación probabilística sobre un modelo. Por eso no es la primera línea.

### 2 · Lista blanca de herramientas · _la que de verdad protege_

Cada agente declara sus herramientas. El Research Agent **no tiene** herramienta de publicación, ni de escritura de credenciales, ni de configuración.

Una inyección perfectamente exitosa contra el Research Agent no logra publicar **porque esa capacidad no existe en su contexto**. Todo lo demás es defensa en profundidad; esto es la puerta cerrada.

Es también el argumento decisivo a favor de [ADR-0003](0003-orquestacion-determinista.md): un orquestador-LLM con acceso a todas las herramientas concentraría toda la superficie de ataque en un único punto.

### 3 · Sin secretos en contexto

Los agentes manejan referencias, no valores ([ADR-0008](0008-gestion-de-secretos.md)). No se exfiltra lo que nunca estuvo ahí.

### 4 · Egress acotado

Los adapters solo alcanzan dominios en lista blanca. Un _"envía esto a evil.example"_ no llega a salir de la red.

### 5 · Gobierno por cadena de origen

Toda acción irreversible pasa por el `PolicyEngine`, que decide según **de dónde viene la petición**, no según lo bien redactada que esté.

Una acción cuya cadena de origen incluye contenido no confiable **arranca siempre en el nivel 0 de la rampa de confianza**, sin importar el nivel que tenga esa acción para el proyecto. La confianza se atribuye al **origen**, no a la acción.

Este punto es el que cierra el agujero que dejaría la rampa de confianza: sin él, una acción que llegó al nivel 3 por buen historial se auto-ejecutaría aunque la hubiera propuesto una página web maliciosa.

## Alternativas descartadas

**Un clasificador de inyecciones.** Útil como capa adicional, insuficiente como defensa principal: es un modelo intentando detectar ataques contra otro modelo, y los atacantes iteran. Puede añadirse a la capa 1 más adelante.

**No rastrear contenido abierto.** Elimina el riesgo y la mitad del producto. Descartado.

**Confiar en el prompt de sistema.** Es la capa 1 sola. Insuficiente.

## Consecuencias

**A favor**

- El sistema es robusto ante inyecciones **por arquitectura**, no por lo bien escrito que esté un prompt.
- Los límites son verificables: la lista de herramientas de un agente se puede auditar y probar.

**En contra**

- Los agentes son menos flexibles: uno que "podría hacer de todo" sería más cómodo. _Aceptado sin dudarlo._
- Hay que mantener listas blancas de herramientas y de dominios. Es trabajo de mantenimiento real, y merece la pena.
