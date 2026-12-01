-- Question skills: the kinds of thinking a question tests (e.g. tone_attitude,
-- reading_graphs), from its subject's fixed list (artifacts/gradefarm/src/lib/
-- gamsatSkills.js). GAMSAT questions carry 1–3; other questions carry none.
-- Feedback groups a student's results (struggle_profiles) by these.

alter table public.questions add column if not exists skills text[];
alter table public.draft_questions add column if not exists skills text[];

alter table public.questions drop constraint if exists questions_skills_count_check;
alter table public.questions add constraint questions_skills_count_check
  check (skills is null or cardinality(skills) between 1 and 3);

alter table public.draft_questions drop constraint if exists draft_questions_skills_count_check;
alter table public.draft_questions add constraint draft_questions_skills_count_check
  check (skills is null or cardinality(skills) between 1 and 3);
