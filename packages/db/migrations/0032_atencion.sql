-- Atención por negocio: ninguna memoria ni conversación se comparte entre números.
create table messaging_accounts (
  id uuid primary key default app.uuid_generate_v7(),
  project_id uuid not null references projects(id) on delete cascade,
  name text not null check(length(name) between 1 and 100),
  phone_number_id text not null unique check(phone_number_id ~ '^[0-9]{5,30}$'),
  instructions text not null default '' check(length(instructions)<=4000),
  mode text not null default 'off' check(mode in ('off','suggest','faq_auto')),
  status text not null default 'pending' check(status in ('pending','verified','disabled')),
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  unique(id,project_id)
);
select app.enable_project_isolation('messaging_accounts');
create table messaging_faq (
  id uuid primary key default app.uuid_generate_v7(),
  project_id uuid not null references projects(id) on delete cascade,
  account_id uuid not null,
  question text not null check(length(question) between 1 and 300),
  answer text not null check(length(answer) between 1 and 2000),
  approved_at timestamptz not null default now(),
  unique(account_id,question),
  foreign key(account_id,project_id) references messaging_accounts(id,project_id) on delete cascade
);
select app.enable_project_isolation('messaging_faq');
create table messaging_threads (
  id uuid primary key default app.uuid_generate_v7(),
  project_id uuid not null references projects(id) on delete cascade,
  account_id uuid not null,
  customer_id text not null check(customer_id ~ '^[0-9]{5,30}$'),
  human_takeover boolean not null default false,
  last_inbound_at timestamptz,
  version integer not null default 0,
  created_at timestamptz not null default now(),
  unique(account_id,customer_id),
  unique(id,project_id,account_id),
  foreign key(account_id,project_id) references messaging_accounts(id,project_id) on delete cascade
);
select app.enable_project_isolation('messaging_threads');
create table messaging_messages (
  id uuid primary key default app.uuid_generate_v7(),
  project_id uuid not null references projects(id) on delete cascade,
  account_id uuid not null,
  thread_id uuid not null,
  external_id text,
  direction text not null check(direction in ('in','out')),
  body text not null check(length(body)<=4000),
  state text not null check(state in ('received','draft','sending','sent','unknown','failed','superseded')),
  thread_version integer not null,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique(account_id,external_id),
  foreign key(thread_id,project_id,account_id) references messaging_threads(id,project_id,account_id) on delete cascade
);
select app.enable_project_isolation('messaging_messages');
create index messaging_thread_recent on messaging_messages(thread_id,created_at desc);
create index messaging_pending on messaging_messages(project_id,created_at desc) where state='draft';
-- Las tablas contienen conversaciones privadas; sin acceso desde PostgREST público.
do $$ declare rol text; begin
  foreach rol in array array['anon','authenticated'] loop
    if exists(select 1 from pg_roles where rolname=rol) then
      execute format('revoke all on messaging_accounts,messaging_faq,messaging_threads,messaging_messages from %I',rol);
    end if;
  end loop;
end $$;
