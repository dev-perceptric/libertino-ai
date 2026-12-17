-- Payments. Stripe and NOWPayments keep card data, wallets and emails; Libertino keeps only who has Pro and until
-- when. Payment providers see a checkout id, never a Clerk user id.

create table public.checkouts (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  provider text not null check (provider in ('stripe', 'nowpayments')),
  period text not null check (period in ('month', 'year')),
  created_at timestamptz not null default now()
);
create index checkouts_user_id on public.checkouts (user_id);

create table public.stripe_customers (
  user_id text primary key,
  customer_id text not null unique
);

-- One row per Stripe subscription, or per crypto payment (each buys a fixed stretch of Pro).
create table public.subscriptions (
  provider text not null check (provider in ('stripe', 'nowpayments')),
  external_id text not null,
  user_id text not null,
  status text not null,
  current_period_end timestamptz not null,
  cancel_at_period_end boolean not null default false,
  -- The time of the provider event this row came from, so an older event never overwrites a newer one.
  event_at timestamptz not null,
  primary key (provider, external_id)
);
create index subscriptions_user_id on public.subscriptions (user_id);

-- Webhook event ids already handled, so a resent event does nothing.
create table public.billing_events (
  provider text not null,
  event_id text not null,
  received_at timestamptz not null default now(),
  primary key (provider, event_id)
);

alter table public.checkouts enable row level security;
alter table public.stripe_customers enable row level security;
alter table public.subscriptions enable row level security;
alter table public.billing_events enable row level security;

grant select, insert on public.checkouts to libertino_gateway;
grant select, insert, update on public.stripe_customers to libertino_gateway;
grant select, insert, update on public.subscriptions to libertino_gateway;
grant select, insert on public.billing_events to libertino_gateway;

create policy gateway_checkouts on public.checkouts for all to libertino_gateway using (true) with check (true);
create policy gateway_stripe_customers on public.stripe_customers for all to libertino_gateway using (true) with check (true);
create policy gateway_subscriptions on public.subscriptions for all to libertino_gateway using (true) with check (true);
create policy gateway_billing_events on public.billing_events for all to libertino_gateway using (true) with check (true);
