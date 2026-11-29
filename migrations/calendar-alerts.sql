begin;
alter table public.lessons add column if not exists show_in_alerts boolean not null default false;
alter table public.lessons add column if not exists created_at timestamptz;
alter table public.lessons alter column created_at set default now();
alter table public.notices add column if not exists show_in_alerts boolean not null default false;
notify pgrst, 'reload schema';
commit;
