-- 0010 · Carpetas de Google Drive vigiladas.
--
-- La idea: una carpeta de Drive apuntada a un proyecto. Cuando aparece un
-- archivo nuevo, ContentOS lo detecta y arranca el trabajo solo.
--
-- `page_token` guarda por dónde iba el barrido incremental de Drive. Sin él,
-- cada sincronización tendría que releer la carpeta entera: con doscientos
-- archivos da igual, con veinte mil no. Y es lo que permite que el barrido de
-- reconciliación sea barato: se puede correr a diario sin coste.
create table if not exists drive_folders (
  id            uuid primary key default app.uuid_generate_v7(),
  project_id    uuid not null references projects(id) on delete cascade,
  folder_id     text not null,
  folder_name   text not null,
  -- Ruta legible para que en pantalla se vea dónde está, no un identificador.
  folder_path   text,
  enabled       boolean not null default true,
  -- Qué hacer con lo que aparezca: solo registrarlo, o procesarlo entero.
  on_new        text not null default 'ingest'
                  check (on_new in ('ignore', 'ingest', 'understand')),
  page_token    text,
  last_sync_at  timestamptz,
  last_error    jsonb,
  created_at    timestamptz not null default now(),
  -- La misma carpeta no se vigila dos veces desde el mismo proyecto. Dos
  -- proyectos distintos SÍ pueden mirar la misma carpeta: es raro, pero es
  -- decisión suya y no hay motivo para impedirlo.
  unique (project_id, folder_id)
);
select app.enable_project_isolation('drive_folders');

-- Lo que ya se ha visto, para no reprocesar.
--
-- Se guarda el par (id, versión) porque Drive cambia la versión al editar un
-- archivo sin cambiarle el id: sin la versión, una foto retocada pasaría por
-- vista y no se volvería a mirar.
create table if not exists drive_seen (
  project_id  uuid not null references projects(id) on delete cascade,
  folder_id   text not null,
  file_id     text not null,
  version     text not null,
  asset_id    uuid references assets(id) on delete set null,
  seen_at     timestamptz not null default now(),
  primary key (project_id, file_id)
);
select app.enable_project_isolation('drive_seen');
