-- 0027 · El reloj también despierta por una ejecución atascada.
--
-- `tick()` tiene una red de seguridad, `repairStalledRuns`: ejecuciones
-- abiertas sin ningún paso listo, en marcha ni esperando aprobación, que es
-- como queda una si el proceso muere entre guardar un paso y avanzar el grafo.
-- Pero `app.reloj_hay_trabajo()` (0014) no la contaba como trabajo, así que esa
-- red solo actuaba cuando otra cosa despertaba a la web: una programación
-- vencida, una cola. El 29/09/2026 una ejecución así esperó sin moverse
-- mientras el reloj latía cada cinco minutos diciendo «nada que hacer».
--
-- Es la MISMA condición que `repairStalledRuns` (packages/engine/src/reaper.ts)
-- y, después de repararla, una ejecución o termina o tiene un paso listo: no
-- puede volver a despertar al reloj por lo mismo. Los dos minutos de gracia
-- son para no confundir con atascada una que se está creando o avanzando ahora
-- mismo (`createRun` guarda y avanza en dos transacciones). Los frenos de
-- `reloj_latir()` —15 minutos entre llamadas, 48 al día— siguen igual.

create or replace function app.reloj_hay_trabajo() returns text
language sql stable
set search_path = public
as $$
  select case
    when exists (select 1 from schedules where enabled and next_run_at <= now())
      then 'programaciones vencidas'
    when exists (select 1 from jobs where state = 'ready' and queue = 'inline' and run_after <= now())
      then 'cola'
    when exists (select 1 from jobs where state = 'running' and lease_until < now())
      or exists (select 1 from run_steps where status = 'running' and lease_until < now())
      then 'trabajo colgado'
    when exists (select 1 from approvals where status = 'pending' and expires_at < now())
      or exists (
        select 1 from approvals a join run_steps s on s.id = a.step_id
         where a.status = 'approved' and s.status = 'awaiting_approval')
      then 'aprobaciones'
    when exists (
        select 1 from runs
         where cancel_requested and status not in ('cancelled', 'succeeded', 'failed'))
      then 'cancelaciones'
    when exists (
        select 1 from runs r
         where r.status in ('pending', 'running')
           and r.created_at < now() - interval '2 minutes'
           and not exists (
             select 1 from run_steps s
              where s.run_id = r.id and s.status in ('ready', 'running', 'awaiting_approval')))
      then 'ejecuciones atascadas'
    when exists (select 1 from jobs where state = 'ready' and queue = 'heavy' and run_after <= now())
      then 'carril pesado'
  end
$$;
