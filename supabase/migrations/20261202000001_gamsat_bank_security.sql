-- Security fixes for 20261201000003_gamsat_bank:
-- 1. People couldn't be stopped from giving themselves the GAMSAT reviewer
--    role: the guard on privileged profile columns now covers it, on update
--    and on insert.
-- 2. Reviewers could write Section 2 themes directly (approving unverified
--    quotes); they now only read them, and all writes go through the API.
-- 3. Reviewers could move a GAMSAT draft's curriculum, subtopic or stimulus
--    into another subject; an update must now keep them all in GAMSAT.

-- 1. The existing guard (latest in 20261111000001_engagement.sql), plus is_gamsat_reviewer.
create or replace function public.protect_profile_privileged_columns()
 returns trigger
 language plpgsql
as $function$
begin
  -- SECURITY DEFINER functions run as their owner and the API uses
  -- service_role, so only direct PostgREST calls from end users are guarded.
  if current_user in ('authenticated', 'anon') then
    new.is_admin                    := old.is_admin;
    new.is_tutor                    := old.is_tutor;
    new.is_gamsat_reviewer          := old.is_gamsat_reviewer;
    new.deactivated_at              := old.deactivated_at;
    new.tutor_application_status    := old.tutor_application_status;
    new.xp                          := old.xp;
    new.level                       := old.level;
    new.streak                      := old.streak;
    new.best_streak                 := old.best_streak;
    new.recent_correct              := old.recent_correct;
    new.recent_answers              := old.recent_answers;
    new.can_include_subject         := old.can_include_subject;
    new.account_holder              := old.account_holder;
    new.parent_name                 := old.parent_name;
    new.parent_email                := old.parent_email;
    new.parent_consent_at           := old.parent_consent_at;
    new.parent_consent_requested_at := old.parent_consent_requested_at;
    new.parent_report_week          := old.parent_report_week;
    new.parent_reports_stopped_at   := old.parent_reports_stopped_at;
    new.day_answers                 := old.day_answers;
    new.day_answers_date            := old.day_answers_date;
    new.best_day_answers            := old.best_day_answers;
    new.best_answer_run             := old.best_answer_run;
    new.streak_freezes              := old.streak_freezes;
    new.freeze_days                 := old.freeze_days;
    new.league_tier                 := old.league_tier;
    if coalesce(old.onboarding_completed, false)
       and old.parent_consent_at is null
       and public.needs_parent_consent(old.dob, old.year_level)
       and not public.needs_parent_consent(new.dob, new.year_level) then
      new.dob        := old.dob;
      new.year_level := old.year_level;
    end if;
  end if;
  return new;
end;
$function$;

-- A profile created directly by its user never starts as a reviewer.
create or replace function public.protect_profile_reviewer_on_insert()
 returns trigger
 language plpgsql
as $function$
begin
  if current_user in ('authenticated', 'anon') then
    new.is_gamsat_reviewer := false;
  end if;
  return new;
end;
$function$;

drop trigger if exists protect_profile_reviewer_on_insert on public.profiles;
create trigger protect_profile_reviewer_on_insert before insert on public.profiles
  for each row execute function public.protect_profile_reviewer_on_insert();

-- 2. Themes: reviewers and admins read; writes only through the API (service role).
drop policy if exists writing_themes_staff on public.writing_themes;
drop policy if exists writing_themes_staff_read on public.writing_themes;
create policy writing_themes_staff_read on public.writing_themes for select
  using (public.is_gamsat_reviewer() or exists (select 1 from public.profiles where id = auth.uid() and is_admin));

-- 3. A reviewer's edit keeps the draft, its subtopic and its stimulus in GAMSAT.
drop policy if exists draft_questions_gamsat_reviewer_update on public.draft_questions;
create policy draft_questions_gamsat_reviewer_update on public.draft_questions for update
  using (public.is_gamsat_reviewer() and subject in (select public.gamsat_subject_names()))
  with check (
    public.is_gamsat_reviewer()
    and subject in (select public.gamsat_subject_names())
    and curriculum_id in (select id from public.curricula where level_label = 'GAMSAT')
    and (subtopic_id is null or subtopic_id in (select s.id from public.curriculum_subtopics s join public.curricula c on c.id = s.curriculum_id where c.level_label = 'GAMSAT'))
    and (passage_id is null or passage_id in (select p.id from public.passages p join public.curricula c on c.id = p.curriculum_id where c.level_label = 'GAMSAT'))
  );
