-- Libertino core schema. No table holds message text.

create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  plan text not null default 'free' check (plan in ('free', 'pro')),
  created_at timestamptz not null default now()
);

create table public.usage_daily (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  messages integer not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  primary key (user_id, day)
);

-- Counts only. There is deliberately no user column here.
create table public.safety_counters (
  day date not null,
  category text not null,
  count integer not null default 0,
  primary key (day, category)
);

alter table public.profiles enable row level security;
alter table public.usage_daily enable row level security;
alter table public.safety_counters enable row level security;

create policy profiles_select_own on public.profiles
  for select to authenticated using (user_id = auth.uid());

create policy usage_select_own on public.usage_daily
  for select to authenticated using (user_id = auth.uid());

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id) values (new.id) on conflict (user_id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- The gateway's own role. The runbook gives it a password and LOGIN.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'libertino_gateway') then
    create role libertino_gateway nologin;
  end if;
end;
$$;

grant usage on schema public to libertino_gateway;
grant select on public.profiles to libertino_gateway;
grant select, insert, update on public.usage_daily to libertino_gateway;
grant select, insert, update on public.safety_counters to libertino_gateway;

-- RLS is on for every table, so the gateway needs its own policies to use its grants.
create policy gateway_read_profiles on public.profiles
  for select to libertino_gateway using (true);

create policy gateway_usage on public.usage_daily
  for all to libertino_gateway using (true) with check (true);

create policy gateway_safety on public.safety_counters
  for all to libertino_gateway using (true) with check (true);
