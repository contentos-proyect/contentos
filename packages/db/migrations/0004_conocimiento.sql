-- 0004 · Investigación y base de conocimiento.
--
-- El objetivo no es acumular texto: es poder responder "¿qué encontraste sobre
-- vacas en las últimas 10 horas?" con citas reales, y distinguir un hecho de
-- una opinión, de una inferencia y de una predicción.

create extension if not exists vector;

-- ---------------------------------------------------------------------------
-- Fuentes. `next_run_at` es el corazón del ahorro: el planificador solo mira
-- las que tocan, no todas (ADR-0007).
-- ---------------------------------------------------------------------------
create table if not exists sources (
  id           uuid primary key default app.uuid_generate_v7(),
  project_id   uuid not null references projects(id) on delete cascade,
  kind         text not null check (kind in ('rss', 'web', 'search', 'api', 'manual')),
  uri          text not null,
  label        text,
  -- 1 = alta confianza … 5 = dudosa. Limita cuánto puede crecer el backoff:
  -- una fuente de confianza no se deja de mirar por muchos silencios seguidos.
  trust_tier   smallint not null default 3 check (trust_tier between 1 and 5),
  enabled      boolean not null default true,

  base_interval_s   int not null default 900,
  backoff_level     smallint not null default 0,
  next_run_at       timestamptz not null default now(),
  last_fetch_at     timestamptz,
  last_etag         text,
  last_modified     text,
  consecutive_empty int not null default 0,
  fetch_count       int not null default 0,
  yield_count       int not null default 0,

  last_error   jsonb,
  created_at   timestamptz not null default now(),
  unique (project_id, uri)
);
select app.enable_project_isolation('sources');
create index if not exists sources_due_idx on sources (next_run_at) where enabled;

-- ---------------------------------------------------------------------------
-- Documentos crudos. La deduplicación exacta vive aquí y cuesta cero LLM.
-- ---------------------------------------------------------------------------
create table if not exists raw_documents (
  id           uuid primary key default app.uuid_generate_v7(),
  project_id   uuid not null references projects(id) on delete cascade,
  source_id    uuid references sources(id) on delete set null,
  url          text,
  title        text,
  content      text,
  content_hash bytea not null,
  mime         text,
  http_status  int,
  -- Fecha que declara la fuente y fecha en que lo vimos. NUNCA se confunden:
  -- tratar información antigua como actual es el fallo clásico.
  published_at timestamptz,
  observed_at  timestamptz not null default now(),
  unique (project_id, content_hash)
);
select app.enable_project_isolation('raw_documents');
create index if not exists raw_documents_recent_idx on raw_documents (project_id, observed_at desc);

-- ---------------------------------------------------------------------------
-- Conocimiento destilado
-- ---------------------------------------------------------------------------
create table if not exists knowledge_items (
  id              uuid primary key default app.uuid_generate_v7(),
  project_id      uuid not null references projects(id) on delete cascade,
  raw_document_id uuid references raw_documents(id) on delete cascade,
  source_id       uuid references sources(id) on delete set null,
  url             text,
  title           text not null,
  summary         text,
  body            text,
  lang            text,
  embedding       vector(768),
  topics          text[] not null default '{}',
  entities        jsonb,
  relevance       numeric(3, 2),
  confidence      numeric(3, 2),
  claim_type      text not null default 'fact'
                    check (claim_type in ('fact', 'opinion', 'inference', 'prediction')),
  source_tier     smallint not null default 3,
  published_at    timestamptz,
  observed_at     timestamptz not null default now(),
  expires_at      timestamptz,
  -- Sube cuando varias fuentes cuentan lo mismo. Lo repetido refuerza, no duplica.
  evidence_count  int not null default 1,
  -- 'raw' = sin enriquecer por LLM todavía. El sistema es útil igual.
  enrichment      text not null default 'raw' check (enrichment in ('raw', 'llm', 'manual')),
  search_tsv      tsvector generated always as (
                    to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(summary, ''))
                  ) stored
);
select app.enable_project_isolation('knowledge_items');
create index if not exists knowledge_recent_idx on knowledge_items (project_id, observed_at desc);
create index if not exists knowledge_tsv_idx on knowledge_items using gin (search_tsv);
create index if not exists knowledge_topics_idx on knowledge_items using gin (topics);

-- El índice vectorial se crea aparte: con la tabla vacía no aporta y en algunos
-- entornos HNSW necesita configuración. Se añadirá cuando haya volumen.

-- ---------------------------------------------------------------------------
-- Afirmaciones y contradicciones.
--
-- Descomponer en (sujeto, predicado, objeto) es lo que permite detectar que
-- algo nuevo choca con algo vigente. Sin esto, la base de conocimiento
-- sobrescribe la realidad en silencio y nadie se entera.
-- ---------------------------------------------------------------------------
create table if not exists claims (
  id                uuid primary key default app.uuid_generate_v7(),
  project_id        uuid not null references projects(id) on delete cascade,
  knowledge_item_id uuid not null references knowledge_items(id) on delete cascade,
  subject           text not null,
  predicate         text not null,
  object            text not null,
  claim_type        text not null default 'fact',
  confidence        numeric(3, 2) not null default 0.5,
  valid_from        timestamptz not null default now(),
  valid_to          timestamptz
);
select app.enable_project_isolation('claims');
create index if not exists claims_vigentes_idx
  on claims (project_id, subject, predicate) where valid_to is null;

create table if not exists contradictions (
  id          uuid primary key default app.uuid_generate_v7(),
  project_id  uuid not null references projects(id) on delete cascade,
  claim_a     uuid not null references claims(id) on delete cascade,
  claim_b     uuid not null references claims(id) on delete cascade,
  detected_at timestamptz not null default now(),
  status      text not null default 'open' check (status in ('open', 'resolved', 'ignored')),
  resolution  text,
  unique (project_id, claim_a, claim_b)
);
select app.enable_project_isolation('contradictions');

-- ---------------------------------------------------------------------------
-- Uso de proveedores gratuitos.
--
-- Las cuotas gratuitas se cuentan por día y por proveedor, no por proyecto:
-- la cuota es de la clave, no de la marca. Por eso esta tabla es de SISTEMA.
-- Sin este recuento, el router quemaría la cuota del primer proveedor y se
-- llevaría un 429 en cada petición del resto del día.
-- ---------------------------------------------------------------------------
create table if not exists provider_usage (
  provider     text not null,
  day          date not null,
  requests     int not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  errors       int not null default 0,
  last_error   text,
  primary key (provider, day)
);
