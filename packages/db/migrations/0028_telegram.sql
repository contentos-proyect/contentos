-- 0028 · Aprobar desde el móvil, por Telegram.
--
-- Lo que espera aprobación (un vídeo que se va a publicar, sobre todo) llega al
-- Telegram de quien decide, con el vídeo y dos botones. Hacen falta tres cosas:
--
--   · `telegram_chats`: qué chat es de qué usuario. Solo un chat vinculado
--     puede decidir; el bot ignora a cualquier otro que le escriba.
--   · `telegram_codigos`: el código de un solo uso con el que se vincula. Se
--     guarda su huella, no el código: quien lea la tabla no puede usarlo.
--   · `approvals.notified_at` / `notify_ref`: si ya se avisó y dónde, para no
--     avisar dos veces y para poder quitar los botones del mensaje cuando se
--     decide desde otro sitio.
--
-- Las dos tablas son del USUARIO, no de un proyecto: el mismo patrón que
-- `users`/`sessions` (0011, 0021) y `gino_turnos` (0024, 0025). RLS activado y
-- ninguna política: solo el sistema (`withSystem`) las lee.

create table if not exists telegram_chats (
  chat_id    bigint primary key,
  user_id    uuid not null references users(id) on delete cascade,
  username   text,
  linked_at  timestamptz not null default now()
);

create index if not exists telegram_chats_usuario_idx on telegram_chats (user_id);

create table if not exists telegram_codigos (
  huella      text primary key,
  user_id     uuid not null references users(id) on delete cascade,
  expires_at  timestamptz not null,
  used_at     timestamptz,
  created_at  timestamptz not null default now()
);

alter table approvals add column if not exists notified_at timestamptz;
alter table approvals add column if not exists notify_ref jsonb;

-- Lo que el aviso busca en cada latido: pendientes sin avisar. Parcial, así
-- que ocupa lo que ocupan esas pocas filas.
create index if not exists approvals_sin_avisar_idx
  on approvals (requested_at)
  where status = 'pending' and notified_at is null;

alter table telegram_chats enable row level security;
alter table telegram_codigos enable row level security;

-- Igual que 0025: en Supabase una tabla nueva de `public` nace abierta a los
-- roles de la API pública. En PGlite no existen y el bloque no hace nada.
do $$
declare
  rol text;
begin
  foreach rol in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = rol) then
      execute format('revoke all on telegram_chats from %I', rol);
      execute format('revoke all on telegram_codigos from %I', rol);
    end if;
  end loop;
end $$;

-- El reloj despierta también para avisar: una aprobación que nace fuera de un
-- latido del reloj (un botón de la web que lanza un envío) no se avisaba hasta
-- que otra cosa despertara a la web. Solo si hay algún chat vinculado —sin
-- Telegram no hay a quién avisar y despertar sería gastar— y solo el primer
-- día: pasado eso la aprobación sigue en la bandeja y cualquier latido la
-- avisa igual, pero ya no merece despertar a nadie. Es 0027 más esa rama.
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
    when exists (select 1 from telegram_chats)
     and exists (
        select 1 from approvals
         where status = 'pending' and notified_at is null
           and requested_at > now() - interval '1 day')
      then 'avisos por telegram'
    when exists (select 1 from jobs where state = 'ready' and queue = 'heavy' and run_after <= now())
      then 'carril pesado'
  end
$$;
