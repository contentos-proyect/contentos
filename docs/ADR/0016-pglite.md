# ADR-0016 · PGlite como Postgres de pruebas y de desarrollo local

**Estado:** Aceptada · 2026-08-19

## Contexto

El aislamiento entre proyectos se apoya en RLS, `FORCE ROW LEVEL SECURITY`, un rol sin `BYPASSRLS` y `SET LOCAL` por transacción ([ADR-0005](0005-aislamiento-multiproyecto.md)). Los canarios de CI son la tercera capa de esa defensa y **necesitan una base de datos real**: un doble de prueba no ejecuta políticas RLS, así que probar contra él sería probar nada.

Al empezar la implementación, la máquina resultó no tener **ni Docker, ni psql, ni Supabase CLI**.

## Decisión

**PGlite**: PostgreSQL 18 compilado a WebAssembly, corriendo dentro del propio proceso Node. Se usa para dos cosas:

1. **Pruebas** — base limpia y migrada en memoria, ~6 s para toda la suite.
2. **Desarrollo local** — base persistida en `./.data/contentos`, sin servidor.

Se verificó antes de comprometer nada. Las siete comprobaciones que importaban:

| Capacidad                              | Resultado           |
| -------------------------------------- | ------------------- |
| `CREATE ROLE` + `SET ROLE`             | ✅                  |
| RLS + `FORCE` + política               | ✅                  |
| `SET LOCAL app.project_id`             | ✅                  |
| Fallo cerrado (sin scope → cero filas) | ✅                  |
| `FOR UPDATE SKIP LOCKED`               | ✅                  |
| pgvector con índices HNSW              | ✅ (paquete aparte) |
| `gen_random_uuid()`                    | ✅                  |

## Por qué es mejor que Docker, y no solo un apaño

**Es el mismo Postgres.** No es un emulador ni un subconjunto: es el código de PostgreSQL compilado a otro objetivo. RLS, políticas, `SET LOCAL` y `SKIP LOCKED` se comportan igual porque **son** el mismo código.

**La suite entera tarda segundos.** Sin arrancar contenedor, sin esperar a que el puerto abra, sin limpiar entre ejecuciones. Unas pruebas rápidas se ejecutan; unas lentas se saltan, y unos canarios que nadie ejecuta no protegen nada.

**Encaja con la prioridad de coste cero** ([ADR-0014](0014-prioridad-coste-cero.md)). ContentOS arranca entero en un portátil sin Docker, sin cuenta en la nube y sin gastar un céntimo. Bajar la barrera de entrada a `npm install && npm run dev` tiene un valor real para un proyecto personal.

## Límites conocidos

**Una sola conexión.** PGlite serializa las transacciones. Consecuencias:

- No se puede anidar `withProject` dentro de `withSystem` — sería un interbloqueo. El motor está escrito para no hacerlo: sus fases son transacciones sucesivas, nunca anidadas. _Esta restricción resultó ser buena disciplina: también evita mantener transacciones abiertas durante trabajos largos._
- La contención real entre workers concurrentes no se puede probar aquí. `SKIP LOCKED` se ejercita, pero la carrera de verdad solo aparece con varias conexiones. **Queda pendiente una prueba contra Postgres real antes de la fase 3.**

**Protocolo extendido en `query`.** No admite varias sentencias; las migraciones usan `exec` (protocolo simple). El cliente distingue ambos.

**pgvector va en paquete aparte** (`@electric-sql/pglite-pgvector`), no en el núcleo desde la 0.5.

## Consecuencias

**A favor**

- Los canarios de aislamiento se ejecutan en cada cambio, en segundos.
- El desarrollo local no necesita absolutamente nada instalado.
- El mismo esquema y las mismas migraciones en local, en pruebas y en producción.

**En contra**

- Otra dependencia de desarrollo (~10 MB de WASM). Marcada como externa para que no acabe en el bundle de producción.
- Falta cobertura de concurrencia real. Anotado como deuda con fecha límite: antes de la fase 3.
