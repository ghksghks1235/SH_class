begin;
alter table private.class_codes add column if not exists display_code text;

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
  insert into private.class_codes (class_id, code_hash, display_code)
  values(target_class, new_hash, normalized_code)
  on conflict(class_id) do update set code_hash = excluded.code_hash, display_code = excluded.display_code
  where private.class_codes.code_hash is distinct from excluded.code_hash;
  if found then
    delete from private.class_sessions where class_id = target_class;
  else
    update private.class_codes set display_code = normalized_code
    where class_id = target_class and display_code is distinct from normalized_code;
  end if;
exception when unique_violation then
  raise exception '다른 반에서 이미 사용 중인 코드야.';
end $$;
revoke execute on function public.set_class_code(uuid,text) from public, anon;
grant execute on function public.set_class_code(uuid,text) to authenticated;

create or replace function public.rotate_class_code(target_class uuid) returns text language plpgsql security definer set search_path = '' as $$
declare new_code text := upper(encode(extensions.gen_random_bytes(9), 'hex'));
begin
  if not public.is_admin() then raise exception 'Forbidden'; end if;
  perform 1 from public.classes where id = target_class and closed_at is null for update;
  if not found then raise exception 'Class is closed or unavailable'; end if;
  insert into private.class_codes (class_id, code_hash, display_code)
  values(target_class, encode(extensions.digest(new_code, 'sha256'), 'hex'), new_code)
  on conflict(class_id) do update set code_hash = excluded.code_hash, display_code = excluded.display_code;
  delete from private.class_sessions where class_id = target_class;
  return new_code;
end $$;

create or replace function public.get_current_class_codes()
returns table(class_id uuid, code text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Forbidden'; end if;
  return query
    select p.class_id, p.display_code
    from private.class_codes p
    join public.classes c on c.id = p.class_id
    where c.closed_at is null and p.display_code is not null;
end $$;
revoke execute on function public.get_current_class_codes() from public, anon;
grant execute on function public.get_current_class_codes() to authenticated;
commit;
