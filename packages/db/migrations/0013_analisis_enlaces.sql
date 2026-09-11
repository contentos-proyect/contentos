-- Análisis de enlaces: pegar una URL (competencia, cuenta propia o referencia)
-- y que el sistema la mire y la evalúe.
--
-- Se guarda lo que se leyó ADEMÁS de la conclusión. Sin lo leído no hay forma
-- de saber si el análisis falló por el modelo o porque la página no enseñaba
-- nada (Instagram sin sesión, por ejemplo, solo da cifras y descripción).

create table if not exists link_analyses (
  id               uuid primary key default app.uuid_generate_v7(),
  project_id       uuid not null references projects(id) on delete cascade,
  url              text not null,
  purpose          text not null default 'referencia'
                     check (purpose in ('competencia', 'propia', 'referencia')),
  platform         text,
  -- Lo que se pudo leer: título, descripción, texto visible, y lo que pegó el usuario.
  fetched          jsonb not null default '{}'::jsonb,
  notes            text,
  -- {resumen, puntuacion, fortalezas[], debilidades[], ganchos[], formatos[], tono, copiar[], evitar[], ideas[]}
  analysis         jsonb,
  status           text not null default 'done'
                     check (status in ('done', 'failed')),
  error            text,
  -- El hallazgo que alimenta a la generación de contenido.
  knowledge_item_id uuid references knowledge_items(id) on delete set null,
  created_at       timestamptz not null default now()
);
select app.enable_project_isolation('link_analyses');
create index if not exists link_analyses_recientes_idx on link_analyses (project_id, created_at desc);
