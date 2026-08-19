-- 0001 · Fundamentos: utilidades, rol de aplicación, proyectos y configuración.
--
-- Todo lo que hace posible el aislamiento vive aquí. Léase junto a ADR-0005.

-- Sin extensiones. `gen_random_uuid()` es núcleo de Postgres desde la 13, y el
-- cifrado de credenciales ocurre en la aplicación (ADR-0008), no en la base de
-- datos. Cuantas menos extensiones exija el esquema, más sitios donde corre.

create schema if not exists app;

-- ---------------------------------------------------------------------------
-- UUID v7: ordenable por tiempo, lo que da localidad de índice en las tablas
-- que crecen por inserción (events, run_steps, cost_ledger).
-- Implementado en SQL puro para no depender de ninguna extensión: funciona
-- igual en PGlite (pruebas), en Postgres local y en Supabase.
-- ---------------------------------------------------------------------------
create or replace function app.uuid_generate_v7() returns uuid
language plpgsql volatile parallel safe as $$
declare
  ts_ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  b bytea := uuid_send(gen_random_uuid());
begin
  -- 48 bits de timestamp en los 6 primeros bytes (int8send da 8 bytes big-endian)
  b := overlay(b placing substring(int8send(ts_ms) from 3 for 6) from 1 for 6);
  -- byte 6: versión 7 (0x70) en el nibble alto, nibble bajo aleatorio intacto
  b := set_byte(b, 6, 112 + (get_byte(b, 6) & 15));
  -- byte 8: variante RFC 4122 → los dos bits altos a '10'
  b := set_byte(b, 8, 128 + (get_byte(b, 8) & 63));
  return encode(b, 'hex')::uuid;
end $$;

-- ---------------------------------------------------------------------------
-- El scope de proyecto de la transacción en curso.
--
-- Si no está puesto devuelve NULL, y toda comparación contra NULL da NULL →
-- CERO FILAS. El modo de fallo por olvido es "no veo nada", nunca "lo veo
-- todo". Ese es el invariante central de ADR-0005.
-- ---------------------------------------------------------------------------
create or replace function app.current_project_id() returns uuid
language sql stable parallel safe as $$
  select nullif(current_setting('app.project_id', true), '')::uuid
$$;

-- ---------------------------------------------------------------------------
-- Rol de aplicación SIN BYPASSRLS.
--
-- El tráfico de agentes hace `SET LOCAL ROLE app_worker` al abrir transacción.
-- Aunque la conexión sea de un usuario privilegiado (Supabase conecta como
-- postgres), dentro de la transacción manda este rol y las políticas aplican.
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_worker') then
    create role app_worker nologin nobypassrls;
  end if;
end $$;

grant usage on schema public to app_worker;
grant usage on schema app to app_worker;
grant execute on function app.current_project_id() to app_worker;
grant execute on function app.uuid_generate_v7() to app_worker;

-- ---------------------------------------------------------------------------
-- Aplicar el aislamiento estándar a una tabla.
--
-- Una sola llamada por tabla. Es deliberado: cuanto más corto es el gesto,
-- menos probable es olvidarlo o escribirlo mal. Y el canario de CI comprueba
-- que ninguna tabla con project_id se ha quedado sin él.
-- ---------------------------------------------------------------------------
create or replace function app.enable_project_isolation(tbl regclass) returns void
language plpgsql as $$
begin
  execute format('alter table %s enable row level security', tbl);
  -- FORCE: sin esto el propietario de la tabla se salta su propia política
  -- y la protección es puramente decorativa.
  execute format('alter table %s force row level security', tbl);
  execute format('drop policy if exists project_isolation on %s', tbl);
  execute format(
    'create policy project_isolation on %s for all
       using (project_id = app.current_project_id())
       with check (project_id = app.current_project_id())', tbl);
  execute format('grant select, insert, update, delete on %s to app_worker', tbl);
end $$;

-- ---------------------------------------------------------------------------
-- Variante para tablas con filas GLOBALES (project_id NULL = compartida).
--
-- La asimetría es deliberada: se pueden LEER las filas globales, pero un scope
-- de proyecto no puede CREARLAS ni MODIFICARLAS. Publicar un workflow global es
-- una operación de sistema, no algo que un proyecto haga por su cuenta.
-- ---------------------------------------------------------------------------
create or replace function app.enable_project_isolation_with_globals(tbl regclass) returns void
language plpgsql as $$
begin
  execute format('alter table %s enable row level security', tbl);
  execute format('alter table %s force row level security', tbl);
  execute format('drop policy if exists project_isolation on %s', tbl);
  execute format(
    'create policy project_isolation on %s for all
       using (project_id is null or project_id = app.current_project_id())
       with check (project_id = app.current_project_id())', tbl);
  execute format('grant select, insert, update, delete on %s to app_worker', tbl);
end $$;

-- ---------------------------------------------------------------------------
-- Registro de migraciones
-- ---------------------------------------------------------------------------
create table if not exists schema_migrations (
  version     text primary key,
  applied_at  timestamptz not null default now(),
  checksum    text not null
);

-- ---------------------------------------------------------------------------
-- Proyectos. Tabla de sistema: NO lleva project_id ni RLS, porque es la que
-- define los proyectos. Es una de las tres únicas excepciones del modelo.
-- ---------------------------------------------------------------------------
create table if not exists projects (
  id          uuid primary key default app.uuid_generate_v7(),
  slug        text not null unique,
  name        text not null,
  status      text not null default 'active' check (status in ('active', 'paused', 'archived')),
  created_at  timestamptz not null default now(),
  archived_at timestamptz
);

grant select on projects to app_worker;

-- ---------------------------------------------------------------------------
-- Configuración versionada. Append-only: NUNCA se hace UPDATE.
--
-- El Learning Agent modificará configuración con el tiempo. Sin historial no
-- hay forma de responder "¿por qué este proyecto empezó a publicar a las 21:00?"
-- ni de revertir un aprendizaje malo.
-- ---------------------------------------------------------------------------
create table if not exists project_config_revisions (
  id          uuid primary key default app.uuid_generate_v7(),
  project_id  uuid not null references projects(id) on delete cascade,
  revision    int  not null,
  config      jsonb not null,
  reason      text,
  changed_by  text not null,
  run_id      uuid,
  created_at  timestamptz not null default now(),
  unique (project_id, revision)
);

select app.enable_project_isolation('project_config_revisions');

create or replace view project_config as
  select distinct on (project_id) project_id, revision, config, created_at
  from project_config_revisions
  order by project_id, revision desc;

grant select on project_config to app_worker;
