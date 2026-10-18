alter table channels add constraint channels_id_project_unique unique(id,project_id);
create table channel_post_history (
  id uuid primary key default app.uuid_generate_v7(),
  project_id uuid not null references projects(id) on delete cascade,
  channel_id uuid not null,
  external_id text not null check(length(external_id) between 1 and 300),
  title text not null check(length(title)<=150),
  caption text not null default '' check(length(caption)<=5000),
  permalink text not null,
  posted_at timestamptz not null,
  imported_at timestamptz not null default now(),
  unique(project_id,channel_id,external_id),
  foreign key(channel_id,project_id) references channels(id,project_id) on delete cascade
);
select app.enable_project_isolation('channel_post_history');
create index channel_post_recent on channel_post_history(project_id,posted_at desc);
do $$ declare rol text; begin
  foreach rol in array array['anon','authenticated'] loop
    if exists(select 1 from pg_roles where rolname=rol) then
      execute format('revoke all on channel_post_history from %I',rol);
    end if;
  end loop;
end $$;
