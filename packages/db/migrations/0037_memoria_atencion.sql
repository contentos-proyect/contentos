-- Aprendizaje propuesto y revisable, nunca entrenamiento ciego con texto de clientes.
alter table messaging_accounts add column learning_enabled boolean not null default false;
create table messaging_learning (
  id uuid primary key default app.uuid_generate_v7(),
  project_id uuid not null references projects(id) on delete cascade,
  account_id uuid not null,
  source text not null check(source in ('export','inbox')),
  digest text not null check(length(digest)=64),
  report jsonb not null check(octet_length(report::text)<=65536),
  state text not null default 'pending' check(state in ('pending','approved','rejected')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  unique(account_id,digest),
  unique(id,project_id,account_id),
  foreign key(account_id,project_id) references messaging_accounts(id,project_id) on delete cascade
);
select app.enable_project_isolation('messaging_learning');
create table messaging_style_revisions (
  id uuid primary key default app.uuid_generate_v7(),
  project_id uuid not null references projects(id) on delete cascade,
  account_id uuid not null,
  learning_id uuid not null,
  revision integer not null check(revision>0),
  memory jsonb not null check(octet_length(memory::text)<=65536),
  created_at timestamptz not null default now(),
  unique(account_id,revision),
  unique(learning_id),
  foreign key(learning_id,project_id,account_id) references messaging_learning(id,project_id,account_id) on delete cascade
);
select app.enable_project_isolation('messaging_style_revisions');
create index messaging_style_recent on messaging_style_revisions(account_id,revision desc);
do $$ declare rol text; begin
  foreach rol in array array['anon','authenticated'] loop
    if exists(select 1 from pg_roles where rolname=rol) then
      execute format('revoke all on messaging_learning,messaging_style_revisions from %I',rol);
    end if;
  end loop;
end $$;
