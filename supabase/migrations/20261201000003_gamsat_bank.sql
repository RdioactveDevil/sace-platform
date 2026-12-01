-- GAMSAT bank filling (docs/superpowers/specs/2026-12-01-gamsat-bank-design.md):
-- topic targets, stored check results and unit decisions on drafts, a GAMSAT
-- reviewer role limited to GAMSAT subjects, and a reviewed Section 2 theme bank.

-- Targets: how many questions each topic should hold (null = no target).
alter table public.curriculum_topics add column if not exists target_questions int;

-- Answer and exam-likeness check results, and a reviewer's decision on a
-- question in a unit that isn't published yet (units publish all at once).
alter table public.draft_questions add column if not exists checks jsonb;
alter table public.draft_questions add column if not exists decision text;
alter table public.draft_questions drop constraint if exists draft_questions_decision_check;
alter table public.draft_questions add constraint draft_questions_decision_check
  check (decision is null or decision in ('approve', 'reject'));

-- GAMSAT reviewers: review, edit and decide GAMSAT drafts, nothing else.
alter table public.profiles add column if not exists is_gamsat_reviewer boolean not null default false;

create or replace function public.is_gamsat_reviewer() returns boolean
  language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and is_gamsat_reviewer)
$$;

create or replace function public.gamsat_subject_names() returns setof text
  language sql stable security definer set search_path = public as $$
  select name from curricula where level_label = 'GAMSAT'
$$;

drop policy if exists draft_questions_gamsat_reviewer_select on public.draft_questions;
create policy draft_questions_gamsat_reviewer_select on public.draft_questions for select
  using (public.is_gamsat_reviewer() and subject in (select public.gamsat_subject_names()));

drop policy if exists draft_questions_gamsat_reviewer_update on public.draft_questions;
create policy draft_questions_gamsat_reviewer_update on public.draft_questions for update
  using (public.is_gamsat_reviewer() and subject in (select public.gamsat_subject_names()))
  with check (public.is_gamsat_reviewer() and subject in (select public.gamsat_subject_names()));

-- Reading live GAMSAT questions (duplicate check, live counts). Publishing is
-- done by the API, so reviewers get no insert on questions.
drop policy if exists questions_gamsat_reviewer_select on public.questions;
create policy questions_gamsat_reviewer_select on public.questions for select
  using (public.is_gamsat_reviewer() and subject in (select public.gamsat_subject_names()));

drop policy if exists passages_gamsat_reviewer_select on public.passages;
create policy passages_gamsat_reviewer_select on public.passages for select
  using (public.is_gamsat_reviewer() and curriculum_id in (select id from public.curricula where level_label = 'GAMSAT'));

-- Section 2 themes: four verified quotations on one theme, per task.
create table if not exists public.writing_themes (
  id uuid primary key default gen_random_uuid(),
  task text not null check (task in ('A', 'B')),
  theme text not null,
  quotes jsonb not null default '[]',
  status text not null default 'draft' check (status in ('draft', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid
);
alter table public.writing_themes enable row level security;

drop policy if exists writing_themes_read_approved on public.writing_themes;
create policy writing_themes_read_approved on public.writing_themes for select
  to authenticated using (status = 'approved');

drop policy if exists writing_themes_staff on public.writing_themes;
create policy writing_themes_staff on public.writing_themes for all
  using (public.is_gamsat_reviewer() or exists (select 1 from public.profiles where id = auth.uid() and is_admin))
  with check (public.is_gamsat_reviewer() or exists (select 1 from public.profiles where id = auth.uid() and is_admin));

-- Default targets (editable by admins on the bank board).
update public.curriculum_topics t set target_questions = v.target
from public.curricula c, (values
  ('GAMSAT Section 1', 'Prose', 90), ('GAMSAT Section 1', 'Poetry', 35), ('GAMSAT Section 1', 'Drama & lyrics', 20),
  ('GAMSAT Section 1', 'Comparing texts', 25), ('GAMSAT Section 1', 'Arguments', 25), ('GAMSAT Section 1', 'Visual', 45),
  ('GAMSAT Section 1', 'Diagrams', 15), ('GAMSAT Section 1', 'Short stimuli', 20), ('GAMSAT Section 1', 'Social science data', 25),
  ('GAMSAT Section 3', 'Biology', 120), ('GAMSAT Section 3', 'General Chemistry', 70), ('GAMSAT Section 3', 'Organic Chemistry', 50),
  ('GAMSAT Section 3', 'Physics', 45), ('GAMSAT Section 3', 'Quantitative reasoning', 15)
) as v(subject, topic, target)
where t.curriculum_id = c.id and c.name = v.subject and t.name = v.topic and t.target_questions is null;
