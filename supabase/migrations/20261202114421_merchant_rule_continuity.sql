create or replace view public.finance_statement with (security_invoker=true) as
select t.id,t.user_id,t.account_id,t.amount,t.is_pending,t.occurred_at,t.description,t.source_details,
  coalesce(individual.name,matched.name,previous.name) as assigned_category,k.match_key
from public.transactions t
cross join lateral (select case
  when length(trim(coalesce(t.source_details->>'merchant',''))) between 3 and 200 then 'merchant:'||lower(trim(t.source_details->>'merchant'))
  when length(trim(t.description)) between 3 and 160 and t.description !~* '(pix|ted|transfer|pagamento|compra|saque|d[eé]bito|boleto|lan[cç]amento|cart[aã]o|[0-9]{5})'
    then 'label:'||lower(trim(t.description)) end as name_key) n
cross join lateral (select coalesce('doc:'||(t.source_details->>'partyKey'),n.name_key) as match_key) k
left join public.transaction_categories tc on tc.user_id=t.user_id and tc.transaction_id=t.id
left join public.categories individual on individual.user_id=t.user_id and individual.id=tc.category_id
left join public.merchant_category_rules rule on rule.user_id=t.user_id and rule.match_key=k.match_key
left join public.categories matched on matched.user_id=t.user_id and matched.id=rule.category_id
left join public.merchant_category_rules old_rule on old_rule.user_id=t.user_id and old_rule.match_key=n.name_key and n.name_key<>k.match_key
left join public.categories previous on previous.user_id=t.user_id and previous.id=old_rule.category_id;
