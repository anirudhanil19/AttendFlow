-- Apply after schema.sql. Keep the roster's batch identifier separate from passwords.
begin;
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.student_passwords (
  roll_no text primary key references public.students(roll_no) on delete cascade on update cascade,
  password_hash text not null
);
alter table public.student_passwords enable row level security;
revoke all on public.student_passwords from public, anon, authenticated;

create or replace function public.verify_student_roster(p_roll_no text, p_batch_no text)
returns text language sql security definer set search_path = ''
as $$
  select s.name from public.students s
  left join public.student_passwords p using (roll_no)
  where lower(trim(s.roll_no)) = lower(trim(p_roll_no))
    and case when p.password_hash is null then trim(s.batch_no) = trim(p_batch_no)
      else octet_length(trim(p_batch_no)) <= 72
        and extensions.crypt(trim(p_batch_no), p.password_hash) = p.password_hash
    end
  limit 1;
$$;

create or replace function public.change_student_password(p_roll_no text, p_current text, p_new text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  student_key text;
begin
  if p_new is null or p_current is null or trim(p_current) = ''
    or length(p_new) < 8 or octet_length(p_new) > 72
    or trim(p_new) <> p_new or p_new = trim(p_current) then
    return false;
  end if;
  select s.roll_no into student_key from public.students s
    where lower(trim(s.roll_no)) = lower(trim(p_roll_no))
    limit 1 for update;
  if student_key is null or public.verify_student_roster(student_key, p_current) is null then
    return false;
  end if;
  insert into public.student_passwords(roll_no, password_hash)
    values (student_key, extensions.crypt(p_new, extensions.gen_salt('bf', 12)))
    on conflict (roll_no) do update set password_hash = excluded.password_hash;
  return true;
end;
$$;
revoke all on function public.change_student_password(text,text,text) from public;
grant execute on function public.change_student_password(text,text,text) to anon, authenticated;
grant execute on function public.verify_student_roster(text,text) to anon, authenticated;
commit;
