-- Un borrador de FAQ no debe consumir despertares con el envío global apagado.
-- Sólo se guarda un booleano operativo, nunca credenciales ni mensajes.
create or replace function app.reloj_hay_trabajo() returns text language sql stable set search_path=public as $$
  select coalesce(app.reloj_hay_trabajo_sin_atencion(),case when exists(
    select 1 from messaging_messages m join messaging_threads t on t.id=m.thread_id
      join messaging_accounts a on a.id=m.account_id
    where a.status='verified' and a.mode<>'off' and not t.human_takeover
      and t.last_inbound_at>now()-interval '24 hours' and m.thread_version=t.version
      and ((m.direction='out' and m.state='draft' and m.source='faq' and a.mode='faq_auto'
        and exists(select 1 from system_heartbeat h where h.key='whatsapp_runtime'
          and h.at>now()-interval '1 day' and h.detail->>'enabled'='true')
        and (select count(*) from messaging_messages n where n.account_id=a.id and n.direction='out'
          and n.state in ('sending','sent','unknown','failed') and n.created_at>now()-interval '1 day')<20)
      or (a.ai_allowed and m.direction='in' and m.ai_attempted_at is null
        and exists(select 1 from messaging_faq f where f.account_id=a.id)
        and not exists(select 1 from messaging_messages d where d.thread_id=t.id and d.state='draft')
        and (select count(*) from messaging_messages n where n.account_id=a.id and n.ai_attempted_at>now()-interval '1 day')<10))
  ) then 'atención pendiente' end)
$$;
