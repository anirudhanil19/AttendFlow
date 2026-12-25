-- =============================================================================
-- AttendFlow: Timetable Management, Server-Side Admin Permissions & Audit Log
-- Apply in Supabase SQL Editor after schema.sql and existing roster/auth RPCs.
-- =============================================================================
begin;

-- 1. Server-side admin sessions (issued only after verifying credentials)
create table if not exists public.admin_sessions (
  token uuid primary key default gen_random_uuid(),
  username text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours')
);
alter table public.admin_sessions enable row level security;
revoke all on public.admin_sessions from public, anon, authenticated;

create or replace function public.create_admin_session(
  p_username text,
  p_password text
)
returns jsonb
language plpgsql
security definer set search_path = ''
as $$
declare
  v_name text;
  v_token uuid;
begin
  select public.verify_admin_login(p_username, p_password) into v_name;
  if v_name is null then
    return null;
  end if;

  delete from public.admin_sessions where expires_at < now();

  insert into public.admin_sessions (username, expires_at)
  values (lower(trim(p_username)), now() + interval '24 hours')
  returning token into v_token;

  return jsonb_build_object(
    'username', lower(trim(p_username)),
    'name', v_name,
    'token', v_token
  );
end;
$$;

revoke all on function public.create_admin_session(text, text) from public;
grant execute on function public.create_admin_session(text, text) to anon, authenticated;

create or replace function public.assert_admin(
  p_admin_username text,
  p_admin_token uuid default null
)
returns void
language plpgsql
security definer set search_path = ''
as $$
begin
  if p_admin_token is null or not exists (
    select 1
    from public.admin_sessions s
    where s.token = p_admin_token
      and lower(trim(s.username)) = lower(trim(coalesce(p_admin_username, '')))
      and s.expires_at > now()
  ) then
    raise exception 'Unauthorized admin session' using errcode = '42501';
  end if;
end;
$$;

revoke all on function public.assert_admin(text, uuid) from public, anon, authenticated;

-- 2. Published timetables (no default rows; empty until admin publishes)
create table if not exists public.timetables (
  id uuid primary key default gen_random_uuid(),
  effective_date date not null,
  title text not null default 'Class Timetable',
  source_file text,
  schedule jsonb not null,
  published_by text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.timetables enable row level security;
revoke all on public.timetables from public, anon, authenticated;

create index if not exists idx_timetables_effective
  on public.timetables (is_active, effective_date desc, created_at desc);

-- 3. Immutable administrative audit log
create table if not exists public.admin_audit_logs (
  id uuid primary key default gen_random_uuid(),
  admin_username text not null,
  action text not null,
  target_roll_no text,
  target_date date,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.admin_audit_logs enable row level security;
revoke all on public.admin_audit_logs from public, anon, authenticated;

create index if not exists idx_admin_audit_created
  on public.admin_audit_logs (created_at desc);

-- 4. Public read: get active timetable effective on or before p_date
create or replace function public.get_active_timetable(
  p_date date default current_date
)
returns jsonb
language sql
security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', t.id,
    'effectiveDate', t.effective_date,
    'title', t.title,
    'sourceFile', t.source_file,
    'schedule', t.schedule,
    'publishedBy', t.published_by,
    'createdAt', t.created_at
  )
  from public.timetables t
  where t.is_active = true
    and t.effective_date <= coalesce(p_date, current_date)
  order by t.effective_date desc, t.created_at desc
  limit 1;
$$;

grant execute on function public.get_active_timetable(date) to anon, authenticated;

-- 5. Admin RPC: list all timetables
create or replace function public.list_timetables(
  p_admin_username text,
  p_admin_token uuid default null
)
returns jsonb
language plpgsql
security definer set search_path = ''
as $$
declare
  v_result jsonb;
begin
  perform public.assert_admin(p_admin_username, p_admin_token);
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id,
    'effectiveDate', t.effective_date,
    'title', t.title,
    'sourceFile', t.source_file,
    'schedule', t.schedule,
    'publishedBy', t.published_by,
    'isActive', t.is_active,
    'createdAt', t.created_at
  ) order by t.effective_date desc, t.created_at desc), '[]'::jsonb)
  into v_result
  from public.timetables t
  where t.is_active = true;
  return v_result;
end;
$$;

revoke all on function public.list_timetables(text, uuid) from public;
grant execute on function public.list_timetables(text, uuid) to anon, authenticated;

-- 6. Admin RPC: publish or replace timetable with an effective date
create or replace function public.publish_timetable(
  p_admin_username text,
  p_effective_date date,
  p_title text,
  p_source_file text,
  p_schedule jsonb,
  p_admin_token uuid default null
)
returns jsonb
language plpgsql
security definer set search_path = ''
as $$
declare
  v_row public.timetables;
  v_replaced boolean;
begin
  perform public.assert_admin(p_admin_username, p_admin_token);

  if p_effective_date is null or jsonb_typeof(p_schedule) <> 'object' then
    raise exception 'Invalid timetable payload';
  end if;

  select exists (
    select 1 from public.timetables where is_active = true and effective_date = p_effective_date
  ) into v_replaced;

  update public.timetables
  set is_active = false
  where is_active = true and effective_date = p_effective_date;

  insert into public.timetables (effective_date, title, source_file, schedule, published_by)
  values (
    p_effective_date,
    coalesce(nullif(trim(p_title), ''), 'Class Timetable'),
    nullif(trim(coalesce(p_source_file, '')), ''),
    p_schedule,
    lower(trim(p_admin_username))
  )
  returning * into v_row;

  insert into public.admin_audit_logs (admin_username, action, target_date, details)
  values (
    lower(trim(p_admin_username)),
    case when v_replaced then 'replace_timetable' else 'publish_timetable' end,
    p_effective_date,
    jsonb_build_object('timetable_id', v_row.id, 'title', v_row.title, 'source_file', v_row.source_file)
  );

  return jsonb_build_object(
    'id', v_row.id,
    'effectiveDate', v_row.effective_date,
    'title', v_row.title,
    'sourceFile', v_row.source_file,
    'schedule', v_row.schedule,
    'publishedBy', v_row.published_by,
    'createdAt', v_row.created_at
  );
end;
$$;

revoke all on function public.publish_timetable(text, date, text, text, jsonb, uuid) from public;
grant execute on function public.publish_timetable(text, date, text, text, jsonb, uuid) to anon, authenticated;

-- 7. Admin RPC: delete timetable
create or replace function public.delete_timetable(
  p_admin_username text,
  p_id uuid,
  p_admin_token uuid default null
)
returns boolean
language plpgsql
security definer set search_path = ''
as $$
declare
  v_date date;
begin
  perform public.assert_admin(p_admin_username, p_admin_token);
  update public.timetables
  set is_active = false
  where id = p_id and is_active = true
  returning effective_date into v_date;

  if v_date is null then
    return false;
  end if;

  insert into public.admin_audit_logs (admin_username, action, target_date, details)
  values (
    lower(trim(p_admin_username)),
    'delete_timetable',
    v_date,
    jsonb_build_object('timetable_id', p_id)
  );
  return true;
end;
$$;

revoke all on function public.delete_timetable(text, uuid, uuid) from public;
grant execute on function public.delete_timetable(text, uuid, uuid) to anon, authenticated;

-- 8. Admin RPC: update an individual period for a student & log audit entry
create or replace function public.admin_update_student_period(
  p_admin_username text,
  p_roll_no text,
  p_date date,
  p_period_index int,
  p_status text,
  p_note text default null,
  p_admin_token uuid default null
)
returns jsonb
language plpgsql
security definer set search_path = ''
as $$
declare
  v_state jsonb;
  v_daily jsonb;
  v_date_key text;
  v_day jsonb;
  v_periods jsonb;
  v_prev_status text;
  v_new_periods jsonb := '[]'::jsonb;
  v_all_unmarked boolean := true;
  v_i int;
  v_item text;
begin
  perform public.assert_admin(p_admin_username, p_admin_token);

  if p_period_index < 0 or p_period_index > 6 then
    raise exception 'Period index must be between 0 and 6';
  end if;

  if p_status not in ('present', 'absent', 'od', 'not_marked') then
    raise exception 'Invalid period status: %', p_status;
  end if;

  select coalesce(public.get_tracker_state(p_roll_no), '{}'::jsonb) into v_state;
  v_daily := coalesce(v_state -> 'dailyAttendance', '{}'::jsonb);
  v_date_key := to_char(p_date, 'YYYY-MM-DD');
  v_day := coalesce(v_daily -> v_date_key, '{}'::jsonb);
  v_periods := coalesce(v_day -> 'periods', '[]'::jsonb);

  for v_i in 0..6 loop
    if v_i = p_period_index then
      v_prev_status := coalesce(v_periods ->> v_i, 'not_marked');
      v_item := p_status;
    else
      v_item := coalesce(v_periods ->> v_i, 'not_marked');
      if v_item not in ('present', 'absent', 'od', 'not_marked') then
        v_item := 'not_marked';
      end if;
    end if;
    if v_item <> 'not_marked' then
      v_all_unmarked := false;
    end if;
    v_new_periods := v_new_periods || to_jsonb(v_item);
  end loop;

  if v_all_unmarked and nullif(trim(coalesce(p_note, v_day ->> 'note', '')), '') is null then
    v_daily := v_daily - v_date_key;
  else
    v_day := jsonb_set(v_day, '{periods}', v_new_periods, true);
    if p_note is not null then
      v_day := jsonb_set(v_day, '{note}', to_jsonb(p_note), true);
    end if;
    v_daily := jsonb_set(v_daily, array[v_date_key], v_day, true);
  end if;

  v_state := jsonb_set(v_state, '{dailyAttendance}', v_daily, true);
  perform public.save_tracker_state(p_roll_no, v_state);

  insert into public.admin_audit_logs (admin_username, action, target_roll_no, target_date, details)
  values (
    lower(trim(p_admin_username)),
    'update_student_attendance',
    trim(p_roll_no),
    p_date,
    jsonb_build_object(
      'period', p_period_index + 1,
      'previous_status', v_prev_status,
      'new_status', p_status,
      'note', p_note
    )
  );

  return v_state;
end;
$$;

revoke all on function public.admin_update_student_period(text, text, date, int, text, text, uuid) from public;
grant execute on function public.admin_update_student_period(text, text, date, int, text, text, uuid) to anon, authenticated;

-- 9. Admin RPC: fetch recent audit log entries
create or replace function public.get_admin_audit_logs(
  p_admin_username text,
  p_limit int default 50,
  p_admin_token uuid default null
)
returns jsonb
language plpgsql
security definer set search_path = ''
as $$
declare
  v_result jsonb;
begin
  perform public.assert_admin(p_admin_username, p_admin_token);
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', l.id,
    'adminUsername', l.admin_username,
    'action', l.action,
    'targetRollNo', l.target_roll_no,
    'targetDate', l.target_date,
    'details', l.details,
    'createdAt', l.created_at
  ) order by l.created_at desc), '[]'::jsonb)
  into v_result
  from (
    select *
    from public.admin_audit_logs
    order by created_at desc
    limit greatest(1, least(coalesce(p_limit, 50), 200))
  ) l;
  return v_result;
end;
$$;

revoke all on function public.get_admin_audit_logs(text, int, uuid) from public;
grant execute on function public.get_admin_audit_logs(text, int, uuid) to anon, authenticated;

commit;
