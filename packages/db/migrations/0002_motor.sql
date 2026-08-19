-- 0002 · Motor de ejecución: workflows, runs, pasos, cola, programación,
--        eventos, coste, presupuesto y aprobaciones.
--
-- La cola es una tabla propia con FOR UPDATE SKIP LOCKED en lugar de pgmq
-- (ADR-0015): funciona en cualquier Postgres, incluido PGlite, y encolar
-- ocurre en el mismo commit que el estado del paso.

-- ---------------------------------------------------------------------------
-- Definiciones de workflow. Son DATOS: cambiar el pipeline de un proyecto no
-- requiere desplegar.
-- ---------------------------------------------------------------------------
create table if not exists workflows (
  id          uuid primary key default app.uuid_generate_v7(),
  -- NULL = workflow global disponible para todos los proyectos
  project_id  uuid references projects(id) on delete cascade,
  key         text not null,
  version     int  not null,
  spec        jsonb not null,
  enabled     boolean not null default true,
  created_at  timestamptz not null default now()
);
create unique index if not exists workflows_key_version_idx
  on workflows (coalesce(project_id, '00000000-0000-0000-0000-000000000000'::uuid), key, version);

-- Única tabla del esquema con filas globales: un proyecto ve las suyas y las
-- compartidas, pero solo puede escribir las suyas.
select app.enable_project_isolation_with_globals('workflows');

-- ---------------------------------------------------------------------------
-- Ejecuciones
-- ---------------------------------------------------------------------------
create table if not exists runs (
  id               uuid primary key default app.uuid_generate_v7(),
  project_id       uuid not null references projects(id) on delete cascade,
  workflow_key     text not null,
  workflow_version int  not null,
  spec             jsonb not null,          -- copia del spec: un run se reproduce igual
  trigger          jsonb not null default '{}'::jsonb,
  status           text not null default 'pending',
  priority         smallint not null default 5,
  idempotency_key  text,
  trace_id         text,
  cancel_requested boolean not null default false,
  started_at       timestamptz,
  finished_at      timestamptz,
  error            jsonb,
  created_at       timestamptz not null default now()
);
select app.enable_project_isolation('runs');
create unique index if not exists runs_idempotency_idx
  on runs (project_id, idempotency_key) where idempotency_key is not null;
create index if not exists runs_open_idx
  on runs (project_id, status) where status in ('pending', 'running', 'awaiting_approval');

-- Copiar el spec en el run es deliberado: si alguien edita el workflow a mitad
-- de una ejecución, esa ejecución sigue con el grafo con el que empezó.

-- ---------------------------------------------------------------------------
-- Pasos. `output` persistido es lo que hace que la reanudación salga gratis:
-- relanzar un run salta lo ya completado y reutiliza su salida.
-- ---------------------------------------------------------------------------
create table if not exists run_steps (
  id           uuid primary key default app.uuid_generate_v7(),
  run_id       uuid not null references runs(id) on delete cascade,
  project_id   uuid not null references projects(id) on delete cascade,
  step_key     text not null,
  uses         text not null,
  attempt      smallint not null default 0,
  max_attempts smallint not null default 3,
  status       text not null default 'pending',
  lane         text not null default 'inline',
  priority     smallint not null default 5,
  input        jsonb,
  output       jsonb,
  error        jsonb,
  lease_until  timestamptz,
  locked_by    text,
  started_at   timestamptz,
  finished_at  timestamptz,
  duration_ms  int,
  created_at   timestamptz not null default now(),
  unique (run_id, step_key)
);
select app.enable_project_isolation('run_steps');
create index if not exists run_steps_reaper_idx
  on run_steps (lease_until) where status = 'running';
create index if not exists run_steps_run_idx on run_steps (run_id, status);

-- ---------------------------------------------------------------------------
-- Cola de trabajos
-- ---------------------------------------------------------------------------
create table if not exists jobs (
  id              uuid primary key default app.uuid_generate_v7(),
  project_id      uuid not null references projects(id) on delete cascade,
  queue           text not null default 'inline',
  priority        smallint not null default 5,
  payload         jsonb not null,
  state           text not null default 'ready'
                    check (state in ('ready', 'running', 'done', 'failed', 'dead')),
  attempts        smallint not null default 0,
  max_attempts    smallint not null default 3,
  run_after       timestamptz not null default now(),
  lease_until     timestamptz,
  locked_by       text,
  last_error      jsonb,
  idempotency_key text,
  created_at      timestamptz not null default now(),
  finished_at     timestamptz
);
select app.enable_project_isolation('jobs');
-- El índice parcial es lo que mantiene barata la consulta de reclamación
-- aunque la tabla acumule millones de trabajos terminados.
create index if not exists jobs_claim_idx
  on jobs (queue, priority, run_after) where state = 'ready';
create index if not exists jobs_running_idx on jobs (lease_until) where state = 'running';
create unique index if not exists jobs_idempotency_idx
  on jobs (project_id, idempotency_key) where idempotency_key is not null;

-- Cola de mensajes muertos: lo que agotó reintentos, para revisión.
create table if not exists dead_letters (
  id          uuid primary key default app.uuid_generate_v7(),
  project_id  uuid not null references projects(id) on delete cascade,
  job_id      uuid,
  queue       text not null,
  payload     jsonb not null,
  error       jsonb,
  attempts    smallint not null,
  created_at  timestamptz not null default now()
);
select app.enable_project_isolation('dead_letters');

-- ---------------------------------------------------------------------------
-- Programación. `next_run_at` es lo que permite que el tick mire solo lo que
-- toca en vez de recorrerlo todo.
-- ---------------------------------------------------------------------------
create table if not exists schedules (
  id            uuid primary key default app.uuid_generate_v7(),
  project_id    uuid not null references projects(id) on delete cascade,
  key           text not null,
  workflow_key  text not null,
  interval_s    int  not null,
  jitter_s      int  not null default 0,
  priority      smallint not null default 5,
  payload       jsonb not null default '{}'::jsonb,
  enabled       boolean not null default true,
  next_run_at   timestamptz not null default now(),
  last_run_at   timestamptz,
  created_at    timestamptz not null default now(),
  unique (project_id, key)
);
select app.enable_project_isolation('schedules');
create index if not exists schedules_due_idx on schedules (next_run_at) where enabled;

-- ---------------------------------------------------------------------------
-- Eventos: la columna vertebral del "Durante tu ausencia". El resumen se
-- calcula agregando esta tabla, no recorriendo otras diez.
-- ---------------------------------------------------------------------------
create table if not exists events (
  id           uuid primary key default app.uuid_generate_v7(),
  project_id   uuid not null references projects(id) on delete cascade,
  at           timestamptz not null default now(),
  kind         text not null,
  severity     text not null default 'info' check (severity in ('debug','info','warn','error')),
  actor        text not null,
  subject_type text,
  subject_id   uuid,
  summary      text not null,
  data         jsonb,
  run_id       uuid
);
select app.enable_project_isolation('events');
create index if not exists events_timeline_idx on events (project_id, at desc);
create index if not exists events_severity_idx on events (project_id, severity, at desc);

-- ---------------------------------------------------------------------------
-- Coste y presupuesto
-- ---------------------------------------------------------------------------
create table if not exists cost_ledger (
  id          uuid primary key default app.uuid_generate_v7(),
  project_id  uuid not null references projects(id) on delete cascade,
  at          timestamptz not null default now(),
  run_id      uuid,
  step_id     uuid,
  agent_key   text,
  category    text not null,   -- llm | search | transcription | render | storage | api
  provider    text not null,
  model       text,
  units       numeric(14,4) not null default 0,
  unit_type   text not null,   -- tokens_in | tokens_out | seconds | requests | gb_month
  cost_cents  numeric(12,6) not null default 0,
  free        boolean not null default false,
  meta        jsonb
);
select app.enable_project_isolation('cost_ledger');
create index if not exists cost_ledger_period_idx on cost_ledger (project_id, at desc);

create table if not exists budgets (
  project_id   uuid primary key references projects(id) on delete cascade,
  period       text not null default 'month',
  limit_cents  int not null default 0,
  policy       jsonb not null default '{}'::jsonb,
  updated_at   timestamptz not null default now()
);
select app.enable_project_isolation('budgets');

-- ---------------------------------------------------------------------------
-- Aprobaciones. Caducan a propósito: una autorización de hace tres semanas
-- ya no representa la intención de hoy.
-- ---------------------------------------------------------------------------
create table if not exists approvals (
  id           uuid primary key default app.uuid_generate_v7(),
  project_id   uuid not null references projects(id) on delete cascade,
  action       text not null,
  capability   text not null,
  payload      jsonb not null default '{}'::jsonb,
  reason       text,
  run_id       uuid,
  step_id      uuid,
  status       text not null default 'pending'
                 check (status in ('pending', 'approved', 'rejected', 'expired')),
  requested_at timestamptz not null default now(),
  expires_at   timestamptz,
  decided_at   timestamptz,
  decided_by   text,
  decision_note text
);
select app.enable_project_isolation('approvals');
create index if not exists approvals_pending_idx
  on approvals (project_id, requested_at desc) where status = 'pending';

-- ---------------------------------------------------------------------------
-- Salud de integraciones: el sistema sigue funcionando con una caída,
-- marcándola, en vez de fallar entero.
-- ---------------------------------------------------------------------------
create table if not exists integration_health (
  id                   uuid primary key default app.uuid_generate_v7(),
  project_id           uuid not null references projects(id) on delete cascade,
  provider             text not null,
  status               text not null default 'ok',  -- ok | degraded | needs_auth | down
  last_ok_at           timestamptz,
  last_error           jsonb,
  consecutive_failures int not null default 0,
  updated_at           timestamptz not null default now(),
  unique (project_id, provider)
);
select app.enable_project_isolation('integration_health');

-- ---------------------------------------------------------------------------
-- Credenciales cifradas (ADR-0008). El texto en claro NUNCA toca esta tabla.
-- ---------------------------------------------------------------------------
create table if not exists credentials (
  id           uuid primary key default app.uuid_generate_v7(),
  project_id   uuid not null references projects(id) on delete cascade,
  provider     text not null,
  label        text not null default 'default',
  ciphertext   bytea not null,
  nonce        bytea not null,
  key_version  smallint not null default 1,
  scopes       text[],
  expires_at   timestamptz,
  rotated_at   timestamptz,
  created_at   timestamptz not null default now(),
  unique (project_id, provider, label)
);
select app.enable_project_isolation('credentials');
