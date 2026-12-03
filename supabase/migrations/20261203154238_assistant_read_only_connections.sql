create table public.assistant_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  client_id text not null, client_name text not null, redirect_uri text not null,
  resource text not null, scopes text[] not null,
  code_hash text unique, challenge text not null, access_hash text unique, refresh_hash text unique,
  expires_at timestamptz not null, refresh_expires_at timestamptz,
  created_at timestamptz not null default now()
);
create index assistant_connections_owner on public.assistant_connections(user_id);
alter table public.assistant_connections enable row level security;
revoke all on public.assistant_connections from public, anon, authenticated;
grant select, insert, update, delete on public.assistant_connections to service_role;
