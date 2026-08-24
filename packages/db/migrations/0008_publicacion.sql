-- 0008 · Publicación: canales y envíos.
--
-- Publicar es la única acción del sistema que no se puede deshacer. Un render
-- malo se borra, un guion se reescribe; un vídeo publicado ya lo ha visto
-- alguien. El esquema está escrito desde esa asimetría.

-- Una cuenta de una plataforma, atada a UN proyecto.
--
-- El `external_account_id` se guarda para poder comprobar, antes de cada
-- envío, que la credencial sigue apuntando a la cuenta que este proyecto
-- registró. Un token reasignado sin que nadie lo note publicaría el contenido
-- de una marca en el canal de otra: el fallo exacto que todo el aislamiento
-- del sistema existe para impedir.
create table if not exists channels (
  id                  uuid primary key default app.uuid_generate_v7(),
  project_id          uuid not null references projects(id) on delete cascade,
  platform            text not null
                        check (platform in ('youtube','instagram','tiktok','facebook','x','blog','dry-run')),
  external_account_id text not null,
  handle              text,
  display_name        text,
  credential_id       uuid references credentials(id) on delete set null,
  status              text not null default 'connected'
                        check (status in ('connected','expired','revoked')),
  verified_at         timestamptz,
  created_at          timestamptz not null default now(),
  unique (project_id, platform, external_account_id)
);
select app.enable_project_isolation('channels');

-- Un envío concreto.
--
-- `idempotency_key` es único POR PROYECTO y se genera antes de tocar la red.
-- Es lo que permite que un reintento pregunte "¿llegó lo mío?" en vez de
-- volver a enviar. Sin esa marca, un timeout es indistinguible de un fallo, y
-- la diferencia entre las dos cosas es una publicación duplicada.
create table if not exists publications (
  id              uuid primary key default app.uuid_generate_v7(),
  project_id      uuid not null references projects(id) on delete cascade,
  channel_id      uuid not null references channels(id) on delete cascade,
  script_id       uuid references scripts(id) on delete set null,
  render_id       uuid,
  platform        text not null,
  title           text not null,
  description     text,
  hashtags        text[] not null default '{}',
  media_path      text,
  visibility      text not null default 'private'
                    check (visibility in ('public','unlisted','private')),
  -- El estado incluye 'publishing' a propósito: es el hueco entre "he mandado
  -- la petición" y "sé que llegó". Sin representarlo, ese hueco no existe en
  -- los datos y el sistema no puede distinguir un envío en vuelo de uno que
  -- nunca salió.
  state           text not null default 'planned'
                    check (state in ('planned','awaiting_approval','approved','publishing',
                                     'published','failed','cancelled','needs_review')),
  idempotency_key text not null,
  external_id     text,
  external_url    text,
  scheduled_for   timestamptz,
  attempts        int not null default 0,
  last_error      jsonb,
  approval_id     uuid references approvals(id) on delete set null,
  run_id          uuid,
  published_at    timestamptz,
  created_at      timestamptz not null default now(),
  unique (project_id, idempotency_key)
);
select app.enable_project_isolation('publications');
create index if not exists publications_pendientes_idx
  on publications (project_id, state, scheduled_for);
