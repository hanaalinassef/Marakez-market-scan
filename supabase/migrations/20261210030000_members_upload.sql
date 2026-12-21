-- Every approved team member (role member or admin) can upload new raw sheets.
-- Deleting stored files stays admin only, so no member can wipe past snapshots.
drop policy "market-data: admins upload" on storage.objects;
drop policy "market-data: admins replace" on storage.objects;
create policy "market-data: members upload" on storage.objects
  for insert to authenticated with check (bucket_id = 'market-data' and (select private.is_member()));
create policy "market-data: members replace" on storage.objects
  for update to authenticated using (bucket_id = 'market-data' and (select private.is_member()))
  with check (bucket_id = 'market-data' and (select private.is_member()));

drop policy "catalog: admins add" on public.market_catalog;
drop policy "catalog: admins change" on public.market_catalog;
create policy "catalog: members add" on public.market_catalog
  for insert to authenticated with check ((select private.is_member()));
create policy "catalog: members change" on public.market_catalog
  for update to authenticated using ((select private.is_member())) with check ((select private.is_member()));
