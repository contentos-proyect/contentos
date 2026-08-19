# Decisiones arquitectónicas (ADR)

Una decisión por archivo. Formato: contexto → decisión → alternativas descartadas → consecuencias.

Un ADR no se edita cuando cambia de opinión: se marca `Sustituido por` y se escribe uno nuevo. El valor está en el registro de **por qué** se decidió algo, incluido lo que resultó ser un error.

| # | Decisión | Estado |
|---|---|---|
| [0001](0001-aislamiento-dinercontrol.md) | Repositorio propio, hermano de DinerControl | Aceptada |
| [0002](0002-stack-tecnologico.md) | Mismo stack que DinerControl | Aceptada |
| [0003](0003-orquestacion-determinista.md) | Orquestación determinista, LLM en las hojas | Aceptada |
| [0004](0004-motor-propio-sobre-pgmq.md) | Motor de workflows propio sobre pgmq | Aceptada |
| [0005](0005-aislamiento-multiproyecto.md) | Aislamiento en tres capas | Aceptada |
| [0006](0006-edl-intermedia.md) | EDL como representación intermedia de vídeo | Aceptada |
| [0007](0007-planificador-adaptativo.md) | Planificador adaptativo por fuente | Aceptada |
| [0008](0008-gestion-de-secretos.md) | Cifrado con sobre a nivel de aplicación | Aceptada |
| [0009](0009-defensa-inyeccion-prompts.md) | Contenido externo como dato, nunca como orden | Aceptada |
| [0010](0010-router-de-modelos.md) | Router de modelos vía AI Gateway | Aceptada |
| [0011](0011-almacenamiento-objetos.md) | Supabase Storage ahora, R2 con el vídeo | Aceptada |
| [0012](0012-aplazar-adobe.md) | Aplazar Adobe; puerto sin implementar | Aceptada |
| [0013](0013-publicacion-hitl.md) | Publicación con humano en el bucle | Aceptada |
