-- 0007 · Contenido: ideas, guiones y textos por plataforma.
--
-- Cierra el camino que va de lo investigado a algo publicable. Tres tablas
-- porque son tres decisiones distintas y con vidas distintas: una idea puede
-- descartarse sin haber escrito nada, un guion puede reescribirse sin cambiar
-- la idea, y el texto de cada plataforma cambia sin tocar el guion.
--
-- Lo que sostiene todo el diseño es `evidence`: cada idea y cada afirmación de
-- un guion apunta a `knowledge_items` de ESTE proyecto. Sin eso el sistema
-- inventaría con la misma soltura con la que investiga, y no habría forma de
-- distinguir un dato de una alucinación al leer el guion.

create table if not exists content_ideas (
  id           uuid primary key default app.uuid_generate_v7(),
  project_id   uuid not null references projects(id) on delete cascade,
  title        text not null,
  angle        text,
  rationale    text,
  format       text not null default 'short'
                 check (format in ('short', 'long', 'carousel', 'post')),
  topics       text[] not null default '{}',
  -- Hallazgos que sostienen la idea. Se comprueba que TODOS resuelven dentro
  -- del proyecto antes de guardar: un id que no resuelve es indistinguible de
  -- una fuga entre proyectos, y las dos cosas se bloquean igual.
  evidence     uuid[] not null default '{}',
  score        numeric(3, 2),
  status       text not null default 'proposed'
                 check (status in ('proposed', 'approved', 'rejected', 'used')),
  run_id       uuid,
  created_at   timestamptz not null default now()
);
select app.enable_project_isolation('content_ideas');
create index if not exists ideas_recientes_idx on content_ideas (project_id, created_at desc);
create index if not exists ideas_estado_idx on content_ideas (project_id, status);

create table if not exists scripts (
  id           uuid primary key default app.uuid_generate_v7(),
  project_id   uuid not null references projects(id) on delete cascade,
  idea_id      uuid references content_ideas(id) on delete set null,
  lang         text not null default 'es',
  hook         text not null,
  -- [{heading, text, atS}] — el cuerpo por secciones, no un bloque de texto.
  -- Así el planificador de vídeo puede mapear secciones a escenas sin volver a
  -- pedirle nada a un modelo.
  sections     jsonb not null default '[]'::jsonb,
  cta          text,
  duration_s   int,
  -- [{text, knowledgeItemId}] — cada afirmación factual con su respaldo.
  citations    jsonb not null default '[]'::jsonb,
  status       text not null default 'draft'
                 check (status in ('draft', 'approved', 'rejected', 'used')),
  run_id       uuid,
  created_at   timestamptz not null default now()
);
select app.enable_project_isolation('scripts');
create index if not exists scripts_recientes_idx on scripts (project_id, created_at desc);

create table if not exists social_copy (
  id           uuid primary key default app.uuid_generate_v7(),
  project_id   uuid not null references projects(id) on delete cascade,
  script_id    uuid not null references scripts(id) on delete cascade,
  platform     text not null
                 check (platform in ('youtube', 'instagram', 'tiktok', 'facebook', 'x', 'blog')),
  title        text,
  description  text,
  hashtags     text[] not null default '{}',
  created_at   timestamptz not null default now(),
  unique (script_id, platform)
);
select app.enable_project_isolation('social_copy');
