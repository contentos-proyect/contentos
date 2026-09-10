-- 0012 · El usuario de conexión puede ponerse el rol de los agentes.
--
-- Todo el aislamiento entre proyectos (ADR-0005) descansa en un gesto:
-- `SET LOCAL ROLE app_worker` al abrir cada transacción de proyecto. En local
-- nunca falló porque PGlite conecta como superusuario, y un superusuario puede
-- ponerse cualquier rol. En Supabase no lo es.
--
-- Allí, desde Postgres 16, crear un rol NO te deja usarlo. Quien lo crea recibe
-- la pertenencia con ADMIN —puede concederlo a otros— pero con SET e INHERIT
-- apagados. Medido en producción:
--
--   app_worker ← postgres   admin=true  inherit=false  set=false
--
-- Resultado: `pg_has_role(..., MEMBER)` decía que sí y `SET ROLE` decía
-- «permission denied». Cada `withProject()` moría, y lo primero en llamarlo es
-- guardar la configuración al crear un proyecto.
--
-- Se concede SET y se deja INHERIT apagado a propósito. INHERIT haría que la
-- conexión tuviera los permisos de app_worker sin cambiar de rol, que es justo
-- lo contrario de lo que se quiere: el rol se lo pone quien lo necesita, dentro
-- de la transacción, y muere con ella.
--
-- `current_user` y no `postgres` escrito a mano: la migración no debe saber
-- con qué nombre se conecta cada entorno.
do $$
begin
  execute format('grant app_worker to %I with set true, inherit false', current_user);
end $$;
