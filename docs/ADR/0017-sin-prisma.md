# ADR-0017 · SQL directo en lugar de Prisma

**Estado:** Aceptada · 2026-08-19 · Modifica [ADR-0002](0002-stack-tecnologico.md)

## Contexto

[ADR-0002](0002-stack-tecnologico.md) eligió el mismo stack que DinerControl, Prisma incluido, con el argumento — bueno — de que compartir herramientas hace que lo aprendido en un proyecto sirva en el otro.

Al implementar aparecieron tres hechos que no había pesado.

## Decisión

**`pg` (node-postgres) con SQL escrito a mano y repositorios tipados. Sin Prisma.**

## Los tres hechos

**1. Prisma no puede hablar con PGlite.** Necesita su motor nativo y una conexión real. Sin Docker en la máquina, PGlite es la única forma de ejecutar pruebas de base de datos ([ADR-0016](0016-pglite.md)) — y los canarios de aislamiento son la parte del sistema que menos me apetece dejar sin probar. Entre "usar el ORM cómodo" y "probar el aislamiento", no hay debate.

**2. El aislamiento necesita control fino de la transacción.** Cada transacción hace `SET LOCAL ROLE app_worker` y `set_config('app.project_id', ..., true)` **antes** de cualquier consulta. Se puede forzar con Prisma usando `$executeRaw` dentro de una transacción interactiva, pero entonces se está peleando con la abstracción justo en el punto donde más importa que no haya sorpresas.

**3. Las consultas que dominan este sistema no son las que un ORM facilita.** La reclamación de la cola con `FOR UPDATE SKIP LOCKED` y funciones de ventana, la búsqueda híbrida con `<=>` y fusión de rangos, los `UPSERT` con índices parciales, las políticas RLS: todo eso se escribe en SQL igualmente. Prisma quedaría cubriendo los CRUD sencillos, que son la parte trivial, mientras añade un binario de motor, un paso de generación y una capa donde depurar.

## Qué se pierde y cómo se compensa

| Se pierde                                      | Compensación                                                                               |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Tipos generados del esquema                    | Interfaces de fila escritas a mano en los repositorios                                     |
| Migraciones asistidas                          | Ficheros `.sql` numerados con suma de verificación e inmutabilidad forzada                 |
| Protección frente a inyección por construcción | Consultas siempre parametrizadas; regla de lint que prohíbe el cliente crudo fuera de `db` |
| Familiaridad con DinerControl                  | Se conserva el resto: TypeScript, Next, Turborepo, Supabase, Vercel                        |

Sobre los tipos: la ausencia de generación es el coste real. Se mitiga con repositorios que son el **único** sitio donde se escribe SQL, cada uno devolviendo un tipo declarado. Si un día pesa, `pg-to-ts` o similar puede generar los tipos desde el esquema sin arrastrar un ORM entero.

## Alternativas descartadas

**Drizzle.** ORM ligero, SQL-first, sin motor nativo — encajaría bastante bien y funcionaría con PGlite. Descartado por poco margen: la mayoría de nuestras consultas complejas acabarían igualmente en `sql` crudo, y añadir un constructor de consultas para los CRUD no compensa la dependencia. **Es la primera alternativa a reconsiderar** si el número de repositorios crece mucho.

**Prisma solo para lectura, SQL para el resto.** Dos formas de acceder a los mismos datos es peor que una imperfecta.

## Consecuencias

**A favor**

- Las pruebas de base de datos corren en cualquier sitio, sin infraestructura.
- Control exacto de las transacciones, que es donde vive el aislamiento.
- Una dependencia pesada menos y ningún paso de generación.

**En contra**

- SQL a mano: más verboso y sin comprobación del esquema en tiempo de compilación. Mitigado concentrándolo en los repositorios y cubriéndolo con pruebas.
- Divergencia con DinerControl en esta pieza concreta. Asumida: la razón que la motiva (poder probar el aislamiento) vale más que la uniformidad.
