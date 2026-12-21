-- Activity log + notifications.
-- Every change is recorded by a database trigger (so nothing is missed, whatever page or tool made it),
-- shown live in the site's bell, and emailed by the "notify" Edge Function to people who switched emails on.
create extension if not exists pg_net with schema extensions;

create table public.activity (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('signup', 'joined', 'access', 'name', 'project', 'sheet')),
  actor_id uuid references public.profiles (id) on delete set null,
  actor_name text not null default 'Someone',
  target text,
  summary text not null,
  link text,                       -- tab of the site to open, e.g. 'team'
  created_at timestamptz not null default now(),
  emailed_at timestamptz           -- set by the notify function, once
);
create index activity_created_idx on public.activity (created_at desc);
create index activity_actor_idx on public.activity (actor_id);

alter table public.activity enable row level security;
revoke all on public.activity from anon, authenticated;
grant select on public.activity to authenticated;
create policy "activity: members read" on public.activity
  for select to authenticated using ((select private.is_member()));

-- per person: email on/off and when they last opened the bell
create table public.notify_prefs (
  user_id uuid primary key references public.profiles (id) on delete cascade default auth.uid(),
  email_on boolean not null default false,
  seen_at timestamptz not null default now()
);
alter table public.notify_prefs enable row level security;
revoke all on public.notify_prefs from anon, authenticated;
grant select, insert, update (email_on, seen_at) on public.notify_prefs to authenticated;
create policy "prefs: own row read" on public.notify_prefs for select to authenticated using (user_id = (select auth.uid()));
create policy "prefs: own row add" on public.notify_prefs for insert to authenticated with check (user_id = (select auth.uid()) and (select private.is_member()));
create policy "prefs: own row change" on public.notify_prefs for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- the owner gets emails from the start
insert into public.notify_prefs (user_id, email_on)
select id, true from public.profiles where email = private.admin_email()
on conflict (user_id) do update set email_on = true;

/* ---------- logging ---------- */
create or replace function private.person(uid uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(trim(p.display_name), ''), p.email) from public.profiles p where p.id = uid
$$;

create or replace function private.log_activity(p_kind text, p_actor uuid, p_target text, p_summary text, p_link text)
returns void language plpgsql security definer set search_path = '' as $$
declare new_id bigint;
begin
  insert into public.activity (kind, actor_id, actor_name, target, summary, link)
  values (p_kind, p_actor, coalesce(private.person(p_actor), 'Someone'), p_target, p_summary, p_link)
  returning id into new_id;
  -- ask the notify function to email it; never let a notification problem block the change itself
  begin
    perform net.http_post(
      url := 'https://pkotvxedtnzfaxsiklpy.supabase.co/functions/v1/notify',
      body := jsonb_build_object('id', new_id),
      headers := '{"Content-Type": "application/json"}'::jsonb);
  exception when others then null;
  end;
end $$;

create or replace function private.on_profile_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.role = 'pending' then
    perform private.log_activity('signup', new.id, new.email,
      coalesce(nullif(trim(new.display_name), ''), new.email) || ' signed up and is waiting for approval', 'team');
  else
    perform private.log_activity('joined', new.id, new.email, coalesce(nullif(trim(new.display_name), ''), new.email) || ' joined as ' || new.role::text, 'team');
  end if;
  return null;
end $$;

create or replace function private.on_profile_update() returns trigger
language plpgsql security definer set search_path = '' as $$
declare who text := coalesce(nullif(trim(new.display_name), ''), new.email);
begin
  if new.role is distinct from old.role then
    perform private.log_activity('access', coalesce(auth.uid(), new.id), new.email,
      case when auth.uid() is null or auth.uid() = new.id then who || '''s access is now ' || initcap(new.role::text)
           else private.person(auth.uid()) || ' changed ' || who || '''s access: ' || initcap(old.role::text) || ' → ' || initcap(new.role::text) end, 'team');
  end if;
  if new.display_name is distinct from old.display_name then
    perform private.log_activity('name', new.id, new.email,
      coalesce(nullif(trim(old.display_name), ''), old.email) || ' is now called ' || who, 'team');
  end if;
  return null;
end $$;

create or replace function private.on_project_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r public.projects; verb text; actor uuid;
begin
  if tg_op = 'DELETE' then r := old; verb := 'deleted'; actor := coalesce(auth.uid(), old.updated_by);
  else r := new; verb := case tg_op when 'INSERT' then 'created' else 'saved' end; actor := coalesce(auth.uid(), new.updated_by);
  end if;
  perform private.log_activity('project', actor, r.id::text,
    coalesce(private.person(actor), 'Someone') || ' ' || verb || ' the project ' || r.name || coalesce(' (' || nullif(r.district, '') || ')', ''), 'projects');
  return null;
end $$;

create or replace function private.on_catalog_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare e jsonb; src jsonb; actor uuid := coalesce(auth.uid(), new.updated_by);
begin
  if new.key <> 'index' then return null; end if;
  for e in select value from jsonb_array_elements(new.value) loop
    -- an entry that is new, or whose snapshot file changed, means a sheet was uploaded for that date
    if tg_op = 'INSERT' or not exists (
         select 1 from jsonb_array_elements(old.value) o where o.value ->> 'date' = e ->> 'date' and o.value ->> 'file' = e ->> 'file') then
      src := e -> 'sources' -> (jsonb_array_length(e -> 'sources') - 1);
      perform private.log_activity('sheet', actor, e ->> 'date',
        coalesce(private.person(actor), 'Someone') || ' uploaded the ' || coalesce(src ->> 'cat', e ->> 'cat', '') || ' sheet ' || coalesce(src ->> 'file', e ->> 'source', '')
        || ' (snapshot ' || (e ->> 'date') || ', ' || to_char(coalesce((src ->> 'units')::int, (e ->> 'units')::int), 'FM999,999,999') || ' units)', 'raw');
    end if;
  end loop;
  return null;
end $$;

revoke all on function private.person(uuid), private.log_activity(text, uuid, text, text, text), private.on_profile_insert(),
  private.on_profile_update(), private.on_project_change(), private.on_catalog_change() from public, anon, authenticated;

create trigger activity_profile_insert after insert on public.profiles for each row execute function private.on_profile_insert();
create trigger activity_profile_update after update on public.profiles for each row execute function private.on_profile_update();
create trigger activity_project after insert or update or delete on public.projects for each row execute function private.on_project_change();
create trigger activity_catalog after insert or update on public.market_catalog for each row execute function private.on_catalog_change();

alter publication supabase_realtime add table public.activity;
