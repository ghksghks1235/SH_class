-- Run once in a new, empty SH Class Supabase project.
begin;

create extension if not exists pgcrypto with schema extensions;
create schema if not exists private;
create table private.admins (user_id uuid primary key references auth.users on delete cascade);
create table public.classes (
  id uuid primary key default gen_random_uuid(), name text not null check (length(trim(name)) > 0),
  opened_on date not null default current_date, closed_at timestamptz
);
create table private.class_codes (class_id uuid primary key references public.classes on delete cascade, code_hash text unique not null);
create table private.class_sessions (user_id uuid primary key references auth.users on delete cascade, class_id uuid not null references public.classes on delete cascade, expires_at timestamptz not null);
create table private.code_attempts (user_id uuid primary key references auth.users on delete cascade, window_start timestamptz not null, attempts int not null);
create table public.lessons (
  id uuid primary key default gen_random_uuid(), class_id uuid not null references public.classes on delete cascade,
  lesson_date date not null, kind text not null check (kind in ('현행','창의')), published boolean not null default true,
  unique(class_id, lesson_date, kind)
);
create table public.homework (
  id uuid primary key default gen_random_uuid(), lesson_id uuid not null references public.lessons on delete cascade,
  body text not null check (length(trim(body)) > 0), due_date date, position int not null
);
create table public.lesson_files (
  path text primary key, lesson_id uuid not null references public.lessons on delete cascade,
  name text not null, position int not null
);
create table public.notices (
  id uuid primary key default gen_random_uuid(), title text not null, body text not null default '',
  kind text not null check (kind in ('일반','평가')), event_date date, published boolean not null default true,
  created_at timestamptz not null default now(), check (kind <> '평가' or event_date is not null)
);
create table public.notice_classes (
  notice_id uuid references public.notices on delete cascade, class_id uuid references public.classes on delete cascade,
  primary key (notice_id, class_id)
);
create table public.textbooks (id uuid primary key default gen_random_uuid(), name text not null unique);
create table public.units (
  id uuid primary key default gen_random_uuid(), textbook_id uuid not null references public.textbooks,
  number int not null check (number > 0), unique (textbook_id, number)
);
create table public.concept_posts (
  id uuid primary key default gen_random_uuid(), unit_id uuid not null references public.units,
  title text not null, body text not null default '', published boolean not null default true, created_at timestamptz not null default now()
);
create table public.concept_classes (
  post_id uuid references public.concept_posts on delete cascade, class_id uuid references public.classes on delete cascade,
  primary key (post_id, class_id)
);
create table public.concept_files (
  path text primary key, post_id uuid not null references public.concept_posts on delete cascade,
  name text not null, kind text not null check (kind in ('image','video')), position int not null
);

create function public.is_admin() returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from private.admins where user_id = auth.uid())
$$;
create function public.current_class() returns uuid language sql stable security definer set search_path = '' as $$
  select s.class_id from private.class_sessions s join public.classes c on c.id = s.class_id
  where s.user_id = auth.uid() and s.expires_at > now() and c.closed_at is null
$$;
create function public.join_class(input_code text) returns boolean language plpgsql security definer set search_path = '' as $$
declare selected_class uuid; attempt_count int;
begin
  if auth.uid() is null or coalesce(auth.jwt()->>'is_anonymous','false') <> 'true' then return false; end if;
  if input_code is null or length(trim(input_code)) not between 12 and 64 then return false; end if;
  insert into private.code_attempts values (auth.uid(), now(), 1)
  on conflict(user_id) do update set
    attempts = case when private.code_attempts.window_start < now() - interval '15 minutes' then 1 else private.code_attempts.attempts + 1 end,
    window_start = case when private.code_attempts.window_start < now() - interval '15 minutes' then now() else private.code_attempts.window_start end
  returning attempts into attempt_count;
  if attempt_count > 12 then return false; end if;
  select c.id into selected_class from public.classes c join private.class_codes p on p.class_id = c.id
    where c.closed_at is null and p.code_hash = encode(extensions.digest(upper(trim(input_code)), 'sha256'), 'hex') for share of c;
  if selected_class is null then return false; end if;
  insert into private.class_sessions values(auth.uid(), selected_class, now() + interval '30 days')
  on conflict(user_id) do update set class_id = excluded.class_id, expires_at = excluded.expires_at;
  return true;
end $$;
create function public.rotate_class_code(target_class uuid) returns text language plpgsql security definer set search_path = '' as $$
declare new_code text := upper(encode(extensions.gen_random_bytes(9), 'hex'));
begin
  if not public.is_admin() then raise exception 'Forbidden'; end if;
  perform 1 from public.classes where id = target_class and closed_at is null for update;
  if not found then raise exception 'Class is closed or unavailable'; end if;
  insert into private.class_codes values(target_class, encode(extensions.digest(new_code, 'sha256'), 'hex'))
  on conflict(class_id) do update set code_hash = excluded.code_hash;
  delete from private.class_sessions where class_id = target_class;
  return new_code;
end $$;

do $$ declare t text; begin
  foreach t in array array['classes','lessons','homework','lesson_files','notices','notice_classes','textbooks','units','concept_posts','concept_classes','concept_files'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create policy admin_all on public.%I for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))', t);
  end loop;
end $$;
create policy student_read on public.classes for select to authenticated using (id = (select public.current_class()));
create policy student_read on public.lessons for select to authenticated using (published and class_id = (select public.current_class()));
create policy student_read on public.homework for select to authenticated using (exists(select 1 from public.lessons l where l.id = lesson_id));
create policy student_read on public.lesson_files for select to authenticated using (exists(select 1 from public.lessons l where l.id = lesson_id));
create policy student_read on public.notice_classes for select to authenticated using (class_id = (select public.current_class()));
create policy student_read on public.notices for select to authenticated using (published and exists(select 1 from public.notice_classes n where n.notice_id = notices.id));
create policy student_read on public.concept_classes for select to authenticated using (class_id = (select public.current_class()));
create policy student_read on public.concept_posts for select to authenticated using (published and exists(select 1 from public.concept_classes c where c.post_id = concept_posts.id));
create policy student_read on public.concept_files for select to authenticated using (exists(select 1 from public.concept_posts p where p.id = post_id));
create policy student_read on public.units for select to authenticated using (exists(select 1 from public.concept_posts p where p.unit_id = units.id));
create policy student_read on public.textbooks for select to authenticated using (exists(select 1 from public.units u where u.textbook_id = textbooks.id));

insert into storage.buckets (id, name, public) values ('sh-materials','sh-materials',false);
create policy sh_admin_files on storage.objects for all to authenticated
  using (bucket_id = 'sh-materials' and (select public.is_admin()))
  with check (bucket_id = 'sh-materials' and (select public.is_admin()));
create policy sh_student_files on storage.objects for select to authenticated using (
  bucket_id = 'sh-materials' and (
    exists(select 1 from public.lesson_files f where f.path = storage.objects.name) or
    exists(select 1 from public.concept_files f where f.path = storage.objects.name)
  )
);
create function public.save_homework(target_lesson uuid, tasks jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Forbidden'; end if;
  perform 1 from public.lessons where id = target_lesson for update;
  if not found then raise exception 'Lesson unavailable'; end if;
  delete from public.homework where lesson_id = target_lesson;
  insert into public.homework(lesson_id,body,due_date,position)
    select target_lesson, x.body, x.due_date, x.position
    from jsonb_to_recordset(tasks) as x(body text,due_date date,position int);
end $$;
create function public.clear_class_links(target_class uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare affected_notices uuid[];
begin
  if not public.is_admin() then raise exception 'Forbidden'; end if;
  perform 1 from public.classes where id = target_class and closed_at is not null for update;
  if not found then raise exception 'Class must be closed first'; end if;
  select array_agg(notice_id) into affected_notices from public.notice_classes where class_id = target_class;
  delete from public.notice_classes where class_id = target_class;
  delete from public.notices n where n.id = any(affected_notices)
    and not exists(select 1 from public.notice_classes nc where nc.notice_id = n.id);
  delete from public.concept_classes where class_id = target_class;
  delete from private.class_sessions where class_id = target_class;
  delete from private.class_codes where class_id = target_class;
end $$;
revoke execute on function public.is_admin(), public.current_class(), public.join_class(text), public.rotate_class_code(uuid), public.save_homework(uuid,jsonb), public.clear_class_links(uuid) from public, anon;
grant execute on function public.is_admin(), public.current_class(), public.join_class(text), public.rotate_class_code(uuid), public.save_homework(uuid,jsonb), public.clear_class_links(uuid) to authenticated;
insert into public.classes(name) values ('6MS3'), ('6TS1');

create or replace function public.join_class(input_code text) returns boolean language plpgsql security definer set search_path = '' as $$
declare selected_class uuid; attempt_count int;
begin
  if auth.uid() is null or coalesce(auth.jwt()->>'is_anonymous','false') <> 'true' then return false; end if;
  if input_code is null or length(trim(input_code)) not between 4 and 64 then return false; end if;
  insert into private.code_attempts values (auth.uid(), now(), 1)
  on conflict(user_id) do update set
    attempts = case when private.code_attempts.window_start < now() - interval '15 minutes' then 1 else private.code_attempts.attempts + 1 end,
    window_start = case when private.code_attempts.window_start < now() - interval '15 minutes' then now() else private.code_attempts.window_start end
  returning attempts into attempt_count;
  if attempt_count > 12 then return false; end if;
  select c.id into selected_class from public.classes c join private.class_codes p on p.class_id = c.id
    where c.closed_at is null and p.code_hash = encode(extensions.digest(upper(trim(input_code)), 'sha256'), 'hex') for share of c;
  if selected_class is null then return false; end if;
  insert into private.class_sessions values(auth.uid(), selected_class, now() + interval '30 days')
  on conflict(user_id) do update set class_id = excluded.class_id, expires_at = excluded.expires_at;
  return true;
end $$;
create or replace function public.set_class_code(target_class uuid, input_code text)
returns void language plpgsql security definer set search_path = '' as $$
declare normalized_code text := upper(trim(input_code)); new_hash text;
begin
  if not public.is_admin() then raise exception 'Forbidden'; end if;
  if normalized_code is null or normalized_code !~ '^[A-Z0-9-]{4,64}$' then
    raise exception '영문·숫자·하이픈으로 4~64자를 입력해줘.';
  end if;
  perform 1 from public.classes where id = target_class and closed_at is null for update;
  if not found then raise exception '운영 중인 반을 선택해줘.'; end if;
  new_hash := encode(extensions.digest(normalized_code, 'sha256'), 'hex');
  insert into private.class_codes values(target_class, new_hash)
  on conflict(class_id) do update set code_hash = excluded.code_hash
  where private.class_codes.code_hash is distinct from excluded.code_hash;
  if found then
    delete from private.class_sessions where class_id = target_class;
  end if;
exception when unique_violation then
  raise exception '다른 반에서 이미 사용 중인 코드야.';
end $$;
revoke execute on function public.set_class_code(uuid,text) from public, anon;
grant execute on function public.set_class_code(uuid,text) to authenticated;

alter table public.lessons add column if not exists show_in_alerts boolean not null default false;
alter table public.lessons add column if not exists created_at timestamptz;
alter table public.lessons alter column created_at set default now();
alter table public.notices add column if not exists show_in_alerts boolean not null default false;


alter table public.lesson_files add column if not exists description text;
-- Earlier edits stored descriptions in name. Preserve labels that do not look like PDF filenames.
update public.lesson_files set description = name
where description is null and name !~* '\.pdf$';


notify pgrst, 'reload schema';
commit;
