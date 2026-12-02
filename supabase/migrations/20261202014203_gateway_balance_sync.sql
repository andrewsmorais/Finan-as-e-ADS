create function public.save_gateway_balance(owner_id uuid, gateway text, balance numeric, observed timestamptz)
returns void language plpgsql security invoker set search_path='' as $$
declare
  conn uuid;
  acct uuid;
  label text;
begin
  if gateway not in ('asaas','cakto') or balance is null or observed is null then raise exception 'invalid gateway snapshot'; end if;
  label := initcap(gateway);
  insert into public.financial_connections as c (user_id,provider,external_item_id,display_name,status,last_synced_at)
    values(owner_id,gateway,'primary',label,'active',observed)
    on conflict(provider,external_item_id) do update set last_synced_at=excluded.last_synced_at,status='active'
    where c.user_id=owner_id and c.last_synced_at < observed returning id into conn;
  if conn is null then
    if exists(select from public.financial_connections where user_id=owner_id and provider=gateway and external_item_id='primary') then return; end if;
    raise exception 'unavailable';
  end if;
  insert into public.financial_accounts(user_id,connection_id,external_id,name,account_type,balance_kind,currency,current_balance,available_balance)
    values(owner_id,conn,'available',label,'wallet','cash','BRL',balance,balance)
    on conflict(user_id,connection_id,external_id) do update set current_balance=excluded.current_balance,available_balance=excluded.available_balance returning id into acct;
  insert into public.balance_history(user_id,account_id,balance_date,observed_at,kind,current_balance,available_balance)
    values(owner_id,acct,(observed at time zone 'America/Sao_Paulo')::date,observed,'observation',balance,balance)
    on conflict do nothing;
end;
$$;
revoke all on function public.save_gateway_balance(uuid,text,numeric,timestamptz) from public,anon,authenticated;
grant execute on function public.save_gateway_balance(uuid,text,numeric,timestamptz) to service_role;
