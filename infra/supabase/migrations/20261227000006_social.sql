-- Posting to social networks. Captions, account names and sign-ins stay with Post for Me; Libertino keeps only who has
-- which plan, how many posts went out, and which creations a waiting post still needs.

-- What a subscription pays for. Everything before this was Pro, the chat's own plan.
alter table public.subscriptions add column product text not null default 'pro' check (product in ('pro', 'creator', 'agency'));
alter table public.subscriptions add column extra_accounts integer not null default 0 check (extra_accounts >= 0);

-- Post for Me sees `ref`, never a Clerk user id.
create table public.social_people (
  user_id text primary key,
  ref uuid not null unique default gen_random_uuid()
);

create table public.social_posts (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  -- Post for Me's id for it, once it has one.
  provider_id text,
  accounts integer not null check (accounts > 0),
  creations uuid[] not null default '{}',
  goes_out_at timestamptz not null,
  cancelled_at timestamptz,
  created_at timestamptz not null default now()
);
create index social_posts_user on public.social_posts (user_id, created_at desc);
create index social_posts_waiting on public.social_posts (goes_out_at) where cancelled_at is null;

alter table public.social_people enable row level security;
alter table public.social_posts enable row level security;
grant select, insert, update, delete on public.social_people to libertino_gateway;
grant select, insert, update, delete on public.social_posts to libertino_gateway;
create policy gateway_social_people on public.social_people for all to libertino_gateway using (true) with check (true);
create policy gateway_social_posts on public.social_posts for all to libertino_gateway using (true) with check (true);
