-- 0021 · Las tablas globales también cierran la puerta.
--
-- Supabase publica el esquema `public` por su API REST, y a toda tabla que crea
-- `postgres` le da todos los permisos a `anon` y `authenticated`. Las tablas con
-- project_id nacen con `enable_project_isolation` y quedan protegidas; estas
-- siete no tienen project_id y se quedaron sin RLS. Con la URL del proyecto y la
-- clave anónima se podía leer `users` (email y hash de contraseña), inventarse
-- una fila en `sessions` y entrar sin contraseña, o borrar `projects` y con él,
-- en cascada, todo lo demás. Es la alerta `rls_disabled_in_public`.
--
-- Qué se hace y por qué no rompe nada:
--
-- 1. RLS activado en las siete. El sistema las toca con `withSystem`, que va
--    como `postgres` —dueño y con BYPASSRLS—, así que para él no cambia nada.
--    Sin políticas, cualquier otro rol ve cero filas y no puede escribir.
--    No se FUERZA: el dueño tiene que seguir entrando, que es el sistema.
-- 2. `projects` es la única que el rol de aplicación lee (sus pasos preguntan
--    el nombre y el slug de SU proyecto). Se le da exactamente eso: leer la
--    fila de su proyecto y ninguna otra. Las claves ajenas no pasan por aquí:
--    Postgres las comprueba saltándose RLS.
-- 3. Se retiran los permisos de `anon` y `authenticated` sobre estas tablas.
--    ContentOS no usa la API REST de Supabase para nada, y RLS no cubre
--    TRUNCATE: con RLS a solas, ese permiso seguía ahí. En la base local
--    (PGlite) esos roles no existen, de ahí la comprobación.

alter table schema_migrations enable row level security;
alter table projects         enable row level security;
alter table users            enable row level security;
alter table sessions         enable row level security;
alter table system_heartbeat enable row level security;
alter table system_locks     enable row level security;
alter table provider_usage   enable row level security;

drop policy if exists proyecto_propio on projects;
create policy proyecto_propio on projects for select to app_worker
  using (id = app.current_project_id());

do $$
declare
  rol text;
begin
  foreach rol in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = rol) then
      execute format(
        'revoke all on schema_migrations, projects, users, sessions, system_heartbeat, '
        'system_locks, provider_usage from %I', rol);
    end if;
  end loop;
end $$;
