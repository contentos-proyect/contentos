-- Priorizar citas aprobadas, sin aumentar las 48 invocaciones diarias.
-- Cambiar pg_cron a * * * * * sólo consulta SQL; no llama a Vercel si no procede.
create or replace function app.reloj_cita_vencida() returns boolean
language sql stable set search_path=public as $$
  select exists(select 1 from jobs j join run_steps s on s.run_id::text=j.payload->>'runId'
    and s.step_key=j.payload->>'stepKey' join runs r on r.id=s.run_id
    where j.state='ready' and j.queue='inline' and j.run_after<=now()
    and s.status='ready' and s.uses='publish.send' and not r.cancel_requested
    and r.status not in ('cancelled','failed','succeeded'))
$$;
create or replace function app.reloj_latir() returns text
language plpgsql set search_path=public as $$
declare
  motivo text:=app.reloj_hay_trabajo();
  urgente boolean:=app.reloj_cita_vencida();
  hoy text:=to_char(now() at time zone 'utc','YYYY-MM-DD');
  ultimo system_heartbeat%rowtype;
  llamadas int:=0;
  url text;
  secreto text;
begin
  if not pg_try_advisory_xact_lock(hashtext('contentos.reloj')) then return 'otro latido en curso'; end if;
  if motivo is null then return 'nada que hacer'; end if;
  select * into ultimo from system_heartbeat where key='reloj';
  if ultimo.detail->>'dia'=hoy then llamadas:=coalesce((ultimo.detail->>'llamadas')::int,0); end if;
  if llamadas>=48 then return 'tope diario alcanzado'; end if;
  if ultimo.at>now()-(case when urgente then interval '1 minute'
    when motivo='carril pesado' then interval '60 minutes' else interval '15 minutes' end)
    then return 'demasiado pronto'; end if;
  select decrypted_secret into url from vault.decrypted_secrets where name='contentos_tick_url';
  select decrypted_secret into secreto from vault.decrypted_secrets where name='contentos_worker_secret';
  if url is null or secreto is null then return 'faltan secretos del reloj en Vault'; end if;
  if urgente then motivo:='cita de publicación'; end if;
  insert into system_heartbeat(key,at,detail)
    values('reloj',now(),jsonb_build_object('dia',hoy,'llamadas',llamadas+1,'motivo',motivo))
    on conflict(key) do update set at=excluded.at,detail=excluded.detail;
  perform net.http_post(url:=url,body:='{}'::jsonb,headers:=jsonb_build_object(
    'authorization','Bearer '||secreto,'content-type','application/json'),timeout_milliseconds:=290000);
  return 'latido: '||motivo;
end $$;
