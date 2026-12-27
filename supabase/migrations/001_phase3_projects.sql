-- BriefReady Round 3 — Phase 3 Migration
-- Scope: Authenticated private project workspaces ONLY.
-- Explicitly excluded from Phase 3: share_links, comments, team roles.

create extension if not exists pgcrypto;

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  schema_version integer not null default 1,
  revision integer not null default 1,
  project_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint projects_name_length_chk
    check (char_length(btrim(name)) between 1 and 120),
  constraint projects_schema_version_chk
    check (schema_version = 1),
  constraint projects_revision_positive_chk
    check (revision >= 1),
  constraint projects_data_object_chk
    check (jsonb_typeof(project_data) = 'object'),
  constraint projects_data_size_chk
    check (octet_length(project_data::text) <= 524288)
);

-- Index for owner-scoped recent project listings.
create index if not exists projects_owner_updated_idx
  on public.projects (owner_id, updated_at desc);

-- Guard immutable ownership/identity columns and enforce server timestamps
-- plus monotonic revision increments on updates.
create or replace function public.enforce_project_invariants()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.id is distinct from old.id then
    raise exception 'Project id is immutable';
  end if;

  if new.owner_id is distinct from old.owner_id then
    raise exception 'Project owner_id cannot be reassigned';
  end if;

  if new.created_at is distinct from old.created_at then
    raise exception 'Project created_at is immutable';
  end if;

  if (coalesce(old.project_data->>'originalRequest', '') <> ''
      and coalesce(new.project_data->>'originalRequest', '') is distinct from (old.project_data->>'originalRequest')) then
    raise exception 'Project originalRequest is immutable once analyzed';
  end if;

  if new.revision is distinct from old.revision + 1 then
    raise exception 'Revision conflict: expected %, got %', old.revision + 1, new.revision;
  end if;

  new.name := btrim(new.name);
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists projects_enforce_invariants on public.projects;
create trigger projects_enforce_invariants
  before update on public.projects
  for each row
  execute function public.enforce_project_invariants();

-- Normalize name and timestamps on insert.
create or replace function public.normalize_project_insert()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  new.name := btrim(new.name);
  new.created_at := now();
  new.updated_at := now();
  new.revision := 1;
  return new;
end;
$$;

drop trigger if exists projects_normalize_insert on public.projects;
create trigger projects_normalize_insert
  before insert on public.projects
  for each row
  execute function public.normalize_project_insert();

-- Trigger functions do not require caller EXECUTE privileges at DML time.
revoke execute on function public.enforce_project_invariants() from public, anon, authenticated;
revoke execute on function public.normalize_project_insert() from public, anon, authenticated;

-- Restrict table privileges explicitly: zero anonymous access.
revoke all on table public.projects from public, anon;
grant select, insert, update, delete on table public.projects to authenticated;
revoke truncate, references, trigger on table public.projects from authenticated;

-- Enforce Row Level Security.
alter table public.projects enable row level security;
alter table public.projects force row level security;

drop policy if exists projects_select_own on public.projects;
create policy projects_select_own
  on public.projects
  for select
  to authenticated
  using (auth.uid() = owner_id);

drop policy if exists projects_insert_own on public.projects;
create policy projects_insert_own
  on public.projects
  for insert
  to authenticated
  with check (auth.uid() = owner_id);

drop policy if exists projects_update_own
  on public.projects;
create policy projects_update_own
  on public.projects
  for update
  to authenticated
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

drop policy if exists projects_delete_own
  on public.projects;
create policy projects_delete_own
  on public.projects
  for delete
  to authenticated
  using (auth.uid() = owner_id);
