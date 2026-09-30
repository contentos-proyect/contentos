-- 0029 · La bandeja de comentarios.
--
-- Lo que la gente escribe debajo de lo publicado, en un solo sitio: se lee de
-- cada red, un modelo lo clasifica y propone una respuesta, y la respuesta sale
-- solo cuando una persona la aprueba (web o Telegram). El texto de un
-- comentario lo escribe CUALQUIERA: por eso la respuesta nunca sale sola
-- (ADR-0009, origen 'untrusted').
--
-- Una fila por comentario y red. La marca única es la de la plataforma, así
-- que leer dos veces el mismo comentario no lo duplica.
--
-- Estados:
--   nuevo      recién leído, aún sin respuesta propuesta
--   propuesto  hay respuesta sugerida y una aprobación esperando
--   enviando   se está mandando (marca ANTES de tocar la red: si el proceso
--              muere a mitad, nunca se vuelve a mandar sin que alguien mire)
--   respondido la respuesta salió (o alguien contestó desde la propia red)
--   ensayo     aprobada, pero el sistema está en modo ensayo: no salió nada
--   ignorado   spam, antiguo, o alguien decidió no contestar
--   fallido    la red no aceptó la respuesta; `error` dice por qué

create table if not exists comments (
  id                 uuid primary key default app.uuid_generate_v7(),
  project_id         uuid not null references projects(id) on delete cascade,
  channel_id         uuid references channels(id) on delete set null,
  platform           text not null check (platform in ('youtube', 'instagram', 'facebook')),
  external_id        text not null,
  -- A qué id hay que contestar en la plataforma. Hoy coincide con
  -- `external_id` en las tres redes; va aparte porque no tiene por qué.
  reply_to           text not null,
  -- El vídeo o la publicación de debajo, en la plataforma.
  media_id           text,
  author             text,
  author_id          text,
  body               text not null,
  published_at       timestamptz,
  like_count         int not null default 0,
  kind               text check (kind in ('pregunta', 'elogio', 'queja', 'spam', 'otro')),
  status             text not null default 'nuevo'
                       check (status in ('nuevo', 'propuesto', 'enviando', 'respondido',
                                         'ensayo', 'ignorado', 'fallido')),
  suggested_reply    text,
  -- Lo que se mandó (o se iba a mandar): la sugerencia, o lo que la persona
  -- escribió encima.
  reply_text         text,
  reply_external_id  text,
  replied_at         timestamptz,
  replied_by         text,
  -- La ejecución que espera el permiso para contestar.
  run_id             uuid,
  error              jsonb,
  created_at         timestamptz not null default now(),
  unique (project_id, platform, external_id)
);

create index if not exists comments_bandeja_idx
  on comments (project_id, status, published_at desc);
create index if not exists comments_run_idx on comments (run_id) where run_id is not null;

select app.enable_project_isolation('comments');
