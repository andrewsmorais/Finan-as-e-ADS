alter table public.transactions add column source_details jsonb;
alter table public.cards add column bill_due_on date;

-- A complete item snapshot is committed as one transaction by the server.
create or replace function public.sync_pluggy_item(
  owner_id uuid, item_id uuid, label text, started_at timestamptz, accounts jsonb
) returns void language plpgsql security invoker set search_path = '' as $$
declare
  connection_key uuid;
  previous_sync timestamptz;
  account_key uuid;
  card_key uuid;
  a jsonb;
  observed timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 0));
  select c.id, c.last_synced_at into connection_key, previous_sync
    from public.financial_connections c
    where c.user_id = owner_id and c.provider = 'pluggy' and c.external_item_id = item_id::text;
  if previous_sync >= started_at then
    raise exception 'newer_sync' using errcode = 'P1001';
  end if;
  if connection_key is null and (select count(*) from public.financial_connections c
      where c.user_id = owner_id and c.provider = 'pluggy' and c.status <> 'revoked') >= 5 then
    raise exception 'connection_limit' using errcode = 'P1002';
  end if;
  insert into public.financial_connections as c
    (user_id, provider, external_item_id, display_name, status, last_synced_at)
    values (owner_id, 'pluggy', item_id::text, label, 'active', started_at)
    on conflict (provider, external_item_id) do update set
      display_name = excluded.display_name, status = 'active', last_synced_at = excluded.last_synced_at
    where c.user_id = excluded.user_id returning id into connection_key;
  if connection_key is null then raise exception 'unavailable'; end if;

  for a in select value from jsonb_array_elements(accounts) loop
    observed := (a->>'observedAt')::timestamptz;
    insert into public.financial_accounts
      (user_id, connection_id, external_id, name, account_type, balance_kind, currency, current_balance)
      values (owner_id, connection_key, a->>'id', a->>'name', a->>'type', a->>'kind', a->>'currency', (a->>'balance')::numeric)
      on conflict (user_id, connection_id, external_id) do update set
        name = excluded.name, account_type = excluded.account_type, balance_kind = excluded.balance_kind,
        currency = excluded.currency, current_balance = excluded.current_balance, available_balance = null
      returning id into account_key;
    if a->>'balance' is not null then
      insert into public.balance_history (user_id, account_id, balance_date, observed_at, kind, current_balance)
        values (owner_id, account_key, (observed at time zone 'America/Sao_Paulo')::date, observed,
                'observation', (a->>'balance')::numeric)
        on conflict (user_id, account_id, observed_at) do update set current_balance = excluded.current_balance;
    end if;
    card_key := null;
    if a->>'kind' = 'credit' then
      insert into public.cards (user_id, account_id, external_id, name, brand, last4, credit_limit, available_credit, bill_due_on)
        values (owner_id, account_key, a->>'id', a->>'name', a->>'brand', a->>'last4',
                (a->>'limit')::numeric, (a->>'availableCredit')::numeric, (a->>'dueOn')::date)
        on conflict (user_id, account_id, external_id) do update set
          name = excluded.name, brand = excluded.brand, last4 = excluded.last4,
          credit_limit = excluded.credit_limit, available_credit = excluded.available_credit,
          bill_due_on = case when a ? 'dueOn' then excluded.bill_due_on else public.cards.bill_due_on end
        returning id into card_key;
    end if;
    insert into public.transactions
      (user_id, account_id, card_id, external_id, description, amount, transaction_type, occurred_at, is_pending, source_details)
      select owner_id, account_key, card_key, t.id, t.description, t.amount, t.kind, t.date, t.pending, t.details
      from jsonb_to_recordset(a->'transactions')
        as t(id text, description text, amount numeric, kind text, date timestamptz, pending boolean, details jsonb)
      on conflict (user_id, account_id, external_id) do update set
        description = excluded.description, amount = excluded.amount, transaction_type = excluded.transaction_type,
        occurred_at = excluded.occurred_at, is_pending = excluded.is_pending, card_id = excluded.card_id,
        source_details = coalesce(excluded.source_details, public.transactions.source_details);
  end loop;
end;
$$;
revoke all on function public.sync_pluggy_item(uuid,uuid,text,timestamptz,jsonb) from public, anon, authenticated;
grant execute on function public.sync_pluggy_item(uuid,uuid,text,timestamptz,jsonb) to service_role;
