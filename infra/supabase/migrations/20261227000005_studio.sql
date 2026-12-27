-- The studio. Credits are whole US cents. No table here holds what someone asked for: a creation keeps its kind,
-- model, price and file, never the words behind it.

create table public.credit_balances (
  user_id text primary key,
  credits integer not null check (credits >= 0)
);

-- Every change to a balance. (kind, ref) is unique, so a payment, a charge or a refund counts once however often it
-- is sent.
create table public.credit_entries (
  id bigint generated always as identity primary key,
  user_id text not null,
  kind text not null check (kind in ('purchase', 'spend', 'refund', 'reversal')),
  ref text not null,
  credits integer not null,
  created_at timestamptz not null default now(),
  unique (kind, ref)
);
create index credit_entries_user_id on public.credit_entries (user_id, id desc);

-- Payment providers see this id, never a Clerk user id.
create table public.credit_checkouts (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  provider text not null check (provider in ('stripe', 'nowpayments')),
  dollars integer not null check (dollars > 0),
  created_at timestamptz not null default now()
);

create table public.creations (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  kind text not null check (kind in ('image', 'video', 'voice', 'song')),
  source text not null check (source in ('model', 'editor', 'upload')),
  model text,
  status text not null default 'working' check (status in ('working', 'done', 'failed')),
  credits integer not null default 0 check (credits >= 0),
  refunded boolean not null default false,
  -- What the provider charged, to see that prices hold up.
  cost_usd numeric(12, 6),
  -- The provider's own address for a video still being made, so it survives a restart.
  provider_job text,
  -- The unguessable file name, once there is a file.
  file text unique,
  mime text,
  bytes bigint,
  seconds real,
  width integer,
  height integer,
  problem text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index creations_user on public.creations (user_id, created_at desc, id desc);
create index creations_working on public.creations (status) where status = 'working';
create index creations_age on public.creations (created_at);

alter table public.credit_balances enable row level security;
alter table public.credit_entries enable row level security;
alter table public.credit_checkouts enable row level security;
alter table public.creations enable row level security;

grant select, insert, update on public.credit_balances to libertino_gateway;
grant select, insert on public.credit_entries to libertino_gateway;
grant select, insert on public.credit_checkouts to libertino_gateway;
grant select, insert, update, delete on public.creations to libertino_gateway;

create policy gateway_credit_balances on public.credit_balances for all to libertino_gateway using (true) with check (true);
create policy gateway_credit_entries on public.credit_entries for all to libertino_gateway using (true) with check (true);
create policy gateway_credit_checkouts on public.credit_checkouts for all to libertino_gateway using (true) with check (true);
create policy gateway_creations on public.creations for all to libertino_gateway using (true) with check (true);
