create table if not exists public.daily_dividend_state (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

insert into public.daily_dividend_state (id, data)
values (
  'default',
  jsonb_build_object(
    'users', jsonb_build_object(),
    'votes', jsonb_build_object(),
    'settings', jsonb_build_object('featuredCompany', 'netflix'),
    'companies', jsonb_build_object()
  )
)
on conflict (id) do nothing;

alter table public.daily_dividend_state enable row level security;

drop policy if exists "Server state access only" on public.daily_dividend_state;
create policy "Server state access only"
on public.daily_dividend_state
for all
using (false)
with check (false);

-- Daily view totals for the Traffic section of /admin.
-- One row per day + thing viewed + type of visitor. No personal data.
-- Safe to run more than once.

create table if not exists public.traffic_daily (
  day date not null,                 -- India date
  kind text not null check (kind in ('site', 'article')),
  item text not null default '',     -- article slug; empty for site views
  audience text not null check (audience in ('none', 'free', 'paid')),
  views bigint not null default 0,
  primary key (day, kind, item, audience)
);

-- No policies: only the server (service role key) can read or write.
alter table public.traffic_daily enable row level security;
revoke all on table public.traffic_daily from anon, authenticated;
grant select, insert, update on table public.traffic_daily to service_role;

-- Adds to the stored totals, so server instances never overwrite each other.
create or replace function public.traffic_add(entries jsonb)
returns void
language sql
security invoker
set search_path = ''
as $$
  insert into public.traffic_daily as t (day, kind, item, audience, views)
  select e.day, e.kind, e.item, e.audience, sum(e.views)
  from jsonb_to_recordset(entries) as e(day date, kind text, item text, audience text, views bigint)
  group by e.day, e.kind, e.item, e.audience
  on conflict (day, kind, item, audience)
  do update set views = t.views + excluded.views;
$$;

revoke execute on function public.traffic_add(jsonb) from public, anon, authenticated;
grant execute on function public.traffic_add(jsonb) to service_role;

notify pgrst, 'reload schema';
