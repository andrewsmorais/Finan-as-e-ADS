create table public.finance_matches (
  user_id uuid not null references auth.users(id) on delete cascade,
  movement uuid not null, target text not null, kind text not null check(kind in ('transfer','manual','invoice')),
  accepted boolean not null, settled_total numeric, primary key(user_id,movement,kind,target),
  foreign key(user_id,movement) references public.transactions(user_id,id) on delete cascade
);
create unique index finance_match_once on public.finance_matches(user_id,movement) where accepted;
create unique index finance_match_target_once on public.finance_matches(user_id,kind,target) where accepted;
alter table public.finance_matches enable row level security;
revoke all on public.finance_matches from public,anon,authenticated;
grant select on public.finance_matches to authenticated;
create policy read_own_matches on public.finance_matches for select to authenticated using(user_id=(select auth.uid()));

create function public.review_finance_match(bank_row uuid, match_kind text, match_target text, confirm_match boolean)
returns void language plpgsql security definer set search_path='' as $$
declare owner uuid:=auth.uid(); tx public.transactions; other_tx public.transactions; entry public.manual_entries; existing boolean; bill_total numeric;
begin
  if owner is null or confirm_match is null or match_kind not in ('manual','transfer','invoice') then raise exception 'invalid match'; end if;
  perform pg_advisory_xact_lock(hashtextextended(owner::text,0));
  select * into strict tx from public.transactions where user_id=owner and id=bank_row;
  select accepted into existing from public.finance_matches where user_id=owner and movement=bank_row and kind=match_kind and target=match_target;
  if existing=confirm_match then return; end if;
  if existing is true then raise exception 'already confirmed'; end if;
  if tx.is_pending or tx.occurred_at::date>(now() at time zone 'America/Sao_Paulo')::date then raise exception 'unposted'; end if;
  if match_kind='manual' then
    select * into strict entry from public.manual_entries where user_id=owner and id=match_target::uuid for update;
    if abs(tx.occurred_at::date-coalesce(entry.paid_at::date,entry.due_date))>7 or abs(tx.amount)<>entry.amount or (tx.amount<0)<>(entry.entry_type='expense') then raise exception 'amount mismatch'; end if;
  elsif match_kind='transfer' then
    select * into strict other_tx from public.transactions where user_id=owner and id=match_target::uuid;
    if abs(tx.occurred_at::date-other_tx.occurred_at::date)>2 or tx.amount>=0 or other_tx.amount<>-tx.amount or other_tx.is_pending or tx.account_id=other_tx.account_id
       or other_tx.occurred_at::date>(now() at time zone 'America/Sao_Paulo')::date
       or 2<>(select count(*) from public.financial_accounts where user_id=owner and id in(tx.account_id,other_tx.account_id) and balance_kind='cash') then raise exception 'invalid transfer'; end if;
  else
    select (b->>'amount')::numeric into bill_total from public.cards c cross join lateral jsonb_array_elements(c.reported_bills) b
      where c.user_id=owner and c.id::text||'/'||(b->>'id')=match_target and (b->>'remaining')::numeric=-tx.amount
        and abs(tx.occurred_at::date-(b->>'due')::date)<=7;
    if tx.amount>=0 or bill_total is null
       or not exists(select 1 from public.financial_accounts where user_id=owner and id=tx.account_id and balance_kind='cash') then raise exception 'invalid invoice'; end if;
  end if;
  if confirm_match and exists(select 1 from public.finance_matches where user_id=owner and accepted
      and ((kind='transfer' and target=bank_row::text) or (match_kind='transfer' and movement=other_tx.id))) then raise exception 'already linked'; end if;
  insert into public.finance_matches values(owner,bank_row,match_target,match_kind,confirm_match,bill_total)
    on conflict(user_id,movement,kind,target) do update set accepted=excluded.accepted,settled_total=excluded.settled_total;
  if confirm_match and match_kind='manual' and not entry.is_paid then
    perform public.pay_planned_expense(entry.id);
    update public.manual_entries set paid_at=tx.occurred_at where user_id=owner and id=entry.id;
  end if;
end $$;
revoke all on function public.review_finance_match(uuid,text,text,boolean) from public,anon;
grant execute on function public.review_finance_match(uuid,text,text,boolean) to authenticated;

create table public.category_budgets (
 user_id uuid not null references auth.users(id) on delete cascade,
 month_start date not null check(extract(day from month_start)=1),
 category text not null check(length(trim(category)) between 1 and 160),
 amount numeric(14,2) not null check(amount>0), primary key(user_id,month_start,category)
);
alter table public.category_budgets enable row level security;
revoke all on public.category_budgets from public,anon,authenticated;
grant select,insert,update,delete on public.category_budgets to authenticated;
create policy own_budgets on public.category_budgets for all to authenticated using(user_id=(select auth.uid())) with check(user_id=(select auth.uid()));
-- Keep a reviewed subscription's original primary key when its merchant label varies.
create function public.keep_subscription_key() returns trigger language plpgsql set search_path='' as $$
declare prior text;
begin
  if new.evidence ? 'aliases' then
    select c.candidate_key into prior from public.subscription_candidates c
      where c.user_id=new.user_id and c.connection_id=new.connection_id
        and (c.evidence->>'groupKey'=new.candidate_key or new.evidence->'aliases' ? c.candidate_key)
      order by (c.decision<>'pending') desc,c.last_seen desc,c.candidate_key limit 1;
    new.evidence:=new.evidence || jsonb_build_object('groupKey',new.candidate_key);
    new.candidate_key:=coalesce(prior,new.candidate_key);
  end if;
  return new;
end $$;
revoke all on function public.keep_subscription_key() from public,anon,authenticated;
create trigger keep_subscription_key before insert on public.subscription_candidates
  for each row execute function public.keep_subscription_key();
