-- 0024 · GINO recuerda.
--
-- Cada turno de GINO —lo que se le dijo y lo que contestó, la orden que
-- entendió y si hacía falta confirmarla— vive en `gino_turnos`, global (no de
-- un proyecto: se pregunta desde la puerta de entrada, antes incluso de elegir
-- uno). Por eso NO lleva `select app.enable_project_isolation(...)`: esa
-- función asume que la fila pertenece a un proyecto y que quien la lee es el
-- rol de aplicación de ESE proyecto, y aquí ninguna de las dos cosas es cierta.
--
-- El patrón es el de `users`/`sessions` (0011) y el cierre que les dio 0021:
-- RLS activado y CERO políticas. `postgres` —quien ejecuta `withSystem`— salta
-- RLS por ser dueño, así que para el sistema no cambia nada; cualquier otro
-- rol, incluido `app_worker`, ve cero filas y no puede escribir ninguna. No se
-- le concede nada a `app_worker` a propósito: los pasos de un workflow no
-- tienen por qué leer lo que alguien le preguntó a GINO, y lo que GINO les deja
-- hacer ya pasa por sus propias funciones (`crearProyectoCompleto`,
-- `guardarConfig`, `encenderPiloto`…), no por esta tabla.
create table if not exists gino_turnos (
  id         uuid primary key default app.uuid_generate_v7(),
  user_id    uuid not null references users(id) on delete cascade,
  project_id uuid references projects(id) on delete set null,
  at         timestamptz not null default now(),
  pregunta   text not null,
  respuesta  jsonb not null,
  orden      jsonb,
  estado     text not null default 'respondido'
    check (estado in ('respondido', 'propuesta', 'hecha', 'descartada', 'fallida')),
  resultado  jsonb
);

create index if not exists gino_turnos_usuario_idx on gino_turnos (user_id, at desc);

alter table gino_turnos enable row level security;
