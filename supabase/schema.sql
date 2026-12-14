-- =============================================================================
-- Attendance Tracker Database Schema for Supabase
-- =============================================================================

-- 1. Profiles table (linked to auth.users)
create table if not exists public.profiles (
  id uuid references auth.users on delete cascade primary key,
  email text not null,
  full_name text,
  role text not null default 'member' check (role in ('member', 'admin')),
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "Users can view their own profile"
  on public.profiles for select
  to authenticated
  using ((select auth.uid()) = id);

create policy "Users can update their own profile"
  on public.profiles for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- Automatically create a profile row when a new user signs up
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1))
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- 2. Attendance records table
create table if not exists public.attendance_records (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references auth.users on delete cascade not null,
  work_date date not null default current_date,
  check_in timestamptz not null default now(),
  check_out timestamptz,
  status text not null default 'present' check (status in ('present', 'late', 'remote', 'half_day')),
  notes text,
  created_at timestamptz not null default now(),
  unique (user_id, work_date)
);

alter table public.attendance_records enable row level security;

create policy "Users can view their own attendance"
  on public.attendance_records for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can insert their own attendance"
  on public.attendance_records for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users can update their own attendance"
  on public.attendance_records for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create index if not exists idx_attendance_user_date
  on public.attendance_records (user_id, work_date desc);

-- 3. Students roster table (for CSV upload: roll_no, batch_no, name)
create table if not exists public.students (
  roll_no text primary key,
  batch_no text not null,
  name text not null,
  created_at timestamptz not null default now()
);

alter table public.students enable row level security;

create or replace function public.verify_student_roster(
  p_roll_no text,
  p_batch_no text
)
returns text
language plpgsql
security definer set search_path = ''
as $$
declare
  v_name text;
begin
  select s.name
    into v_name
  from public.students s
  where lower(trim(s.roll_no)) = lower(trim(p_roll_no))
    and trim(s.batch_no) = trim(p_batch_no)
  limit 1;

  return v_name;
end;
$$;

grant execute on function public.verify_student_roster(text, text) to anon, authenticated;
