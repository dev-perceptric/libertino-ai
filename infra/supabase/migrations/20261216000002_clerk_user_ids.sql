-- Logins move to Clerk. User ids become Clerk ids (text such as user_2abc) and no longer point at auth.users.
-- A user with no profiles row is on the free plan. Pro is given by adding a row; the gateway can't write plans.

drop trigger if exists on_auth_user_created on auth.users;
drop function if exists public.handle_new_user();

-- These compared user_id with auth.uid(), which only Supabase logins have.
drop policy if exists profiles_select_own on public.profiles;
drop policy if exists usage_select_own on public.usage_daily;

alter table public.profiles drop constraint if exists profiles_user_id_fkey;
alter table public.usage_daily drop constraint if exists usage_daily_user_id_fkey;

alter table public.profiles alter column user_id type text using user_id::text;
alter table public.usage_daily alter column user_id type text using user_id::text;
