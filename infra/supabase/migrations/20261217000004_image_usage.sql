-- Phase 3: count pictures made per person per day, next to messages. No prompt or picture is ever stored.
alter table public.usage_daily add column images integer not null default 0;
