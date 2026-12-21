-- Marakez Market Scan: profiles with roles, team-shared projects, RLS and realtime.
-- New accounts start as 'pending' and see nothing until an admin approves them.
-- hanaalinassef@gmail.com becomes admin automatically once its email is confirmed.

create type public.app_role as enum ('pending', 'member', 'admin');

create schema if not exists private;
grant usage on schema private to authenticated;

create or replace function private.admin_email() returns text
language sql immutable set search_path = '' as $$ select 'hanaalinassef@gmail.com'::text $$;

-- ---------- profiles ----------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null default '',
  display_name text not null default '' check (char_length(display_name) <= 80),
  role public.app_role not null default 'pending',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function private.my_role() returns public.app_role
language sql stable security definer set search_path = '' as $$
  select role from public.profiles where id = (select auth.uid())
$$;
create or replace function private.is_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.my_role() in ('member', 'admin'), false)
$$;
create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.my_role() = 'admin', false)
$$;
revoke all on function private.my_role(), private.is_member(), private.is_admin(), private.admin_email() from public;
grant execute on function private.my_role(), private.is_member(), private.is_admin() to authenticated;

-- role for an auth.users row: admin only for the owner email, and only once it is confirmed
create or replace function private.role_for(p_email text, p_confirmed timestamptz, p_current public.app_role)
returns public.app_role language sql immutable set search_path = '' as $$
  select case when lower(coalesce(p_email, '')) = private.admin_email() and p_confirmed is not null
              then 'admin'::public.app_role else coalesce(p_current, 'pending'::public.app_role) end
$$;
revoke all on function private.role_for(text, timestamptz, public.app_role) from public;

create or replace function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, display_name, role)
  values (new.id, coalesce(new.email, ''),
          left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), split_part(coalesce(new.email, ''), '@', 1)), 80),
          private.role_for(new.email, new.email_confirmed_at, 'pending'))
  on conflict (id) do nothing;
  return new;
end $$;

create or replace function private.handle_user_updated() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles
     set email = coalesce(new.email, ''),
         role = private.role_for(new.email, new.email_confirmed_at, role),
         updated_at = now()
   where id = new.id;
  return new;
end $$;
revoke all on function private.handle_new_user(), private.handle_user_updated() from public;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();
create trigger on_auth_user_updated after update of email, email_confirmed_at on auth.users
  for each row execute function private.handle_user_updated();

-- accounts that existed before this migration
insert into public.profiles (id, email, display_name, role)
select u.id, coalesce(u.email, ''), left(split_part(coalesce(u.email, ''), '@', 1), 80), private.role_for(u.email, u.email_confirmed_at, 'pending')
from auth.users u
on conflict (id) do nothing;

alter table public.profiles enable row level security;
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated; -- role and email can't be changed by users

create policy "profiles: read self or as team member" on public.profiles
  for select to authenticated using (id = (select auth.uid()) or (select private.is_member()));
create policy "profiles: edit own name" on public.profiles
  for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

create or replace function private.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$ begin new.updated_at := now(); return new; end $$;
create trigger profiles_touch before update on public.profiles
  for each row execute function private.touch_updated_at();

-- admins approve, promote or block members
create or replace function public.set_member_role(target uuid, new_role public.app_role) returns public.profiles
language plpgsql security definer set search_path = '' as $$
declare r public.profiles;
begin
  if not private.is_admin() then raise exception 'Only admins can change roles' using errcode = '42501'; end if;
  select * into r from public.profiles where id = target for update;
  if not found then raise exception 'No such member'; end if;
  if new_role <> 'admin' and lower(r.email) = private.admin_email() then raise exception 'The owner account always stays an admin'; end if;
  if new_role <> 'admin' and target = (select auth.uid()) then raise exception 'You cannot remove your own admin role'; end if;
  update public.profiles set role = new_role where id = target returning * into r;
  return r;
end $$;
revoke all on function public.set_member_role(uuid, public.app_role) from public, anon;
grant execute on function public.set_member_role(uuid, public.app_role) to authenticated;

-- ---------- projects (saved market scan setups, shared by the team) ----------
create table public.projects (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('existing', 'land')),
  name text not null check (char_length(trim(name)) between 1 and 200),
  district text not null default '' check (char_length(district) <= 120),
  state jsonb not null default '{}'::jsonb check (octet_length(state::text) < 2000000),
  author_id uuid references public.profiles (id) on delete set null,
  updated_by uuid references public.profiles (id) on delete set null,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index projects_updated_at_idx on public.projects (updated_at desc);
create index projects_author_id_idx on public.projects (author_id);
create index projects_updated_by_idx on public.projects (updated_by);

-- author, timestamps and version are set by the database, never by the browser
create or replace function private.projects_stamp() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.author_id := (select auth.uid()); new.created_at := now(); new.version := 1;
  else
    new.id := old.id; new.author_id := old.author_id; new.created_at := old.created_at; new.version := old.version + 1;
  end if;
  new.updated_by := (select auth.uid()); new.updated_at := now();
  return new;
end $$;
create trigger projects_stamp before insert or update on public.projects
  for each row execute function private.projects_stamp();

alter table public.projects enable row level security;
revoke all on public.projects from anon, authenticated;
grant select, insert, update, delete on public.projects to authenticated;

create policy "projects: team reads" on public.projects
  for select to authenticated using ((select private.is_member()));
create policy "projects: team creates" on public.projects
  for insert to authenticated with check ((select private.is_member()));
create policy "projects: team edits" on public.projects
  for update to authenticated using ((select private.is_member())) with check ((select private.is_member()));
create policy "projects: author or admin deletes" on public.projects
  for delete to authenticated using (author_id = (select auth.uid()) or (select private.is_admin()));

-- ---------- realtime ----------
alter publication supabase_realtime add table public.projects, public.profiles;
