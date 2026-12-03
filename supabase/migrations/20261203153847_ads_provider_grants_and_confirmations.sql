create table public.ads_provider_grants (
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('meta','google','tiktok','pinterest','chatgpt')),
  generation uuid not null default gen_random_uuid(),
  credential jsonb not null,
  manage boolean not null default false,
  accounts jsonb not null default '[]',
  selected text[] not null default '{}',
  refresh_until timestamptz not null default 'epoch',
  primary key(user_id,provider)
);
create table public.ads_provider_intents (
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null,
  purpose text not null check (purpose in ('authorize','change')),
  digest text not null unique,
  payload jsonb not null,
  expires_at timestamptz not null,
  primary key(user_id,provider,purpose)
);
alter table public.ads_provider_grants enable row level security;
alter table public.ads_provider_intents enable row level security;
revoke all on public.ads_provider_grants, public.ads_provider_intents from public,anon,authenticated;
grant select,insert,update,delete on public.ads_provider_grants, public.ads_provider_intents to service_role;
