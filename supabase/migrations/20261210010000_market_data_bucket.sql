-- Private bucket for the market data files (data/*.json, pricing/*). Members read, admins upload.
insert into storage.buckets (id, name, public, file_size_limit)
values ('market-data', 'market-data', false, 52428800)
on conflict (id) do update set public = false;

create policy "market-data: members read" on storage.objects
  for select to authenticated using (bucket_id = 'market-data' and (select private.is_member()));
create policy "market-data: admins upload" on storage.objects
  for insert to authenticated with check (bucket_id = 'market-data' and (select private.is_admin()));
create policy "market-data: admins replace" on storage.objects
  for update to authenticated using (bucket_id = 'market-data' and (select private.is_admin()))
  with check (bucket_id = 'market-data' and (select private.is_admin()));
create policy "market-data: admins delete" on storage.objects
  for delete to authenticated using (bucket_id = 'market-data' and (select private.is_admin()));
