-- The data catalog (snapshot index, pricing page list, current trends file) lives in Postgres,
-- not in storage: storage's CDN can serve an overwritten file stale for up to 60 s, Postgres can't.
-- Data files themselves are written to new paths on every upload, so they are never stale either.
create table public.market_catalog (
  key text primary key check (key in ('index', 'pages', 'trends')),
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null default auth.uid()
);
create index market_catalog_updated_by_idx on public.market_catalog (updated_by);

create trigger market_catalog_touch before update on public.market_catalog
  for each row execute function private.touch_updated_at();

alter table public.market_catalog enable row level security;
revoke all on public.market_catalog from anon, authenticated;
grant select, insert, update on public.market_catalog to authenticated;

create policy "catalog: members read" on public.market_catalog
  for select to authenticated using ((select private.is_member()));
create policy "catalog: admins add" on public.market_catalog
  for insert to authenticated with check ((select private.is_admin()));
create policy "catalog: admins change" on public.market_catalog
  for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
