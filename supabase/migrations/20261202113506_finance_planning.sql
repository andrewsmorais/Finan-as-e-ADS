alter table public.cards add column reported_bills jsonb not null default '[]';
alter table public.financial_connections add column sales_summary jsonb;
alter table public.manual_entries
  add column automatic_debit boolean not null default false,
  add column series_start date,
  add column series_end date check (series_end >= series_start);

create table public.merchant_category_rules (
  user_id uuid not null default auth.uid(),
  match_key text not null check (length(match_key) between 3 and 300),
  category_id uuid not null,
  primary key(user_id,match_key),
  foreign key(user_id,category_id) references public.categories(user_id,id) on delete cascade
);
alter table public.merchant_category_rules enable row level security;
create policy own_rules on public.merchant_category_rules to authenticated
  using (user_id=(select auth.uid())) with check (user_id=(select auth.uid()));
revoke all on public.merchant_category_rules from public,anon,authenticated;
grant select,insert,update,delete on public.merchant_category_rules to authenticated;

create view public.finance_statement with (security_invoker=true) as
select t.id,t.user_id,t.account_id,t.amount,t.is_pending,t.occurred_at,t.description,t.source_details,
  coalesce(individual.name,matched.name) as assigned_category,k.match_key
from public.transactions t
cross join lateral (select case
  when t.source_details->>'partyKey' is not null then 'doc:'||(t.source_details->>'partyKey')
  when length(trim(coalesce(t.source_details->>'merchant',''))) between 3 and 200 then 'merchant:'||lower(trim(t.source_details->>'merchant'))
  when length(trim(t.description)) between 3 and 160 and t.description !~* '(pix|ted|transfer|pagamento|compra|saque|d[eé]bito|boleto|lan[cç]amento|cart[aã]o|[0-9]{5})'
    then 'label:'||lower(trim(t.description)) end as match_key) k
left join public.transaction_categories tc on tc.user_id=t.user_id and tc.transaction_id=t.id
left join public.categories individual on individual.user_id=t.user_id and individual.id=tc.category_id
left join public.merchant_category_rules rule on rule.user_id=t.user_id and rule.match_key=k.match_key
left join public.categories matched on matched.user_id=t.user_id and matched.id=rule.category_id;
revoke all on public.finance_statement from public,anon,authenticated;
grant select on public.finance_statement to authenticated;

create function public.categorize_expense(movement uuid, chosen uuid, new_name text, remember boolean)
returns void language plpgsql security invoker set search_path='' as $$
declare owner_id uuid := auth.uid(); merchant_key text;
begin
  select match_key into strict merchant_key from public.finance_statement where user_id=owner_id and id=movement and amount<0;
  if chosen is null then
    insert into public.categories(user_id,kind,name) values(owner_id,'expense',trim(new_name))
      on conflict(user_id,kind,name) do update set name=excluded.name returning id into chosen;
  end if;
  if not exists(select from public.categories where user_id=owner_id and id=chosen and kind='expense') then raise exception 'invalid category'; end if;
  if remember and merchant_key is not null then
    insert into public.merchant_category_rules(user_id,match_key,category_id) values(owner_id,merchant_key,chosen)
      on conflict(user_id,match_key) do update set category_id=excluded.category_id;
  end if;
  insert into public.transaction_categories(user_id,transaction_id,category_id) values(owner_id,movement,chosen)
    on conflict(user_id,transaction_id) do update set category_id=excluded.category_id;
end $$;

create function public.pay_planned_expense(entry uuid)
returns void language plpgsql security invoker set search_path='' as $$
declare r public.manual_entries; next_due date; target_month date; anchor date;
begin
  update public.manual_entries set is_paid=true,paid_at=now()
    where user_id=auth.uid() and id=entry and not is_paid returning * into r;
  if not found or not r.is_recurring then return; end if;
  anchor:=coalesce(r.series_start,r.due_date);
  if r.recurrence_frequency='weekly' then next_due:=r.due_date+7;
  else
    target_month:=date_trunc('month',r.due_date)::date + case when r.recurrence_frequency='yearly' then interval '1 year' else interval '1 month' end;
    next_due:=least(target_month+extract(day from anchor)::int-1,(target_month+interval '1 month - 1 day')::date);
  end if;
  if r.series_end is null or next_due<=r.series_end then
    insert into public.manual_entries(user_id,category_id,description,notes,amount,entry_type,expense_group,due_date,is_recurring,recurrence_frequency,automatic_debit,series_start,series_end)
      values(r.user_id,r.category_id,r.description,r.notes,r.amount,r.entry_type,r.expense_group,next_due,true,r.recurrence_frequency,r.automatic_debit,anchor,r.series_end);
  end if;
end $$;
revoke all on function public.pay_planned_expense(uuid), public.categorize_expense(uuid,uuid,text,boolean) from public,anon;
grant execute on function public.pay_planned_expense(uuid), public.categorize_expense(uuid,uuid,text,boolean) to authenticated;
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
      insert into public.cards (user_id, account_id, external_id, name, brand, last4, credit_limit, available_credit, bill_due_on, reported_bills)
        values (owner_id, account_key, a->>'id', a->>'name', a->>'brand', a->>'last4',
                (a->>'limit')::numeric, (a->>'availableCredit')::numeric, (a->>'dueOn')::date,coalesce(a->'bills','[]'::jsonb))
        on conflict (user_id, account_id, external_id) do update set
          name = excluded.name, brand = excluded.brand, last4 = excluded.last4,
          credit_limit = excluded.credit_limit, available_credit = excluded.available_credit,
          reported_bills = case when a ? 'bills' then excluded.reported_bills else public.cards.reported_bills end,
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


create function public.save_gateway_report(owner_id uuid,gateway text,balance numeric,observed timestamptz,summary jsonb)
returns void language plpgsql security invoker set search_path='' as $$
begin
  perform public.save_gateway_balance(owner_id,gateway,balance,observed);
  update public.financial_connections c set sales_summary=coalesce(summary,c.sales_summary)
    where c.user_id=owner_id and c.provider=gateway and c.external_item_id='primary' and c.last_synced_at=observed;
end $$;
revoke all on function public.save_gateway_report(uuid,text,numeric,timestamptz,jsonb) from public,anon,authenticated;
grant execute on function public.save_gateway_report(uuid,text,numeric,timestamptz,jsonb) to service_role;
