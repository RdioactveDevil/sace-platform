-- GAMSAT feedback dashboard (docs/superpowers/specs/2026-12-02-gamsat-feedback-design.md):
-- a student's target score, and the 0–100 band of each GAMSAT practice essay.
-- Both are written only by the API (service role); students read their own.

-- The overall score a student is aiming for.
create table if not exists public.gamsat_targets (
  user_id uuid primary key,
  target int not null check (target between 0 and 100),
  updated_at timestamptz not null default now()
);

-- The band of a marked GAMSAT practice essay. Kept apart from
-- writing_attempts.feedback, which students can update, so the Section 2
-- estimate a tutor sees can't be edited by the student.
create table if not exists public.gamsat_essay_marks (
  attempt_id uuid primary key references public.writing_attempts (id) on delete cascade,
  user_id uuid not null,
  task text not null check (task in ('A', 'B')),
  band int not null check (band between 0 and 100),
  marked_at timestamptz not null default now()
);
create index if not exists gamsat_essay_marks_user on public.gamsat_essay_marks (user_id, marked_at desc);

alter table public.gamsat_targets enable row level security;
alter table public.gamsat_essay_marks enable row level security;
drop policy if exists gamsat_targets_read_own on public.gamsat_targets;
create policy gamsat_targets_read_own on public.gamsat_targets for select using (user_id = auth.uid());
drop policy if exists gamsat_essay_marks_read_own on public.gamsat_essay_marks;
create policy gamsat_essay_marks_read_own on public.gamsat_essay_marks for select using (user_id = auth.uid());
