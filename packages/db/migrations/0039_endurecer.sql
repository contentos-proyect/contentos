-- Freno a adivinar contraseñas. Se guarda una huella, nunca el correo ni la IP.
create table if not exists login_intentos (
  clave            text primary key,
  fallos           int not null default 0,
  desde            timestamptz not null default now(),
  bloqueado_hasta  timestamptz
);

-- Tabla global, sin proyecto: RLS sin políticas y nada para los roles públicos.
alter table login_intentos enable row level security;
do $$
declare
  rol text;
begin
  foreach rol in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = rol) then
      execute format('revoke all on login_intentos from %I', rol);
    end if;
  end loop;
end $$;

-- search_path fijo en lo que no se ejecuta en cada fila de cada consulta.
-- `app.current_project_id` se queda sin él a propósito: un SET impediría a
-- Postgres incrustarla en las políticas de RLS, no es SECURITY DEFINER y su
-- cuerpo solo usa funciones de pg_catalog.
alter function app.uuid_generate_v7() set search_path = pg_catalog;
alter function app.enable_project_isolation(regclass) set search_path = public, pg_catalog;
alter function app.enable_project_isolation_with_globals(regclass) set search_path = public, pg_catalog;
