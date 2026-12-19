-- Scribe paid plans (Pro and Team) through Stripe. Stripe keeps card data and billing emails. Libertino keeps who
-- pays for which plan, until when, and which emails have a seat on a Team plan. Stripe sees a checkout id only.

create table scribe.checkouts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references scribe."user" ("id") on delete cascade,
  plan text not null check (plan in ('pro', 'team')),
  period text not null check (period in ('month', 'year')),
  seats integer not null default 1 check (seats between 1 and 50),
  created_at timestamptz not null default now()
);
create index scribe_checkouts_user_id on scribe.checkouts (user_id);

create table scribe.stripe_customers (
  user_id uuid primary key references scribe."user" ("id") on delete cascade,
  customer_id text not null unique
);

-- One row per Stripe subscription.
create table scribe.subscriptions (
  external_id text primary key,
  user_id uuid not null references scribe."user" ("id") on delete cascade,
  plan text not null check (plan in ('pro', 'team')),
  seats integer not null default 1 check (seats >= 1),
  status text not null,
  current_period_end timestamptz not null,
  cancel_at_period_end boolean not null default false,
  -- The time of the Stripe event this row came from, so an older event never overwrites a newer one.
  event_at timestamptz not null
);
create index scribe_subscriptions_user_id on scribe.subscriptions (user_id);

-- Seats on a Team plan, by email. A seat counts once someone with a confirmed account and that email logs in.
create table scribe.team_members (
  owner_id uuid not null references scribe."user" ("id") on delete cascade,
  email text not null check (email = lower(email)),
  added_at timestamptz not null default now(),
  primary key (owner_id, email)
);
create index scribe_team_members_email on scribe.team_members (email);

grant select, insert on scribe.checkouts to libertino_gateway;
grant select, insert, update on scribe.stripe_customers to libertino_gateway;
grant select, insert, update on scribe.subscriptions to libertino_gateway;
grant select, insert, delete on scribe.team_members to libertino_gateway;
