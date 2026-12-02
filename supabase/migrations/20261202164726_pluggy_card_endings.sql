alter table public.cards add column additional_ends text[] not null default '{}';

create function public.sync_pluggy_card_item(
  owner_id uuid, item_id uuid, label text, started_at timestamptz, accounts jsonb
) returns void language plpgsql security invoker set search_path = '' as $$
begin
  perform public.sync_pluggy_item(owner_id, item_id, label, started_at, accounts);
  update public.cards card
    set additional_ends = array(
      select distinct ending from jsonb_array_elements_text(src.data->'additionalEnds') as e(ending)
      where ending ~ '^[0-9]{4}$' order by ending
    )
    from public.financial_accounts acc
    join public.financial_connections conn on conn.id = acc.connection_id and conn.user_id = acc.user_id
    cross join jsonb_array_elements(accounts) as src(data)
    where card.user_id = owner_id and card.account_id = acc.id and acc.user_id = owner_id
      and conn.provider = 'pluggy' and conn.external_item_id = item_id::text
      and card.external_id = src.data->>'id' and acc.external_id = card.external_id
      and src.data->>'kind' = 'credit' and jsonb_typeof(src.data->'additionalEnds') = 'array';
end;
$$;
revoke all on function public.sync_pluggy_card_item(uuid,uuid,text,timestamptz,jsonb) from public, anon, authenticated;
grant execute on function public.sync_pluggy_card_item(uuid,uuid,text,timestamptz,jsonb) to service_role;
