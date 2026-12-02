-- Seeding steps started by the database, not by the server calling itself
-- (Vercel stops a function that keeps calling its own deployment: 508 loop
-- detected). Every minute, for each running seed job with no batch in
-- progress, pg_cron posts to the API's continue route with the job's own
-- token (random, kept in this server-only table, replaced on every start).
-- No key is stored or sent. The API claims the job (step_started_at) before
-- running a batch, so only one batch runs per subject; a claim older than 5
-- minutes (a batch that died) is released.

create extension if not exists pg_cron;
create extension if not exists pg_net;

alter table public.gamsat_seed_jobs add column if not exists step_started_at timestamptz;

create or replace function public.gamsat_seed_tick() returns void
language plpgsql security definer set search_path = public, extensions, net as $$
declare
  job record;
begin
  for job in
    select j.curriculum_id, j.token from public.gamsat_seed_jobs j
    where j.active and j.token is not null
      and (j.step_started_at is null or j.step_started_at < now() - interval '5 minutes')
  loop
    perform net.http_post(
      url := 'https://www.gradefarm.com.au/api/admin/gamsat/seed/continue',
      body := jsonb_build_object('curriculumId', job.curriculum_id, 'token', job.token),
      headers := '{"Content-Type": "application/json"}'::jsonb,
      timeout_milliseconds := 10000
    );
  end loop;
end;
$$;
revoke all on function public.gamsat_seed_tick() from public;

-- (Re)schedule every minute.
select cron.unschedule(jobid) from cron.job where jobname = 'gamsat-seed-tick';
select cron.schedule('gamsat-seed-tick', '* * * * *', 'select public.gamsat_seed_tick()');
