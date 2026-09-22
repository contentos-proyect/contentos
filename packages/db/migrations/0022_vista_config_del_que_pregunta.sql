-- 0022 · La vista de configuración responde por quien pregunta.
--
-- `project_config` es una vista, y una vista corre por defecto con los permisos
-- de su dueño. El dueño es `postgres`, que se salta RLS incluso forzado, así que
-- la vista ignoraba el aislamiento de `project_config_revisions` por completo.
-- Dos consecuencias, las dos reales:
--
-- 1. Fuga entre proyectos. Siete pasos de los agentes y la web leen
--    `select config from project_config limit 1` dentro del scope de SU
--    proyecto, dando por hecho que la vista ya viene filtrada. Venían todas las
--    configuraciones y `limit 1` cogía una cualquiera: con dos marcas, los
--    guiones de una salían con el tono, los colores y el nicho de la otra.
-- 2. Fuga hacia fuera. Con la clave pública de Supabase, la API REST devolvía
--    la configuración de marca de todos los proyectos (alerta
--    `security_definer_view`).
--
-- `security_invoker` hace que la vista aplique los permisos y el RLS de quien
-- consulta: el rol de aplicación ve solo su proyecto, el sistema lo ve todo.
--
-- Y de paso se cierra la puerta entera: `anon` y `authenticated` pierden todo
-- permiso sobre `public`, también el que Supabase regala a las tablas futuras.
-- ContentOS no usa la API REST para nada; hasta hoy lo único que separaba esas
-- tablas de la clave pública era el RLS, una sola capa. Ahora son dos. En la
-- base local (PGlite) esos roles no existen, de ahí la comprobación.

alter view project_config set (security_invoker = true);

do $$
declare
  rol text;
begin
  foreach rol in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = rol) then
      execute format('revoke all on all tables in schema public from %I', rol);
      execute format('revoke all on all sequences in schema public from %I', rol);
      execute format(
        'alter default privileges for role postgres in schema public revoke all on tables from %I', rol);
      execute format(
        'alter default privileges for role postgres in schema public revoke all on sequences from %I', rol);
    end if;
  end loop;
end $$;
