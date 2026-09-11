-- 0014 · Reloj bajo demanda (ADR-0023)
--
-- El diseño original (ADR-0020) latía con pg_cron cada minuto contra
-- /api/worker/tick: 1.440 invocaciones de Vercel al día, casi todas para
-- descubrir que no había nada que hacer. En el plan Hobby la CPU activa son 4
-- horas al mes, y en otro proyecto un sondeo cada 60 segundos se las comió en
-- pocos días.
--
-- Aquí pregunta Postgres, que no cuesta nada, y solo se llama a Vercel cuando
-- hay trabajo. Con dos frenos que ningún fallo de la aplicación puede saltarse:
-- nunca dos llamadas en menos de 15 minutos y nunca más de 48 en un día.
--
-- Esta migración NO activa nada: solo crea las funciones. Activarlo es un paso
-- deliberado, descrito en el ADR-0023 (pg_cron, pg_net y dos secretos en Vault).

-- Por qué habría que latir, o null si no hay nada. Son las mismas condiciones
-- que atiende `tick()`, en consultas que usan los índices parciales de 0002.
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
    when exists (select 1 from jobs where state = 'ready' and queue = 'heavy' and run_after <= now())
      then 'carril pesado'
  end
$$;

-- Lo que programa pg_cron. Devuelve qué decidió, para leerlo en
-- cron.job_run_details sin tener que adivinar.
create or replace function app.reloj_latir() returns text
language plpgsql
set search_path = public
as $$
declare
  motivo   text := app.reloj_hay_trabajo();
  hoy      text := to_char(now() at time zone 'utc', 'YYYY-MM-DD');
  ultimo   system_heartbeat%rowtype;
  llamadas int := 0;
  url      text;
  secreto  text;
begin
  if motivo is null then
    return 'nada que hacer';
  end if;

  select * into ultimo from system_heartbeat where key = 'reloj';
  if ultimo.detail->>'dia' = hoy then
    llamadas := coalesce((ultimo.detail->>'llamadas')::int, 0);
  end if;
  if llamadas >= 48 then
    return 'tope diario alcanzado';
  end if;
  -- El pesado lo drena GitHub Actions: con despertarlo una vez por hora basta.
  -- Los paréntesis no sobran: sin ellos, el THEN del CASE cierra el IF.
  if ultimo.at > now() - (case when motivo = 'carril pesado'
                               then interval '60 minutes' else interval '15 minutes' end) then
    return 'demasiado pronto';
  end if;

  select decrypted_secret into url from vault.decrypted_secrets where name = 'contentos_tick_url';
  select decrypted_secret into secreto from vault.decrypted_secrets where name = 'contentos_worker_secret';
  if url is null or secreto is null then
    return 'faltan contentos_tick_url o contentos_worker_secret en Vault';
  end if;

  -- Se apunta ANTES de llamar: si la llamada falla, el freno cuenta igual.
  insert into system_heartbeat (key, at, detail)
  values ('reloj', now(), jsonb_build_object('dia', hoy, 'llamadas', llamadas + 1, 'motivo', motivo))
  on conflict (key) do update set at = excluded.at, detail = excluded.detail;

  perform net.http_post(
    url := url,
    body := '{}'::jsonb,
    headers := jsonb_build_object(
      'authorization', 'Bearer ' || secreto,
      'content-type', 'application/json'),
    timeout_milliseconds := 290000
  );
  return 'latido: ' || motivo;
end $$;
