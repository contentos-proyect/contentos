# ContentOS — Modelo de datos

Postgres (Supabase), con `pgvector`, `pgmq`, `pg_cron`, `pg_net`.
Convención: todo en `snake_case`, claves `uuid v7` (ordenables por tiempo), timestamps `timestamptz` siempre en UTC.

---

## 1. Invariante fundamental

> **Toda tabla de dominio lleva `project_id NOT NULL`, y toda consulta de dominio pasa por RLS.**

Sin excepción. Las tablas que no lo cumplen son solo tres, y son de sistema: `projects`, `users`, `schema_migrations`.

## 2. Mapa

```mermaid
erDiagram
  projects ||--o{ project_config_revisions : versiona
  projects ||--o{ memory_entries : recuerda
  projects ||--o{ sources : vigila
  sources  ||--o{ raw_documents : produce
  raw_documents ||--o{ knowledge_items : destila
  knowledge_items ||--o{ claims : afirma
  claims ||--o{ contradictions : choca
  projects ||--o{ assets : posee
  assets ||--o{ transcripts : transcribe
  projects ||--o{ ideas : genera
  ideas ||--o{ content_pieces : materializa
  content_pieces ||--o{ scripts : guioniza
  content_pieces ||--o{ edls : monta
  edls ||--o{ renders : compila
  content_pieces ||--o{ publications : publica
  publications ||--o{ metrics_snapshots : mide
  metrics_snapshots ||--o{ learnings : enseña
  projects ||--o{ runs : ejecuta
  runs ||--o{ run_steps : compone
  runs ||--o{ cost_ledger : gasta
  projects ||--o{ approvals : pide
  projects ||--o{ credentials : guarda
  projects ||--o{ events : registra
```

## 3. Núcleo: proyectos y configuración

```sql
create table projects (
  id            uuid primary key default uuid_generate_v7(),
  slug          text not null unique,          -- 'ropa-infantil', 'real-madrid'
  name          text not null,
  status        text not null default 'active' -- active|paused|archived
                check (status in ('active','paused','archived')),
  created_at    timestamptz not null default now(),
  archived_at   timestamptz
);

-- Configuración versionada y append-only. NUNCA se hace UPDATE.
create table project_config_revisions (
  id          uuid primary key default uuid_generate_v7(),
  project_id  uuid not null references projects(id) on delete cascade,
  revision    int  not null,
  config      jsonb not null,        -- validado con Zod en la capa de aplicación
  reason      text,                  -- por qué cambió
  changed_by  text not null,         -- 'user:alberto' | 'agent:learning' | 'system'
  run_id      uuid,                  -- qué ejecución lo provocó (trazabilidad)
  created_at  timestamptz not null default now(),
  unique (project_id, revision)
);

create view project_config as
select distinct on (project_id) project_id, revision, config, created_at
from project_config_revisions order by project_id, revision desc;
```

**Por qué append-only:** el Learning Agent va a modificar configuración con el tiempo. Sin historial no hay forma de responder _"¿por qué este proyecto empezó a publicar a las 21:00?"_, ni de revertir un aprendizaje malo. El coste de almacenamiento es despreciable.

`config` contiene lo que hoy no merece columnas propias: identidad, tono, audiencia, objetivos, reglas, cadencias, niveles de autonomía por acción, límites de presupuesto. **Añadir un proyecto nuevo es insertar dos filas — nunca tocar código.**

## 4. Memoria del proyecto

```sql
create table memory_entries (
  id            uuid primary key default uuid_generate_v7(),
  project_id    uuid not null references projects(id) on delete cascade,
  kind          text not null,   -- identity|audience|rule|preference|product|lesson
  key           text not null,   -- 'tono_de_voz', 'no_usar_emojis'
  value         jsonb not null,
  confidence    numeric(3,2) not null default 1.0,
  valid_from    timestamptz not null default now(),
  valid_to      timestamptz,     -- NULL = vigente
  superseded_by uuid references memory_entries(id),
  origin        text not null,   -- 'user' | 'agent:learning' | 'inferred'
  run_id        uuid,
  created_at    timestamptz not null default now()
);
create index on memory_entries (project_id, kind, key) where valid_to is null;
```

Bitemporal ligero: `valid_from/valid_to` + `superseded_by` dan versionado y trazabilidad sin tabla de auditoría aparte. Lo vigente es `valid_to IS NULL`.

## 5. Investigación y conocimiento

```sql
create table sources (
  id             uuid primary key default uuid_generate_v7(),
  project_id     uuid not null references projects(id) on delete cascade,
  kind           text not null,     -- rss|web|search|social|api|drive|manual
  uri            text not null,
  label          text,
  trust_tier     smallint not null default 3,  -- 1 = alta confianza … 5 = dudosa
  enabled        boolean not null default true,

  -- Planificador adaptativo (ver ADR-0007)
  base_interval_s int not null default 900,
  backoff_level   smallint not null default 0,
  next_run_at     timestamptz not null default now(),
  last_fetch_at   timestamptz,
  last_etag       text,
  last_modified   text,
  last_fingerprint text,
  consecutive_empty int not null default 0,
  yield_rate      numeric(4,3) not null default 0.5,  -- media móvil de "trajo algo nuevo"

  created_at     timestamptz not null default now()
);
create index on sources (next_run_at) where enabled;
```

`next_run_at` es el corazón del ahorro: el planificador solo mira las fuentes que tocan, no todas.

```sql
create table raw_documents (
  id            uuid primary key default uuid_generate_v7(),
  project_id    uuid not null references projects(id) on delete cascade,
  source_id     uuid references sources(id) on delete set null,
  url           text,
  content_hash  bytea not null,        -- sha256 del cuerpo normalizado
  mime          text,
  storage_key   text,                  -- cuerpo grande → object storage
  http_status   int,
  published_at  timestamptz,           -- según la fuente
  observed_at   timestamptz not null default now(),  -- cuándo lo vimos
  unique (project_id, content_hash)    -- deduplicación exacta, por proyecto
);

create table knowledge_items (
  id              uuid primary key default uuid_generate_v7(),
  project_id      uuid not null references projects(id) on delete cascade,
  raw_document_id uuid references raw_documents(id) on delete cascade,
  title           text,
  summary         text,
  body            text,
  lang            text,
  embedding       vector(1536),
  topics          text[],
  entities        jsonb,
  relevance       numeric(3,2),
  confidence      numeric(3,2),
  claim_type      text not null check (claim_type in ('fact','opinion','inference','prediction')),
  published_at    timestamptz,
  observed_at     timestamptz not null default now(),
  expires_at      timestamptz,
  evidence_count  int not null default 1,
  search_tsv      tsvector generated always as (
                    to_tsvector('simple', coalesce(title,'') || ' ' || coalesce(summary,''))
                  ) stored
);
create index on knowledge_items using hnsw (embedding vector_cosine_ops);
create index on knowledge_items using gin (search_tsv);
create index on knowledge_items (project_id, observed_at desc);
```

**Búsqueda híbrida**: HNSW (semántica) + GIN (léxica), fusionadas con _reciprocal rank fusion_. Solo vectorial falla con nombres propios y cifras; solo léxica falla con paráfrasis. Juntas cubren la consulta _"¿qué encontraste sobre vacas?"_ de forma fiable.

```sql
create table claims (
  id                uuid primary key default uuid_generate_v7(),
  project_id        uuid not null references projects(id) on delete cascade,
  knowledge_item_id uuid not null references knowledge_items(id) on delete cascade,
  subject           text not null,
  predicate         text not null,
  object            text not null,
  claim_type        text not null,
  confidence        numeric(3,2) not null,
  valid_from        timestamptz,
  valid_to          timestamptz
);
create index on claims (project_id, subject, predicate) where valid_to is null;

create table contradictions (
  id          uuid primary key default uuid_generate_v7(),
  project_id  uuid not null references projects(id) on delete cascade,
  claim_a     uuid not null references claims(id) on delete cascade,
  claim_b     uuid not null references claims(id) on delete cascade,
  detected_at timestamptz not null default now(),
  status      text not null default 'open',  -- open|resolved|ignored
  resolution  text
);
```

Al ingerir, si `(subject, predicate)` ya existe vigente con `object` distinto → fila en `contradictions`. **No se sobrescribe.** El sistema no decide en silencio qué versión de la realidad es la buena.

`trends`, `ideas` y `topics` siguen el mismo patrón; se detallan al llegar a su fase.

## 6. Activos y producción

```sql
create table assets (
  id           uuid primary key default uuid_generate_v7(),
  project_id   uuid not null references projects(id) on delete cascade,
  kind         text not null,   -- video|image|audio|document
  origin       text not null,   -- drive|upload|generated|external
  -- Las TRES formas de llegar al contenido, por lo que cuesta cada una:
  path         text,            -- disco del proceso; muere con la invocación
  storage_key  text,            -- tabla `objects`, hasta 8 MB (ADR-0024)
  remote_uri   text,            -- 'drive:<fileId>@<version>' (ADR-0025)
  filename     text,
  bytes        bigint,
  checksum     bytea not null,
  duration_ms  int,
  width        int,
  height       int,
  status       text not null,   -- registered|probing|ready|failed
  meta         jsonb,
  created_at   timestamptz not null default now(),
  unique (project_id, checksum),  -- el mismo vídeo subido dos veces no se procesa dos veces
  constraint assets_tiene_contenido
    check (path is not null or storage_key is not null or remote_uri is not null)
);

create table transcripts (
  id          uuid primary key default uuid_generate_v7(),
  project_id  uuid not null references projects(id) on delete cascade,
  asset_id    uuid not null references assets(id) on delete cascade,
  lang        text,
  provider    text not null,
  text        text not null,
  segments    jsonb not null,   -- [{start_ms,end_ms,text,confidence,speaker}]
  words       jsonb,            -- timings por palabra → subtítulos karaoke
  cost_cents  numeric(10,4)
);
```

**`unique (project_id, checksum)` sobre `assets` es una de las líneas más rentables del esquema.** Transcribir y renderizar es lo caro; que un re-sync de Drive vuelva a procesar el mismo archivo es el error más fácil y más caro de cometer.

**`assets_tiene_contenido` es la invariante que impide el activo fantasma:** una fila con ficha, transcripción y análisis, y ningún sitio de donde sacar los bytes. Un activo siempre sabe dónde está su contenido, por uno de los tres caminos, y quien lo necesita los pide en ese orden —disco, almacén, remoto— porque ese es el orden de lo que cuestan.

`storage_key` apunta al almacén de objetos, y mientras no haya bucket ese almacén es una tabla más ([ADR-0024](ADR/0024-objetos-pequenos-en-postgres.md)):

```sql
create table objects (
  id          uuid primary key default uuid_generate_v7(),
  project_id  uuid not null references projects(id) on delete cascade,
  key         text not null,            -- 'imagenes/<sha256>.jpg': la clave ES el hash
  mime_type   text not null,
  body        bytea not null,
  bytes       int generated always as (octet_length(body)) stored,
  origin      text not null default 'generated',
  created_at  timestamptz not null default now(),
  unique (project_id, key),
  check (octet_length(body) between 1 and 8388608)   -- 8 MB: un vídeo NO cabe, a propósito
);
```

El techo de 8 MB es una barrera de diseño, no prudencia: impide que la base de datos se convierta en un almacén de vídeo por inercia. Y como la clave se deriva del contenido, un reintento del motor guarda los mismos bytes bajo la misma clave y no ocupa nada nuevo.

Lo que no cabe ahí entra por `remote_uri`, y las dos tablas que lo hacen posible son las carpetas vigiladas y lo ya visto ([ADR-0025](ADR/0025-material-donde-esta.md)):

```sql
create table drive_folders (
  id           uuid primary key default uuid_generate_v7(),
  project_id   uuid not null references projects(id) on delete cascade,
  folder_id    text not null,            -- el de Drive, el que sale en la URL
  folder_name  text not null,
  enabled      boolean not null default true,
  on_new       text not null             -- ignore|ingest|understand
                 check (on_new in ('ignore','ingest','understand')),
  page_token   text,                     -- sin usar, y a propósito: ver ADR-0025
  last_sync_at timestamptz,
  last_error   jsonb,                    -- {at, motivo}: lo enseña Conexiones
  unique (project_id, folder_id)
);

create table drive_seen (
  project_id  uuid not null references projects(id) on delete cascade,
  folder_id   text not null,
  file_id     text not null,
  version     text not null,             -- la de Drive: sube al editar sin cambiar el id
  asset_id    uuid,
  seen_at     timestamptz not null default now(),
  primary key (project_id, file_id)
);
```

`on_new` es lo que decide qué pasa con lo que aparece, y vive en la **carpeta**, no en el workflow: cambiar de «solo regístralo» a «procésalo entero» no toca código ni versiona nada. Y `drive_seen` guarda la versión, no solo el identificador, porque es la única forma de distinguir «ya lo tengo» de «lo editaron».

```sql
create table edls (                       -- el timeline declarativo, ver ADR-0006
  id                uuid primary key default uuid_generate_v7(),
  project_id        uuid not null references projects(id) on delete cascade,
  content_piece_id  uuid not null,
  aspect_ratio      text not null,        -- '9:16' | '1:1' | '16:9'
  spec              jsonb not null,       -- el timeline (validado con Zod)
  spec_hash         bytea not null,       -- para saltarse renders idénticos
  version           int not null default 1,
  created_at        timestamptz not null default now()
);

create table renders (
  id           uuid primary key default uuid_generate_v7(),
  project_id   uuid not null references projects(id) on delete cascade,
  edl_id       uuid not null references edls(id) on delete cascade,
  status       text not null default 'pending',
  storage_key  text,
  duration_ms  int,
  checkpoint   jsonb,          -- segmentos ya renderizados → reanudación
  cost_cents   numeric(10,4),
  error        text,
  created_at   timestamptz not null default now()
);
```

`spec_hash` + `checkpoint` son lo que convierte "si un render falla, no empezar de cero" de deseo en mecanismo.

## 7. Publicación y medición

```sql
create table social_accounts (
  id                  uuid primary key default uuid_generate_v7(),
  project_id          uuid not null references projects(id) on delete cascade,
  platform            text not null,   -- youtube|tiktok|instagram|facebook|x
  handle              text not null,   -- declarado por el usuario
  external_account_id text,            -- devuelto por la plataforma
  credential_id       uuid references credentials(id),
  scopes              text[],
  status              text not null default 'connected',
  verified_at         timestamptz,     -- última vez que handle coincidió con el token
  unique (project_id, platform, handle)
);

create table publications (
  id               uuid primary key default uuid_generate_v7(),
  project_id       uuid not null references projects(id) on delete cascade,
  content_piece_id uuid not null,
  account_id       uuid not null references social_accounts(id),
  platform         text not null,
  status           text not null default 'draft',
       -- draft|awaiting_approval|scheduled|publishing|published|failed|cancelled
  idempotency_key  text not null,
  external_id      text,
  permalink        text,
  scheduled_for    timestamptz,
  published_at     timestamptz,
  error            text,
  unique (project_id, idempotency_key)
);

create table metrics_snapshots (
  id             uuid primary key default uuid_generate_v7(),
  project_id     uuid not null references projects(id) on delete cascade,
  publication_id uuid not null references publications(id) on delete cascade,
  captured_at    timestamptz not null default now(),
  views bigint, likes bigint, comments bigint, shares bigint,
  watch_time_s   bigint,
  ctr            numeric(5,4),
  retention      jsonb,
  raw            jsonb
);
```

**`unique (project_id, idempotency_key)` en `publications`** es lo que impide la doble publicación cuando un reintento ocurre después de que la plataforma ya aceptó el post pero antes de que llegara su respuesta. Es el fallo clásico y el más embarazoso.

Snapshots en vez de contadores mutables: sin serie temporal no hay retención ni comparación _"hoy contra ayer"_.

## 8. Ejecución, coste y gobierno

```sql
create table runs (
  id               uuid primary key default uuid_generate_v7(),
  project_id       uuid not null references projects(id) on delete cascade,
  workflow_key     text not null,
  workflow_version int  not null,
  trigger          jsonb not null,   -- {type:'schedule'|'event'|'manual', ...}
  status           text not null default 'pending',
  priority         smallint not null default 5,
  idempotency_key  text,
  trace_id         text,
  cancel_requested boolean not null default false,
  started_at       timestamptz,
  finished_at      timestamptz,
  error            text,
  unique (project_id, idempotency_key)
);

create table run_steps (
  id           uuid primary key default uuid_generate_v7(),
  run_id       uuid not null references runs(id) on delete cascade,
  project_id   uuid not null,
  step_key     text not null,
  attempt      smallint not null default 0,
  status       text not null default 'pending',
     -- pending|ready|running|succeeded|failed|skipped|awaiting_approval|cancelled
  input        jsonb,
  output       jsonb,            -- persistido = memoización = reanudación
  error        jsonb,
  lease_until  timestamptz,      -- heartbeat; si vence, el reaper lo recupera
  started_at   timestamptz,
  finished_at  timestamptz,
  duration_ms  int,
  unique (run_id, step_key)
);
create index on run_steps (status, lease_until) where status = 'running';

create table cost_ledger (
  id          uuid primary key default uuid_generate_v7(),
  project_id  uuid not null references projects(id) on delete cascade,
  at          timestamptz not null default now(),
  run_id      uuid, step_id uuid, agent_key text,
  category    text not null,   -- llm|search|transcription|render|storage|api
  provider    text not null,
  model       text,
  units       numeric(14,4) not null,
  unit_type   text not null,   -- tokens_in|tokens_out|seconds|requests|gb_month
  cost_cents  numeric(12,6) not null,
  meta        jsonb
);
create index on cost_ledger (project_id, at desc);

create table budgets (
  project_id   uuid primary key references projects(id) on delete cascade,
  period       text not null default 'month',
  limit_cents  int not null,
  policy       jsonb not null   -- umbrales 80/90/100 y qué se pausa en cada uno
);

create table approvals (
  id          uuid primary key default uuid_generate_v7(),
  project_id  uuid not null references projects(id) on delete cascade,
  action      text not null,        -- 'publish' | 'delete' | 'spend' | ...
  capability  text not null,        -- READ|WRITE|PUBLISH|DELETE|FINANCIAL|ADMIN
  payload     jsonb not null,
  run_id      uuid, step_id uuid,
  status      text not null default 'pending',
  requested_at timestamptz not null default now(),
  expires_at  timestamptz,          -- una aprobación caducada NO se ejecuta
  decided_at  timestamptz,
  decided_by  text,
  reason      text
);

create table events (
  id           uuid primary key default uuid_generate_v7(),
  project_id   uuid not null references projects(id) on delete cascade,
  at           timestamptz not null default now(),
  kind         text not null,      -- research.found | render.failed | publish.done
  severity     text not null default 'info',
  actor        text not null,      -- 'agent:research' | 'user:alberto' | 'system'
  subject_type text, subject_id uuid,
  summary      text not null,      -- legible por humano; alimenta el timeline
  data         jsonb,
  run_id       uuid
);
create index on events (project_id, at desc);
```

`events` es la columna vertebral del **"Durante tu ausencia"**: el resumen no se calcula recorriendo diez tablas, se calcula agregando eventos entre `user.last_seen_at` y ahora. Barato y siempre correcto.

`expires_at` en `approvals` es deliberado: una aprobación de publicación de hace tres semanas ya no representa tu intención.

## 9. Credenciales

```sql
create table credentials (
  id           uuid primary key default uuid_generate_v7(),
  project_id   uuid not null references projects(id) on delete cascade,
  provider     text not null,
  label        text not null,
  ciphertext   bytea not null,   -- AES-256-GCM
  nonce        bytea not null,
  key_version  smallint not null,
  scopes       text[],
  expires_at   timestamptz,
  rotated_at   timestamptz,
  unique (project_id, provider, label)
);
```

Nunca en claro, nunca en el repositorio, nunca en logs. Detalle en [SECURITY.md](SECURITY.md) §3.

## 10. RLS: cómo se aplica de verdad

```sql
create or replace function app.current_project_id() returns uuid
language sql stable as $$
  select nullif(current_setting('app.project_id', true), '')::uuid
$$;

alter table knowledge_items enable row level security;
alter table knowledge_items force row level security;   -- ni el dueño se libra

create policy project_isolation on knowledge_items
  for all
  using      (project_id = app.current_project_id())
  with check (project_id = app.current_project_id());
```

Tres detalles que hacen que esto funcione y no sea decorativo:

1. **`FORCE ROW LEVEL SECURITY`.** Sin él, el propietario de la tabla se salta la política y la protección es cosmética.
2. **La app se conecta con `app_worker`**, un rol _sin_ `BYPASSRLS`. La `service_role` de Supabase se reserva para migraciones y tareas de plataforma, jamás para el tráfico de agentes.
3. **`SET LOCAL`, no `SET`.** Con el pooler en modo transacción, la conexión se recicla entre peticiones. `SET LOCAL` muere con la transacción; `SET` se quedaría pegado y filtraría el proyecto anterior al siguiente job.

> El punto 3 es exactamente el tipo de detalle que ya te costó una caída en DinerControl con el pooler en modo sesión. Aquí el modo transacción es obligatorio, y el diseño lo asume desde el principio.

Si `app.project_id` no está puesto, `current_project_id()` devuelve `NULL` y toda comparación da `NULL` → **cero filas**. El fallo por olvido es "no veo nada", nunca "lo veo todo".

## 11. Extensiones requeridas

| Extensión  | Para qué                                           |
| ---------- | -------------------------------------------------- |
| `pgvector` | Embeddings y búsqueda semántica                    |
| `pgmq`     | Colas transaccionales con visibility timeout y DLQ |
| `pg_cron`  | El latido del sistema (cada minuto)                |
| `pg_net`   | Llamada HTTP asíncrona desde el cron al worker     |
| `pgcrypto` | Hashes y aleatoriedad                              |

## 12. Migraciones

Prisma para el cliente tipado y Supabase CLI para las migraciones SQL — el mismo reparto que ya usas en DinerControl, porque RLS, políticas y extensiones se expresan mucho mejor en SQL plano que en un DSL. **Base de datos propia, en un proyecto Supabase distinto.** Ver [ADR-0001](ADR/0001-aislamiento-dinercontrol.md).
