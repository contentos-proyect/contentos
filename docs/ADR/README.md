# Decisiones arquitectónicas (ADR)

Una decisión por archivo. Formato: contexto → decisión → alternativas descartadas → consecuencias.

Un ADR no se edita cuando cambia de opinión: se marca `Sustituido por` y se escribe uno nuevo. El valor está en el registro de **por qué** se decidió algo, incluido lo que resultó ser un error.

| #                                             | Decisión                                        | Estado   |
| --------------------------------------------- | ----------------------------------------------- | -------- |
| [0001](0001-aislamiento-dinercontrol.md)      | Repositorio propio, hermano de DinerControl     | Aceptada |
| [0002](0002-stack-tecnologico.md)             | Mismo stack que DinerControl                    | Aceptada |
| [0003](0003-orquestacion-determinista.md)     | Orquestación determinista, LLM en las hojas     | Aceptada |
| [0004](0004-motor-propio-sobre-pgmq.md)       | Motor de workflows propio sobre pgmq            | Aceptada |
| [0005](0005-aislamiento-multiproyecto.md)     | Aislamiento en tres capas                       | Aceptada |
| [0006](0006-edl-intermedia.md)                | EDL como representación intermedia de vídeo     | Aceptada |
| [0007](0007-planificador-adaptativo.md)       | Planificador adaptativo por fuente              | Aceptada |
| [0008](0008-gestion-de-secretos.md)           | Cifrado con sobre a nivel de aplicación         | Aceptada |
| [0009](0009-defensa-inyeccion-prompts.md)     | Contenido externo como dato, nunca como orden   | Aceptada |
| [0010](0010-router-de-modelos.md)             | Router de modelos vía AI Gateway                | Aceptada |
| [0011](0011-almacenamiento-objetos.md)        | Supabase Storage ahora, R2 con el vídeo         | Aceptada |
| [0012](0012-aplazar-adobe.md)                 | Aplazar Adobe; puerto sin implementar           | Aceptada |
| [0013](0013-publicacion-hitl.md)              | Publicación con humano en el bucle              | Aceptada |
| [0014](0014-prioridad-coste-cero.md)          | Gratis primero; de pago solo con permiso        | Aceptada |
| [0015](0015-cola-propia.md)                   | Cola propia con SKIP LOCKED (modifica 0004)     | Aceptada |
| [0016](0016-pglite.md)                        | PGlite para pruebas y desarrollo local          | Aceptada |
| [0017](0017-sin-prisma.md)                    | SQL directo en vez de Prisma (modifica 0002)    | Aceptada |
| [0018](0018-motor-de-video.md)                | Remotion principal, FFmpeg como par             | Aceptada |
| [0019](0019-multimedia-en-la-nube.md)         | Multimedia en la nube, no en el PC de casa      | Aceptada |
| [0020](0020-carriles-de-computo.md)           | Tres carriles; `heavy` en Actions bajo demanda  | Aceptada |
| [0021](0021-publicar-sin-duplicar.md)         | Publicar sin duplicar: `undefined` no es `null` | Aceptada |
| [0022](0022-vecindad-sin-dependencia.md)      | Vecindad sin dependencia (hace permanente 0001) | Aceptada |
| [0023](0023-presupuesto-vercel.md)            | Presupuesto de Vercel: CPU activa y almacén     | Aceptada |
| [0024](0024-objetos-pequenos-en-postgres.md)  | Objetos pequeños en Postgres (precede a 0011)   | Aceptada |
| [0025](0025-material-donde-esta.md)           | El material se mira donde está (`remote_uri`)   | Aceptada |
| [0026](0026-el-modelo-elige-ficha.md)         | El modelo elige ficha, no acción (GINO)         | Aceptada |
| [0027](0027-youtube-sesion-como-prueba.md)    | La sesión de subida como prueba (responde 0021) | Aceptada |
| [0028](0028-de-que-guion-salio-este-video.md) | De qué guion salió este vídeo (cierra 0027)     | Aceptada |
| [0029](0029-dos-capas-de-vision.md)           | Dos capas de visión, a propósito (precisa 0010) | Aceptada |

Del 0015 en adelante, todos nacieron **durante** la implementación, no antes. Los tres
primeros los forzó la máquina real (sin Docker, sin psql, sin Supabase CLI) y el
0014 lo forzó una instrucción explícita de coste. El 0019 lo forzó una corrección del usuario: yo
había empezado a montar la capa multimedia en su ordenador, y eso contradice el
requisito del que cuelga todo el producto —trabajar con esa máquina apagada—.
Están aquí precisamente porque el valor de un ADR es registrar por qué se
cambió de opinión.
