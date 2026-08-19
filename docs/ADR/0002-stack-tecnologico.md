# ADR-0002 · Mismo stack que DinerControl

**Estado:** Aceptada · 2026-08-19

## Contexto

ContentOS es un sistema nuevo, sin ataduras técnicas. Podría elegirse cualquier stack. Hay partes (multimedia, ciencia de datos) donde Python sería la elección tópica, y partes (workers) donde Go tendría argumentos.

El factor decisivo no es técnico: **una sola persona va a mantener dos sistemas grandes a la vez.**

## Decisión

El mismo stack que DinerControl: **TypeScript · Next.js 16 App Router · Turborepo · Supabase Postgres · Prisma · Node 24 · Vercel**. En su propio repositorio y con sus propios recursos ([ADR-0001](0001-aislamiento-dinercontrol.md)).

## Alternativas descartadas

**Python para el backend de agentes.** Ecosistema de IA y multimedia más rico. Descartado: un segundo lenguaje significa dos toolchains, dos formas de tipar, dos maneras de desplegar y ningún trasvase de aprendizaje entre proyectos. El trabajo pesado de vídeo lo hace **ffmpeg**, un binario que se invoca igual desde cualquier lenguaje — el argumento a favor de Python es más débil de lo que parece.

**Go para los workers.** Mejor concurrencia y binarios pequeños. Descartado por el mismo motivo, y porque la concurrencia no es el cuello de botella: esperar a APIs externas y a ffmpeg sí.

**Un framework de agentes existente.** Descartado por ahora: la parte difícil de este sistema no es el bucle de agente, es el aislamiento, la durabilidad y el coste. Un framework generalista impone su modelo justo donde necesitamos control. El puerto `Agent` deja la puerta abierta.

## Consecuencias

**A favor**

- Todo lo que aprendes depurando un proyecto sirve en el otro.
- Tipos compartidos de extremo a extremo, del esquema a la interfaz.
- Un solo modelo mental de despliegue, migraciones y observabilidad.

**En contra**

- TypeScript va por detrás de Python en librerías de audio/vídeo/ML. _Mitigado_: envolvemos binarios y llamamos a APIs; no implementamos algoritmos.
- Si algún día hace falta un modelo local con GPU, probablemente será un servicio Python aparte en el carril `container`. Se acepta cuando llegue, no antes.
