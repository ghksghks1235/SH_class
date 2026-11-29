begin;
alter table public.lesson_files add column if not exists description text;
-- Earlier edits stored descriptions in name. Preserve labels that do not look like PDF filenames.
update public.lesson_files set description = name
where description is null and name !~* '\.pdf$';
notify pgrst, 'reload schema';
commit;
