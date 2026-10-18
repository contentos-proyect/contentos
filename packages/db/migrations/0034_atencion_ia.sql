-- Consentimiento separado: vincular WhatsApp no autoriza enviar chats a un modelo.
alter table messaging_accounts add column ai_allowed boolean not null default false;
alter table messaging_messages add column ai_attempted_at timestamptz;
alter table messaging_messages add column source text not null default 'manual'
  check(source in ('manual','faq','ai'));
create index messaging_ia_pending on messaging_messages(account_id,created_at desc)
  where direction='in' and ai_attempted_at is null;

-- Reanudar propuestas si el proceso posterior al webhook se interrumpe.
alter function app.reloj_hay_trabajo() rename to reloj_hay_trabajo_sin_atencion;
create function app.reloj_hay_trabajo() returns text language sql stable set search_path=public as $$
  select coalesce(app.reloj_hay_trabajo_sin_atencion(),case when exists(
    select 1 from messaging_messages m join messaging_threads t on t.id=m.thread_id
      join messaging_accounts a on a.id=m.account_id
    where a.status='verified' and a.mode<>'off' and not t.human_takeover
      and t.last_inbound_at>now()-interval '24 hours' and m.thread_version=t.version
      and ((m.direction='out' and m.state='draft' and m.source='faq' and a.mode='faq_auto'
        and (select count(*) from messaging_messages n where n.account_id=a.id and n.direction='out'
          and n.state in ('sending','sent','unknown','failed') and n.created_at>now()-interval '1 day')<20)
      or (a.ai_allowed and m.direction='in' and m.ai_attempted_at is null
        and exists(select 1 from messaging_faq f where f.account_id=a.id)
        and not exists(select 1 from messaging_messages d where d.thread_id=t.id and d.state='draft')
        and (select count(*) from messaging_messages n where n.account_id=a.id and n.ai_attempted_at>now()-interval '1 day')<10))
  ) then 'atención pendiente' end)
$$;
