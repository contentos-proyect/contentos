-- 0006 · Medios: activos, transcripciones y comprensión.
--
-- El orden de las tablas refleja el del pipeline y el del coste:
--   assets           → registro y sonda        (coste cero, solo FFmpeg)
--   transcripts      → transcripción           (capa gratuita de nube)
--   asset_analysis   → comprensión multimodal  (capa gratuita de nube)
--
-- Cada paso guarda lo suyo, así que un fallo en el tercero no obliga a repetir
-- los dos primeros: es la misma memoización que hace gratis la reanudación en
-- el motor de workflows.

create table if not exists assets (
  id           uuid primary key default app.uuid_generate_v7(),
  project_id   uuid not null references projects(id) on delete cascade,
  kind         text not null check (kind in ('video', 'audio', 'image', 'document')),
  origin       text not null default 'upload'
                 check (origin in ('upload', 'drive', 'generated', 'external')),
  path         text not null,
  filename     text,
  bytes        bigint,
  -- SHA-256 del contenido. Es la línea más rentable del esquema: transcribir y
  -- analizar es lo caro, y un re-sync que reprocese el mismo archivo es el
  -- error más fácil y más caro de cometer.
  checksum     bytea not null,
  duration_ms  int,
  width        int,
  height       int,
  fps          numeric(6, 3),
  has_audio    boolean not null default false,
  video_codec  text,
  audio_codec  text,
  -- Salida cruda de la sonda: escenas, silencios, sonoridad. Cuesta cero
  -- recalcularla, pero guardarla evita releer el archivo entero.
  probe        jsonb,
  status       text not null default 'registered'
                 check (status in ('registered', 'probing', 'ready', 'failed')),
  error        jsonb,
  created_at   timestamptz not null default now(),
  unique (project_id, checksum)
);
select app.enable_project_isolation('assets');
create index if not exists assets_recientes_idx on assets (project_id, created_at desc);

create table if not exists transcripts (
  id           uuid primary key default app.uuid_generate_v7(),
  project_id   uuid not null references projects(id) on delete cascade,
  asset_id     uuid not null references assets(id) on delete cascade,
  provider     text not null,
  model        text,
  language     text,
  text         text not null,
  -- [{fromMs, toMs, text, confidence, speaker}]. Sin tiempos no hay
  -- subtítulos ni clips, así que son obligatorios en la práctica.
  cues         jsonb not null default '[]'::jsonb,
  duration_ms  int,
  -- Se registra aunque sea cero: importa saber QUÉ trabajo se hizo, no solo
  -- lo que se facturó.
  cost_cents   numeric(10, 4) not null default 0,
  local        boolean not null default false,
  created_at   timestamptz not null default now(),
  unique (asset_id, provider)
);
select app.enable_project_isolation('transcripts');

create table if not exists asset_analysis (
  id            uuid primary key default app.uuid_generate_v7(),
  project_id    uuid not null references projects(id) on delete cascade,
  asset_id      uuid not null references assets(id) on delete cascade,
  provider      text not null,
  language      text,
  summary       text,
  topics        text[] not null default '{}',
  entities      jsonb not null default '[]'::jsonb,
  -- [{fromMs, toMs, label, why, score}] — los momentos que merecen un clip.
  moments       jsonb not null default '[]'::jsonb,
  -- Afirmaciones detectadas EN EL VÍDEO, para contrastarlas después contra la
  -- base de conocimiento del proyecto.
  claims        jsonb not null default '[]'::jsonb,
  suggested_broll text[] not null default '{}',
  cost_cents    numeric(10, 4) not null default 0,
  created_at    timestamptz not null default now(),
  unique (asset_id, provider)
);
select app.enable_project_isolation('asset_analysis');

-- Contraste de lo dicho en el vídeo contra lo investigado.
--
-- Tabla propia y no `contradictions`: aquí una de las dos partes no es otra
-- fuente, es el propio autor. La acción que sugiere es distinta — corregir el
-- guion, no decidir qué fuente vale.
create table if not exists asset_factchecks (
  id            uuid primary key default app.uuid_generate_v7(),
  project_id    uuid not null references projects(id) on delete cascade,
  asset_id      uuid not null references assets(id) on delete cascade,
  at_ms         int,
  claim_text    text not null,
  verdict       text not null default 'unverified'
                  check (verdict in ('supported', 'contradicted', 'unverified')),
  evidence      jsonb not null default '[]'::jsonb,
  note          text,
  created_at    timestamptz not null default now()
);
select app.enable_project_isolation('asset_factchecks');
create index if not exists factchecks_asset_idx on asset_factchecks (project_id, asset_id);
