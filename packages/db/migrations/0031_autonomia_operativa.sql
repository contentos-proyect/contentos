-- Referencias privadas a R2; los objetos pequeños existentes conservan sus bytes.
alter table objects alter column body drop not null;
alter table objects add column if not exists external_key text;
alter table objects add column if not exists external_bytes bigint;
alter table objects drop constraint if exists objects_tamano_razonable;
alter table objects add constraint objects_almacen_consistente check (
  (body is not null and octet_length(body) between 1 and 8388608 and external_key is null and external_bytes is null)
  or (body is null and external_key is not null and length(external_key)>0 and external_bytes is not null and external_bytes between 1 and 536870912)
);
alter table jobs add column if not exists recovery_count smallint not null default 0;
alter table jobs add column if not exists recovered_at timestamptz;
alter table dead_letters add column if not exists resolved_at timestamptz;
create table if not exists trend_snapshots (
  id uuid primary key default app.uuid_generate_v7(),
  project_id uuid not null references projects(id) on delete cascade,
  provider text not null,
  external_id text not null,
  title text not null,
  url text not null,
  views bigint not null check (views >= 0),
  likes bigint check (likes >= 0),
  observed_at timestamptz not null default now()
);
select app.enable_project_isolation('trend_snapshots');
create index if not exists trend_recent_idx on trend_snapshots(project_id, provider, external_id, observed_at desc);
