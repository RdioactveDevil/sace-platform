-- Seeding the GAMSAT practice banks on the server (lib/gamsat-seed-jobs.ts):
-- one job per subject, run step by step by the server so the admin's browser
-- tab can be closed. token identifies the current chain (a restart replaces
-- it); heartbeat_at shows a chain that has stalled. Server only: no policies.
create table if not exists public.gamsat_seed_jobs (
  curriculum_id uuid primary key references public.curricula (id) on delete cascade,
  active boolean not null default false,
  token text,
  skip text[] not null default '{}',
  state jsonb,
  progress jsonb,
  note text,
  started_by uuid,
  started_at timestamptz,
  heartbeat_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.gamsat_seed_jobs enable row level security;
