-- Credits bought in the iPhone app, and deleting an account from it.

alter table public.credit_checkouts drop constraint credit_checkouts_provider_check;
alter table public.credit_checkouts add constraint credit_checkouts_provider_check check (provider in ('stripe', 'nowpayments', 'apple'));

-- One row per Apple payment, so a receipt sent twice adds its credits once. A test payment costs nobody anything, so
-- what those can add is limited.
create table public.apple_purchases (
  transaction_id text primary key,
  checkout_id uuid not null unique,
  test boolean not null,
  credits integer not null check (credits >= 0),
  created_at timestamptz not null default now()
);
alter table public.apple_purchases enable row level security;
grant select, insert on public.apple_purchases to libertino_gateway;
create policy gateway_apple_purchases on public.apple_purchases for all to libertino_gateway using (true) with check (true);

-- Checkouts and Apple payments stay as records of what was paid. Everything else about a person goes.
grant delete on public.credit_balances, public.credit_entries, public.usage_daily, public.subscriptions, public.stripe_customers, public.profiles to libertino_gateway;
create policy gateway_delete_profiles on public.profiles for delete to libertino_gateway using (true);
