-- GAMSAT auto-generation (docs/superpowers/specs/2026-12-02-gamsat-autogen-design.md):
-- sets that pass the automated gates go live as "auto-checked"; reviewers
-- spot-check them later, and bad ones are pulled back. Runs are recorded so
-- the server can hold one run per topic at a time and enforce daily caps.

-- A unit's stimulus carries its auto-check state.
alter table public.passages add column if not exists auto_checked boolean not null default false;
alter table public.passages add column if not exists reviewed_at timestamptz;
alter table public.passages add column if not exists reviewed_by uuid;
alter table public.passages add column if not exists pulled_at timestamptz;

-- Each set's gate results and the log of automatic fixes. Kept apart from
-- passages, which students can read: the log holds old and new answer keys.
-- needs_look: an automatic fix happened that a reviewer hasn't seen yet.
create table if not exists public.gamsat_set_log (
  passage_id uuid primary key references public.passages (id) on delete cascade,
  gate_report jsonb,
  fix_log jsonb not null default '[]',
  needs_look boolean not null default false,
  updated_at timestamptz not null default now()
);
create index if not exists gamsat_set_log_needs_look on public.gamsat_set_log (needs_look) where needs_look;
alter table public.gamsat_set_log enable row level security;

-- One row per generation run (student top-up, comeback top-up or admin seed).
create table if not exists public.gamsat_generation_runs (
  id uuid primary key default gen_random_uuid(),
  curriculum_id uuid,
  topic_id uuid not null,
  subtopic_id uuid,
  triggered_by uuid,
  kind text not null check (kind in ('topup', 'comeback', 'seed')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  sets_attempted int not null default 0,
  sets_live int not null default 0,
  sets_queued int not null default 0,
  error text
);
-- The lock: at most one open run per topic.
create unique index if not exists gamsat_generation_runs_open on public.gamsat_generation_runs (topic_id) where finished_at is null;
create index if not exists gamsat_generation_runs_user on public.gamsat_generation_runs (triggered_by, started_at);
create index if not exists gamsat_generation_runs_topic_day on public.gamsat_generation_runs (topic_id, started_at);

-- Server only: no policies.
alter table public.gamsat_generation_runs enable row level security;
