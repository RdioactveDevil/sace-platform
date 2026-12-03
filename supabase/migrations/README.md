# Database migrations

SQL files here are applied to the Supabase Postgres database by the
**"Apply database migrations"** GitHub Action (Actions tab → Run workflow),
which runs `scripts/src/apply-migrations.ts`.

Applied versions are tracked in a `schema_migrations` table, so each file runs
at most once.

## One-time setup

Add a repository secret **`SUPABASE_DB_URL`** = the Postgres connection string
from the Supabase dashboard (Project Settings → Database → Connection string →
URI, including the password).

## Applying the current pending migrations

The legacy migrations were applied by hand and some are **not** idempotent, so
the runner will not blindly re-run everything. To apply only the new files on
the already-migrated production DB:

1. Actions → **Apply database migrations** → Run workflow
2. Mode: **dry-run** first, `from` = `20260609000000` → confirm it lists only:
   - `20260609000000_question_multi_format`
   - `20260609000001_question_images_bucket`
   - `20260609000002_exam_attempts`
3. Run again with Mode: **apply**.

## Authoring new migrations

- Name files `YYYYMMDDHHMMSS_description.sql` (lexicographic = apply order).
- Make them idempotent where practical: `create table if not exists`,
  `add column if not exists`, `create or replace function`, and
  `drop policy if exists` before `create policy`.
- New files (version ≥ the last applied) are picked up automatically; just run
  the workflow in **apply** mode (no `from` needed once `schema_migrations` is
  populated).

## October 2026: security + subject IDs

Four migrations need applying together with the matching app deploy:

- `20261015000000_lock_down_profiles` stops users editing their own
  `is_admin` / `is_tutor` / XP / streak columns, adds the `award_xp()` RPC the
  app now uses for XP, and makes profiles private (the leaderboard view still
  shows public columns).
- `20261015000001_question_curriculum_ids` adds `questions.curriculum_id` /
  `subtopic_id` (and on `draft_questions`), backfills them from the subject
  spelling, and keeps them filled by trigger.

- `20261015000002_curricula_features` adds `curricula.features` (per-subject
  switches for Exam Mode, Essay Marker and Writing, all off until switched on
  in Admin → Curricula → subject → Student features) and
  `curricula.archived_at` (Archive hides a subject from students, keeps data).
- `20261015000003_reading_passages` adds the `passages` table,
  `questions.passage_id` and `curriculum_topics.question_style`
  ('standard' | 'passage') for reading-comprehension topics.

Deploy order: **apply the migrations first, then deploy the app.** The old app
writes XP directly, which the new trigger ignores, so XP would stop increasing
until the new app is live. The new app still works against the old schema
(question loading falls back to spelling-matching), but `award_xp` won't exist
until the migration runs.

After applying, check what didn't link (ambiguous or unknown subject
spellings) and fix those subjects in Admin → Curricula:

```sql
select * from unlinked_question_subjects;
```

## 20261016000000_unique_curriculum_names

Renames curricula whose names clash (e.g. two called "Chemistry") to
"<Title> Stage N" / "Year N <Title>", moves subscriptions with them, re-sorts
their questions (a bare "Chemistry" question goes to the stage whose subtopic
it matches), and adds a unique index on the name. Apply it before deploying
the matching app change.

## October 2026: automated emails

`20261020000002_automated_emails` adds `email_log` (one row per automated
email, so none is sent twice), the `claim_email()` function the API uses to
claim a send, and `profiles.emails_unsubscribed_at`. Apply it before setting
`CRON_SECRET`; until then the "Automated emails" Action has nothing to call
and the My Account "Email reminders" toggle stays hidden.

## 20261021000000_tutor_invites

Adds `tutor_invites` and stops tutors inserting `tutor_students` rows from the
browser: "Add student" in the Tutor portal now emails the student an invite,
and the API adds the roster row when they accept. Apply it before deploying
the matching app change (the new app's invite endpoints need the table; until
the app is deployed, the old "Add student" button fails with a permissions
error).

## 20261021000001_student_portal

Adds `tutor_profiles` (what a tutor shows students on "My Tutor") and
`tutor_messages` (tutor ↔ student conversations). Both are new tables used only
through the API, so applying it changes nothing for the current app; apply it
before deploying the Student Portal.

## 20261024000002_rank_accuracy

Ranks now need accuracy as well as XP. Adds `profiles.recent_correct` /
`recent_answers` (decayed answer counts, backfilled from `answer_log`), adds a
`p_correct` argument to `award_xp()` (and lets a wrong answer cost up to 60
XP), and exposes the counts on the `leaderboard` view. Apply it before
deploying the matching app change: until then the new app still awards XP
(it falls back to the old `award_xp` call), but everyone's recent accuracy
reads as 0, so nobody shows above Bronze I.

## 20261024000003_day_streaks

`profiles.streak` was meant to be a day streak but held the current run of
right answers (the app sent its quiz streak to `award_xp`). This makes
`award_xp()` count days itself (Adelaide time) and ignore `p_new_streak`,
rebuilds `streak` / `best_streak` from `answer_log`, and shows a lapsed
streak (last active before yesterday) as 0 on the `leaderboard` view. The
app works either side of it: before it's applied, the stored streak keeps
its old meaning.

## Parent consent (20261025000012)

`20261025000012_parent_consent` adds the parent columns on `profiles`,
`needs_parent_consent()`, the updated profile guard and leaderboard view.
Apply it **before** deploying the app that uses them: onboarding for parents
and students under 15 saves through `PUT /api/account/parent`, which needs the
columns. Until it is applied the API lets every AI request through (nothing to
wait on) and the app hides the parent card.

## Written answers (20261104000000)

`20261104000000_marked_questions` adds `total_marks` / `marking_scheme` on
`questions` and `draft_questions` (for the new `question_type = 'marked'`) and
the `answer_markings` table, where the API keeps each AI-marked answer. Apply
it **before** deploying the API: `POST /api/marked/mark` and
`/api/marked/generate` read and write those columns. Nothing changes for
students until an admin switches on **Written answers** for a subject.

## Engagement (20261111000001)

`20261111000001_engagement` adds the daily goal, today's answer count, streak
freezes (one per 10 right in a row, up to 2; a missed day uses one), personal
bests (`best_answer_run`, `best_day_answers`), weekly leagues
(`league_members`, `my_league()`) and raises the per-answer XP cap to 300 for
bonus questions. `award_xp_for()` gains `p_run` and returns the new fields; its
old three-argument form is dropped. Apply it **before** deploying the API.
Until then the API falls back to the three-argument call, so XP is still
awarded, but there are no freezes or leagues, and a bonus question above 150 XP
is capped at 150. Leagues need no cron: a student's first answer of the week
places them in a group, and the top 5 of last week's group move up a tier.
Students under 15, students hidden from leaderboards, tutors and admins aren't
placed in leagues.

## Referrals and ad attribution (20261203000000)

`20261203000000_referrals` adds share codes (`referral_codes`, made by
`my_referral()`), where each new account came from (`account_acquisition`,
written once by `record_acquisition()`: referrer, UTMs, ad click ids, landing
page) and the free week (`free_boosts`). A referral pays out from a trigger on
`answer_log` once the friend has confirmed their email and answered 20
questions: 7 days each, stacking, capped at 8 weeks ahead and at 20 rewarded
friends per referrer. During a free week `use_free_question()` doesn't count
or limit, `free_questions_today()` returns `boost_until`, and `ai_limits()`
gives paid-plan Titan limits. Apply it **before or with** the app deploy;
until it's applied the app hides the invite card and retries attribution on a
later visit. Test: `psql -v ON_ERROR_STOP=1 -f supabase/tests/referrals.sql
-v migration=supabase/migrations/20261203000000_referrals.sql` on a scratch
database.

Which ads bring sign-ups:

```sql
select utm ->> 'utm_source' as source, utm ->> 'utm_campaign' as campaign,
       count(*) as signups, count(referrer_id) as referred
from account_acquisition group by 1, 2 order by 3 desc;
```
