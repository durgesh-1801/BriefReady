-- BriefReady Round 3 — Phase 3.1 RLS & Trigger Verification Script
-- Run against a disposable Supabase/PostgreSQL database after applying 001_phase3_projects.sql.
-- Executed inside a single rolled-back transaction so no test data persists.
--
-- Prerequisites:
-- - Run as an elevated role (e.g. Supabase SQL Editor / postgres) so auth.users can be seeded.
-- - Requires standard Supabase GoTrue auth.users schema (id, instance_id, aud, role, email, etc.).
-- - Every negative test tracks an explicit v_blocked boolean so a FAIL exception can NEVER be swallowed.

begin;

-- Seed two disposable auth users with standard Supabase Auth columns.
insert into auth.users (
  id,
  instance_id,
  aud,
  role,
  email,
  encrypted_password,
  email_confirmed_at,
  raw_app_meta_data,
  raw_user_meta_data,
  created_at,
  updated_at
)
values
  (
    '11111111-1111-4111-8111-111111111111',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'alice-rls-test@example.com',
    '',
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    now(),
    now()
  ),
  (
    '22222222-2222-4222-8222-222222222222',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'bob-rls-test@example.com',
    '',
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    now(),
    now()
  )
on conflict (id) do nothing;

-- 1. Verify anonymous role cannot SELECT, INSERT, UPDATE, or DELETE public.projects.
set local role anon;
do $$
declare
  v_blocked boolean;
begin
  v_blocked := false;
  begin
    perform * from public.projects;
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FAIL: anon SELECT unexpectedly succeeded';
  end if;
  raise notice 'PASS: anon SELECT denied';

  v_blocked := false;
  begin
    insert into public.projects (owner_id, name, project_data)
    values ('11111111-1111-4111-8111-111111111111', 'Anon Forged', '{}'::jsonb);
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FAIL: anon INSERT unexpectedly succeeded';
  end if;
  raise notice 'PASS: anon INSERT denied';

  v_blocked := false;
  begin
    update public.projects set name = 'Anon Updated';
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FAIL: anon UPDATE unexpectedly succeeded';
  end if;
  raise notice 'PASS: anon UPDATE denied';

  v_blocked := false;
  begin
    delete from public.projects;
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FAIL: anon DELETE unexpectedly succeeded';
  end if;
  raise notice 'PASS: anon DELETE denied';
end $$;
reset role;

-- 2. Act as Alice (authenticated): insert, read, and verify immutability/constraints.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);

insert into public.projects (id, owner_id, name, project_data)
values (
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  '11111111-1111-4111-8111-111111111111',
  'Alice Private Brief',
  '{"originalRequest":"Build a website."}'::jsonb
);

do $$
declare
  v_blocked boolean;
  v_count integer;
  v_orig_created timestamptz;
begin
  select count(*), min(created_at)
    into v_count, v_orig_created
    from public.projects
    where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  if v_count <> 1 then
    raise exception 'FAIL: Alice cannot read own project';
  end if;
  raise notice 'PASS: Alice inserted and read own project';

  -- Cross-owner INSERT must be blocked by RLS.
  v_blocked := false;
  begin
    insert into public.projects (owner_id, name, project_data)
    values ('22222222-2222-4222-8222-222222222222', 'Spoofed Bob Project', '{}'::jsonb);
  exception when insufficient_privilege or check_violation then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FAIL: Alice inserted project owned by Bob';
  end if;
  raise notice 'PASS: Cross-owner INSERT blocked by RLS';

  -- owner_id immutability (cannot swallow FAIL exception).
  v_blocked := false;
  begin
    update public.projects
      set owner_id = '22222222-2222-4222-8222-222222222222',
          revision = revision + 1
      where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  exception when raise_exception or insufficient_privilege or check_violation then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FAIL: Alice reassigned owner_id to Bob';
  end if;
  raise notice 'PASS: owner_id immutability enforced';

  -- id immutability.
  v_blocked := false;
  begin
    update public.projects
      set id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          revision = revision + 1
      where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  exception when raise_exception or insufficient_privilege or check_violation then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FAIL: Alice changed project id';
  end if;
  raise notice 'PASS: project id immutability enforced';

  -- created_at immutability.
  v_blocked := false;
  begin
    update public.projects
      set created_at = v_orig_created - interval '1 day',
          revision = revision + 1
      where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  exception when raise_exception then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FAIL: Alice changed project created_at';
  end if;
  raise notice 'PASS: created_at immutability enforced';

  -- originalRequest immutability once analyzed (overwrite).
  v_blocked := false;
  begin
    update public.projects
      set project_data = '{"originalRequest":"Rewritten request."}'::jsonb,
          revision = revision + 1
      where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  exception when raise_exception then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FAIL: Alice rewrote originalRequest after analysis';
  end if;
  raise notice 'PASS: originalRequest immutability enforced (overwrite)';

  -- originalRequest immutability once analyzed (key removal with empty JSON object).
  v_blocked := false;
  begin
    update public.projects
      set project_data = '{}'::jsonb,
          revision = revision + 1
      where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  exception when raise_exception then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FAIL: Alice removed originalRequest after analysis';
  end if;
  raise notice 'PASS: originalRequest immutability enforced (key removal)';

  -- Skipped revision number must be rejected.
  v_blocked := false;
  begin
    update public.projects
      set name = 'Skipped Revision',
          revision = 5
      where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  exception when raise_exception then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FAIL: Alice skipped revision from 1 to 5';
  end if;
  raise notice 'PASS: skipped revision rejected';

  -- Schema version constraint.
  v_blocked := false;
  begin
    insert into public.projects (owner_id, name, schema_version, project_data)
    values ('11111111-1111-4111-8111-111111111111', 'Bad Schema', 2, '{}'::jsonb);
  exception when check_violation then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FAIL: schema_version = 2 unexpectedly accepted';
  end if;
  raise notice 'PASS: schema_version constraint enforced';

  -- project_data serialized JSON byte-size constraint (> 512 KB UTF-8).
  -- 530,000 ASCII chars serialize to >524,288 bytes regardless of TOAST compression.
  v_blocked := false;
  begin
    insert into public.projects (owner_id, name, project_data)
    values (
      '11111111-1111-4111-8111-111111111111',
      'Oversized Payload',
      jsonb_build_object('originalRequest', repeat('x', 530000))
    );
  exception when check_violation then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FAIL: >512 KB project_data unexpectedly accepted';
  end if;
  raise notice 'PASS: project_data size constraint (>512 KB) enforced';
end $$;

-- 3. Act as Bob (authenticated): verify full isolation from Alice's project.
select set_config('request.jwt.claims', '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}', true);

do $$
declare
  v_count integer;
begin
  select count(*) into v_count from public.projects where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  if v_count <> 0 then
    raise exception 'FAIL: Bob read Alice project';
  end if;
  raise notice 'PASS: Bob cannot SELECT Alice project';

  update public.projects
    set name = 'Hacked by Bob', revision = 2
    where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  get diagnostics v_count = row_count;
  if v_count <> 0 then
    raise exception 'FAIL: Bob updated Alice project';
  end if;
  raise notice 'PASS: Bob cannot UPDATE Alice project';

  delete from public.projects where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  get diagnostics v_count = row_count;
  if v_count <> 0 then
    raise exception 'FAIL: Bob deleted Alice project';
  end if;
  raise notice 'PASS: Bob cannot DELETE Alice project';
end $$;

-- 4. Back to Alice: verify optimistic revision check, blank name rejection, and delete.
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);

do $$
declare
  v_blocked boolean;
  v_count integer;
begin
  update public.projects
    set name = 'Alice Renamed', revision = 2
    where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and revision = 1;
  get diagnostics v_count = row_count;
  if v_count <> 1 then
    raise exception 'FAIL: Alice valid revision update failed';
  end if;
  raise notice 'PASS: Alice updated own project with expected revision';

  -- Stale revision update affects 0 rows.
  update public.projects
    set name = 'Alice Stale', revision = 2
    where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and revision = 1;
  get diagnostics v_count = row_count;
  if v_count <> 0 then
    raise exception 'FAIL: Stale revision update unexpectedly succeeded';
  end if;
  raise notice 'PASS: Stale revision update blocked';

  -- Blank name constraint.
  v_blocked := false;
  begin
    update public.projects
      set name = '   ', revision = 3
      where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and revision = 2;
  exception when check_violation then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FAIL: Blank name update unexpectedly succeeded';
  end if;
  raise notice 'PASS: Blank project name rejected';

  delete from public.projects where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  get diagnostics v_count = row_count;
  if v_count <> 1 then
    raise exception 'FAIL: Alice could not delete own project';
  end if;
  raise notice 'PASS: Alice deleted own project';
end $$;

rollback;
