create table public.pluggy_webhook_events (
  event_id uuid primary key,
  owner_id uuid not null,
  connection_id uuid not null,
  foreign key(owner_id,connection_id) references public.financial_connections(user_id,id) on delete cascade,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);

alter table public.pluggy_webhook_events enable row level security;
create index pluggy_webhook_events_connection_idx on public.pluggy_webhook_events(owner_id,connection_id);
revoke all on public.pluggy_webhook_events from public, anon, authenticated;
grant select, insert, update on public.pluggy_webhook_events to service_role;

-- Acknowledge only events tied to a bank connection the owner already imported.
-- A repeated notification republishes pending work if the initial queue send failed.
create function public.receive_pluggy_update(event_id_in uuid, item_id_in uuid)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  bank_id uuid;
  owner_key uuid;
begin
  select id,user_id into bank_id,owner_key from public.financial_connections
    where provider = 'pluggy' and external_item_id = item_id_in::text and status = 'active'
    for key share;
  if not found then return false; end if;
  insert into public.pluggy_webhook_events(event_id,connection_id,owner_id)
    values(event_id_in,bank_id,owner_key) on conflict(event_id) do nothing;
  return exists(select 1 from public.pluggy_webhook_events
    where event_id = event_id_in and connection_id = bank_id and owner_id=owner_key and processed_at is null);
end;
$$;

-- The receipt and all financial changes commit together. Lock in the same order
-- as a manual import and re-check ownership and connection status before writing.
create function public.finish_pluggy_update(
  event_id_in uuid, owner_in uuid, item_id_in uuid, started_at_in timestamptz,
  accounts_in jsonb, insights_in jsonb
) returns void language plpgsql security invoker set search_path = '' as $$
declare
  bank_id uuid;
  bank public.financial_connections%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended(owner_in::text, 0));
  select c.* into bank from public.financial_connections c
    join public.pluggy_webhook_events e on e.connection_id=c.id and e.owner_id=c.user_id
    where e.event_id=event_id_in and c.provider='pluggy' and c.user_id=owner_in
      and c.external_item_id=item_id_in::text for update of c;
  if not found then return; end if;
  select connection_id into bank_id from public.pluggy_webhook_events
    where event_id=event_id_in and processed_at is null for update;
  if not found then return; end if;
  if bank.status='active' and (bank.last_synced_at is null or bank.last_synced_at < started_at_in) then
    perform public.sync_pluggy_expense_item(owner_in,item_id_in,bank.display_name,
      started_at_in,accounts_in,insights_in);
  end if;
  update public.pluggy_webhook_events set processed_at=now() where event_id=event_id_in;
end;
$$;

revoke all on function public.receive_pluggy_update(uuid,uuid), public.finish_pluggy_update(uuid,uuid,uuid,timestamptz,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.receive_pluggy_update(uuid,uuid), public.finish_pluggy_update(uuid,uuid,uuid,timestamptz,jsonb,jsonb) to service_role;
