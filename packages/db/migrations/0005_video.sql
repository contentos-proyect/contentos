-- 0005 · Vídeo: timelines y renders.
--
-- El EDL se guarda porque es el activo reutilizable: de un timeline salen
-- todos los formatos, y editarlo y recompilar cuesta una fracción de volver a
-- generarlo (ADR-0006). El render es derivado y desechable.

create table if not exists video_edls (
  id           uuid primary key default app.uuid_generate_v7(),
  project_id   uuid not null references projects(id) on delete cascade,
  slug         text not null,
  title        text,
  spec         jsonb not null,
  -- Huella del contenido: permite saltarse un render idéntico sin comparar
  -- el JSON entero.
  spec_hash    text not null,
  duration_ms  int not null,
  source       text not null default 'agent',
  run_id       uuid,
  created_at   timestamptz not null default now()
);
select app.enable_project_isolation('video_edls');
create index if not exists video_edls_recientes_idx on video_edls (project_id, created_at desc);

create table if not exists video_renders (
  id           uuid primary key default app.uuid_generate_v7(),
  project_id   uuid not null references projects(id) on delete cascade,
  edl_id       uuid not null references video_edls(id) on delete cascade,
  aspect       text not null,
  status       text not null default 'pending'
                 check (status in ('pending', 'rendering', 'done', 'failed')),
  renderer     text,
  engine_version text,
  output_path  text,
  bytes        bigint,
  width        int,
  height       int,
  elapsed_ms   int,
  -- Capacidades que el EDL pedía y el motor elegido no cubría. Se guarda para
  -- poder explicar por qué un vídeo salió más pobre de lo esperado.
  missing      text[] not null default '{}',
  error        jsonb,
  created_at   timestamptz not null default now(),
  finished_at  timestamptz,
  -- Un formato por EDL: repetir el render sobrescribe, no acumula basura.
  unique (edl_id, aspect)
);
select app.enable_project_isolation('video_renders');
create index if not exists video_renders_pendientes_idx
  on video_renders (project_id, status) where status in ('pending', 'rendering');
