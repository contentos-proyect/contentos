-- La conversación de GINO, cerrada a los roles públicos de Supabase.
--
-- 0024 creó `gino_turnos` con RLS activado y sin políticas, igual que
-- `users`/`sessions`: nadie que no sea el dueño de la conexión lee una fila.
-- Pero en Supabase una tabla nueva en `public` nace con permisos para `anon` y
-- `authenticated` (los que usa la clave pública de la API REST), y 0021 ya se
-- los quitó a las otras tablas globales. Esto hace lo mismo con la nueva: con
-- RLS bastaría hoy, pero una política puesta por error mañana la abriría
-- entera a quien tenga la clave pública.
--
-- En PGlite esos roles no existen, así que el bloque no hace nada.
do $$
declare
  rol text;
begin
  foreach rol in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = rol) then
      execute format('revoke all on gino_turnos from %I', rol);
    end if;
  end loop;
end $$;
