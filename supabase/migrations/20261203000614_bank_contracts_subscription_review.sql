create table public.bank_expense_reports (
  user_id uuid not null, connection_id uuid not null,
  contracts jsonb not null default '[]', contracts_as_of timestamptz,
  loan_status text not null, recurring_status text not null, checked_at timestamptz not null,
  primary key(user_id,connection_id),
  foreign key(user_id,connection_id) references public.financial_connections(user_id,id) on delete cascade
);
create table public.subscription_candidates (
  user_id uuid not null, connection_id uuid not null, candidate_key text not null,
  evidence jsonb not null, last_seen timestamptz not null, current_match boolean not null default true,
  decision text not null default 'pending' check (decision in ('pending','confirmed','dismissed')),
  primary key(user_id,connection_id,candidate_key),
  foreign key(user_id,connection_id) references public.financial_connections(user_id,id) on delete cascade
);
alter table public.bank_expense_reports enable row level security;
alter table public.subscription_candidates enable row level security;
revoke all on public.bank_expense_reports, public.subscription_candidates from public, anon, authenticated;
grant select on public.bank_expense_reports, public.subscription_candidates to authenticated;
grant update(decision) on public.subscription_candidates to authenticated;
grant select, insert, update on public.bank_expense_reports, public.subscription_candidates to service_role;
create policy own_expense_reports on public.bank_expense_reports for select to authenticated using (user_id=(select auth.uid()));
create policy own_candidates on public.subscription_candidates for select to authenticated using (user_id=(select auth.uid()));
create policy review_own_candidate on public.subscription_candidates for update to authenticated
  using (user_id=(select auth.uid())) with check (user_id=(select auth.uid()));

create function public.sync_pluggy_expense_item(
  owner_id uuid, item_id uuid, label text, started_at timestamptz, accounts jsonb, insights jsonb
) returns void language plpgsql security invoker set search_path='' as $$
declare
  connection_key uuid;
begin
  perform public.sync_pluggy_card_item(owner_id,item_id,label,started_at,accounts);
  select id into strict connection_key from public.financial_connections
    where user_id=owner_id and provider='pluggy' and external_item_id=item_id::text;
  insert into public.bank_expense_reports as r
    (user_id,connection_id,contracts,contracts_as_of,loan_status,recurring_status,checked_at)
    values (owner_id, connection_key, coalesce(insights->'loans','[]'), case when insights->>'loanStatus'='ok' then started_at end,
      insights->>'loanStatus',insights->>'recurringStatus',started_at)
    on conflict(user_id,connection_id) do update set
      contracts=case when excluded.loan_status='ok' then excluded.contracts else r.contracts end,
      contracts_as_of=coalesce(excluded.contracts_as_of,r.contracts_as_of),
      loan_status=excluded.loan_status, recurring_status=excluded.recurring_status, checked_at=excluded.checked_at;
  update public.subscription_candidates set current_match=false
    where user_id=owner_id and connection_id=connection_key and current_match
      and (insights->>'recurringStatus'='ok' or evidence->>'source'='history');
  insert into public.subscription_candidates (user_id,connection_id,candidate_key,evidence,last_seen,current_match)
    select owner_id,connection_key,s->>'key',s-'key',started_at,true from jsonb_array_elements(insights->'candidates') s
    on conflict(user_id,connection_id,candidate_key) do update set
      evidence=excluded.evidence,last_seen=excluded.last_seen,current_match=true;
end;
$$;
revoke all on function public.sync_pluggy_expense_item(uuid,uuid,text,timestamptz,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.sync_pluggy_expense_item(uuid,uuid,text,timestamptz,jsonb,jsonb) to service_role;
