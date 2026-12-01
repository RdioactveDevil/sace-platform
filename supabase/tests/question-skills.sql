-- Question skills: questions and review-queue drafts hold 1–3 skill ids, or
-- none; an empty list or more than three is refused; the migration can run
-- twice.
--
-- Runs against a scratch Postgres with just the tables involved:
--   psql -v ON_ERROR_STOP=1 -f <this file> -v migration=<path to the migration>
-- Fails (raises) on the first broken rule; prints PASS at the end.

create table public.questions (id text primary key);
create table public.draft_questions (id uuid primary key default gen_random_uuid());

\i :migration
\i :migration

do $$
declare ok boolean;
begin
  insert into public.questions (id, skills) values ('q1', '{tone_attitude}'), ('q2', null);
  insert into public.draft_questions (skills) values ('{main_idea,inference,writers_purpose}'), (null);

  ok := false;
  begin insert into public.questions (id, skills) values ('q3', '{}');
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FAIL: an empty skill list was accepted on questions'; end if;

  ok := false;
  begin insert into public.draft_questions (skills) values ('{a,b,c,d}');
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FAIL: four skills were accepted on draft_questions'; end if;

  raise notice 'PASS';
end $$;
