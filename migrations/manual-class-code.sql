begin;
create or replace function public.join_class(input_code text) returns boolean language plpgsql security definer set search_path = '' as $$
declare selected_class uuid; attempt_count int;
begin
  if auth.uid() is null or coalesce(auth.jwt()->>'is_anonymous','false') <> 'true' then return false; end if;
  if input_code is null or length(trim(input_code)) not between 8 and 64 then return false; end if;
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
  if normalized_code is null or normalized_code !~ '^[A-Z0-9-]{8,64}$' then
    raise exception '영문·숫자·하이픈으로 8~64자를 입력해줘.';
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
commit;
