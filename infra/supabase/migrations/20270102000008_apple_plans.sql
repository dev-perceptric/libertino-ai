-- Creator and Agency bought in the iPhone app. One row per Apple subscription, by the id it keeps for its whole life.

alter table public.checkouts drop constraint checkouts_provider_check;
alter table public.checkouts add constraint checkouts_provider_check check (provider in ('stripe', 'nowpayments', 'apple'));
alter table public.subscriptions drop constraint subscriptions_provider_check;
alter table public.subscriptions add constraint subscriptions_provider_check check (provider in ('stripe', 'nowpayments', 'apple'));
