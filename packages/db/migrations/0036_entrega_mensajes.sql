alter table messaging_accounts add column last_webhook_at timestamptz;
alter table messaging_messages add column delivery_state text
  check(delivery_state in ('sent','delivered','read','failed'));
