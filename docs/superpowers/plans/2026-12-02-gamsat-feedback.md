# GAMSAT Feedback Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build one GAMSAT feedback page. It shows estimated scores against a target, the student's weakest skills with a "Practise this skill" button, their mocks and their essays. Tutors see it read-only. GAMSAT practice essays are now saved and scored on the server.

**Architecture:**
- Pure maths sits in `lib/gamsat-feedback-math.ts`. It works out estimates, blends, the trend and skills, and it is tested with exact numbers.
- Data loading and the access check sit in `lib/gamsat-feedback.ts`, behind `routes/gamsat-feedback.ts`. One endpoint returns a ready-made summary.
- The app has one component, `GamsatFeedback.jsx`. It is shown in Progress → Your Statistics for GAMSAT, in the tutor's Progress tab, and in Admin → People.
- The page reuses the piece 4 curve (`estimatedScore`), cohort rules (`cohortAttempts`, `COHORT_MIN`, `percentile`) and skill list.

**Tech Stack:**
- API: Express + TypeScript, tested with `tsx --test` against `test/fake-supabase.ts`.
- App: React + Vite, tested with `node --test` on `src/lib/*.js`.
- Database: Supabase Postgres.

**Spec:** `docs/superpowers/specs/2026-12-02-gamsat-feedback-design.md`

## Global Constraints

**Windows and thresholds:**
- Windows: skills and estimates use the last 60 days; the trend uses the window ending 30 days ago (days 90 to 30 before now).
- Only the first practice answer per question inside a window counts.
- A Section 1 or Section 3 practice estimate needs at least 60 first answers in that section.
- Section 2 needs at least 2 marked essays, and uses the last 4.
- A skill is listed only with at least 10 answers.

**Estimates:**
- Band mix: easy (difficulty 1–2) 0.25, medium (3) 0.45, hard (4–5) 0.30.
- A band with fewer than 5 answers uses the section's overall accuracy instead.
- The curve is piece 4's `estimatedScore`.

**Blending a mock with practice:**
- Which mock: the latest first attempt finished in the last 56 days, otherwise the latest retake from those 56 days.
- Weight: w = 0.6 for a first attempt, 0.3 for a retake.
- With a practice estimate: w × mock + (1 − w) × practice.
- Without one, the mock is shown alone, labelled "from a retake" when it is a retake.

**Overall, trend and target:**
- Overall = (S1 + S2 + 2 × S3) / 4, shown only when all three exist.
- The trend arrow shows only when both values exist and differ by at least 1.
- The target is an integer from 0 to 100.

**Percentiles:** cohorts need at least 50 attempts (`COHORT_MIN`), with staff excluded (`cohortAttempts`).

**Never count:**
- Answers in a mock section that hasn't been submitted.
- Bands from `writing_attempts.feedback`: students can update that column. Bands come from `gamsat_essay_marks` or mock attempts only.

**Access:**
- A student may see only themself.
- A tutor may see a student only through a `tutor_students` row (tutor_id = caller, student_id).
- Admins may see anyone.
- Editing the target and "Practise this skill" are only for a student on their own page.

**Copy:**
- Every number is labelled an estimate and carries a "~".
- Below a threshold, the page shows "Not enough yet" with the number still needed.

**Process:** migrations are applied to production only with the owner's go-ahead. Verify each one on local Postgres first, as in earlier pieces.

## Review Focus

1. **A student who has redone the same questions many times.** Expected: accuracy and thresholds count each question once, using the first answer in the window. Test: Task 2, "only the first answer per question counts".
2. **A tutor asking for a student who isn't theirs, or a student asking for someone else.** Expected: 403, with nothing loaded. Test: Task 4, "only the student, their tutors and admins can see the page".
3. **A student mid-way through a mock section.** Expected: those answers count nowhere, neither in skills nor in estimates. Test: Task 4, "an open mock section counts nowhere".
4. **A student who edits their own `writing_attempts.feedback.band`.** Expected: the Section 2 estimate doesn't move. Test: Task 4, "Section 2 reads server-written marks only".
5. **Essay marking where the model leaves out the band.** Expected: the practice essay is still marked and saved, without a score. Test: Task 3, "a practice essay with no band is saved unscored".

---

### Task 1: Migration

**Files:**
- Create: `supabase/migrations/20261202000003_gamsat_feedback.sql`
- Test: `artifacts/api-server/test/gamsat-feedback-migration.test.ts`

**Interfaces:**
- Produces:
  - `gamsat_targets(user_id uuid primary key, target int not null check 0..100, updated_at timestamptz default now())`
  - `gamsat_essay_marks(attempt_id uuid primary key references writing_attempts on delete cascade, user_id uuid not null, task text check in ('A','B'), band int not null check 0..100, marked_at timestamptz default now())`
  - Both tables have RLS enabled, with one select-own policy each (`user_id = auth.uid()`) and no insert, update or delete policies.

- [ ] **Step 1: Write the failing test.** Follow `test/gamsat-mock-migration.test.ts`'s style: read the SQL file. Test "feedback tables are server-written and read-own":
  - Both `create table if not exists` statements exist.
  - Both `enable row level security` statements exist.
  - The file contains exactly two `create policy` statements, both `for select` and both `using (user_id = auth.uid())`.
  - The file has no `for insert`, `for update`, `for delete` or `for all`.
  - The checks are `between 0 and 100`, and `on delete cascade` is present.
- [ ] **Step 2: Run** `cd artifacts/api-server && npx tsx --test test/gamsat-feedback-migration.test.ts`. Expected: FAIL (file missing).
- [ ] **Step 3: Write the migration.** Make it idempotent (`if not exists`, `drop policy if exists`).
- [ ] **Step 4: Run the test.** Expected: PASS.
- [ ] **Step 5: Check on local Postgres 16** (throwaway cluster, as in pieces 3 and 4).
  - Set up: stub `auth.uid()`, `writing_attempts` and the `authenticated` role, then apply the file twice.
  - As an authenticated user, check:
    - selecting your own row works;
    - another user's row isn't visible;
    - insert and update are refused.
  - Expected: all as described, and the second apply runs without errors.
- [ ] **Step 6: Commit** with the message "Add feedback tables: GAMSAT targets and server-written essay marks".

### Task 2: Feedback maths

**Files:**
- Create: `artifacts/api-server/src/lib/gamsat-feedback-math.ts`
- Test: `artifacts/api-server/test/gamsat-feedback-math.test.ts`

**Interfaces:**
- Consumes: `estimatedScore` (`mock-scoring.ts`), `bandOf` and `DIFFICULTY_TARGET` (`gamsat-bank.ts`), `GAMSAT_SKILLS` (`gamsat-skills.ts`).
- Produces:
  - `type PracticeAnswer = { questionId: string; correct: boolean; at: number; section: "s1" | "s3"; difficulty: number; skills: string[] }`
  - `firstAnswers(answers: PracticeAnswer[], from: number, to: number): PracticeAnswer[]`: the earliest answer per questionId with from ≤ at < to.
  - `practiceEstimate(answers: PracticeAnswer[], section): { score: number; answered: number } | { score: null; answered: number; needed: number }`: works on the answers it is given (the caller filters the window first).
  - `type MockPoint = { score: number; finishedAt: number; first: boolean }`
  - `pickMock(points: MockPoint[], now: number): MockPoint | null`
  - `blend(mock: MockPoint | null, practice: number | null): { score: number; basis: "mock+practice" | "mock" | "retake" | "practice" } | null`
  - `type EssayMark = { task: "A" | "B"; band: number; at: number }`
  - `writingEstimate(marks: EssayMark[], to: number): { score: number; essays: number } | { score: null; essays: number; needed: number }`
  - `trendArrow(now: number | null, before: number | null): "up" | "down" | null`
  - `skillTallies(items: Array<{ skills: string[]; correct: boolean }>): Array<{ id: string; name: string; section: "s1" | "s3"; correct: number; total: number; pct: number }>`: only totals of 10 or more, sorted by pct ascending, then by total descending.

- [ ] **Step 1: Write the failing tests** (`T` = now, `D` = one day in ms):
  - **"only the first answer per question counts":** q1 answered wrong at T−10D and right at T−5D, q2 right at T−95D. `firstAnswers(xs, T−60D, T)` gives q1 once, with `correct: false`.
  - **"the practice estimate reweights to the mock mix":**
    - Inputs: 20 easy answers all correct, 30 medium half correct, 10 hard none correct (60 in all).
    - p = 0.25×1 + 0.45×0.5 + 0.30×0 = 0.475.
    - Expected: `score` equals `estimatedScore(0.475)`, and `answered` is 60.
  - **"a thin band falls back to the section's overall accuracy":** 3 hard answers, all correct, inside 60 answers. The hard band uses overall accuracy, not 1.
  - **"fewer than 60 answers is not enough yet":** 59 answers give `{ score: null, answered: 59, needed: 1 }`.
  - **"blending":** `pickMock` and `blend` together:
    - `pickMock` prefers a first attempt at T−40D over a retake at T−3D, and ignores anything older than 56 days.
    - `blend({score:60, first:true}, 50)` → 56, basis `mock+practice`.
    - `blend({score:60, first:false}, 50)` → 53, basis `mock+practice`.
    - `blend({score:60, first:false}, null)` → 60, basis `retake`.
    - `blend(null, 50)` → 50, basis `practice`.
    - `blend(null, null)` → null.
  - **"Section 2 uses the last 4 essays, tasks weighted evenly":**
    - A at 60, 62, 64 and B at 50 (all before `to`): A's mean is 62, B's is 50, so the score is 56.
    - One essay gives `{ score: null, essays: 1, needed: 1 }`.
    - Marks at or after `to` are ignored.
  - **"trend":**
    - `trendArrow(58, 56.5)` → "up".
    - `trendArrow(58, 57.5)` → null.
    - `trendArrow(58, null)` → null.
  - **"skills":** 12 answers tagged `inference`, 6 correct; 9 tagged `main_idea`; 15 tagged `reading_graphs`, 12 correct. Expected:
    - `inference` (pct 50) first, then `reading_graphs` (80);
    - `main_idea` left out;
    - `name` and `section` come from `GAMSAT_SKILLS`, falling back to the id for unknown skills.
- [ ] **Step 2: Run** `npx tsx --test test/gamsat-feedback-math.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the functions above, with the exact values from Global Constraints as named constants (`WINDOW_DAYS = 60`, `TREND_OFFSET_DAYS = 30`, `MIN_SECTION = 60`, `MIN_BAND = 5`, `MIN_ESSAYS = 2`, `LAST_ESSAYS = 4`, `MIN_SKILL = 10`, `MOCK_DAYS = 56`, `W_FIRST = 0.6`, `W_RETAKE = 0.3`).
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** with the message "Feedback maths: estimates, blending, trend and skills".

### Task 3: Essay Marker saves and scores GAMSAT essays

**Files:**
- Modify: `artifacts/api-server/src/lib/essay-marking.ts`. `markEssay`'s `opts.band` accepts `true | "optional"`: with `"optional"`, a missing or invalid band means no band, not an error.
- Create: `artifacts/api-server/src/lib/gamsat-practice-essays.ts`
- Modify: `artifacts/api-server/src/routes/writing.ts` (`POST /writing/feedback`)
- Modify: `artifacts/gradefarm/src/components/EssayMarkerScreen.jsx`. After a GAMSAT essay is marked, show one line: "Saved to your GAMSAT feedback." (or "Marked, but not saved" when the reply says so).
- Test: `artifacts/api-server/test/gamsat-practice-essays.test.ts`

**Interfaces:**
- Produces:
  - `taskOf(essayType: string): "A" | "B" | null`: `gamsat_argument` → A, `gamsat_reflective` → B.
  - `savePracticeEssay(db, userId: string, input: { subject: string; essayType: string; prompt: string; content: unknown; mode: string; imageUrl?: string }, feedback: Feedback): Promise<string | null>`
    - Inserts a `writing_attempts` row: subject as sent (Essay Marker sends `gamsat`), `timed: false`, and `feedback` without `band`.
    - When the feedback has a numeric band, it also inserts a `gamsat_essay_marks` row with the task and band.
    - Returns the attempt id.
  - The route: for a GAMSAT `essayType` (`isGamsat`), it calls `markEssay(…, { band: "optional" })`, then `savePracticeEssay` with the service client.
    - The reply is the feedback plus `saved: true, attemptId`.
    - If saving fails, the error is logged and the reply carries `saved: false`. Marking still succeeds.
    - Non-GAMSAT replies are unchanged.

- [ ] **Step 1: Write the failing tests:**
  - **"a GAMSAT essay is saved with its band kept server-side":**
    - Use `fakeSupabase` with empty `writing_attempts` and `gamsat_essay_marks`.
    - `savePracticeEssay` with essay type `gamsat_argument` and feedback containing `band: 63`.
    - Expected: one attempt whose `feedback` has no `band` key, and one mark `{ attempt_id, user_id, task: "A", band: 63 }`.
  - **"a practice essay with no band is saved unscored":**
    - `markEssay` with `{ band: "optional" }` and a stub `ask` returning feedback without a band resolves, with `band` undefined.
    - `savePracticeEssay` then writes the attempt and no mark.
    - `markEssay` with `{ band: true }` and the same stub still rejects (the mock behaviour is unchanged).
  - **"Essay Marker's existing responses are unchanged":** the existing test must still pass. Run it here.
- [ ] **Step 2: Run** `npx tsx --test test/gamsat-practice-essays.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `taskOf`, `savePracticeEssay`, the `"optional"` band, the route change and the one-line notice in Essay Marker.
- [ ] **Step 4: Run** the new tests and `npx tsx --test test/*writing*.test.ts test/*essay*.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Essay Marker saves and scores GAMSAT practice essays".

### Task 4: Feedback endpoint

**Files:**
- Create: `artifacts/api-server/src/lib/gamsat-feedback.ts`
- Create: `artifacts/api-server/src/routes/gamsat-feedback.ts`, registered in `routes/index.ts` beside `mocksRouter`.
- Test: `artifacts/api-server/test/gamsat-feedback.test.ts`

**Interfaces:**
- Consumes:
  - Task 2's functions.
  - `cohortAttempts` (`mock-cohort.ts`); `scoreReasoning`, `estimatedScore`, `percentile`, `overallScore` and `COHORT_MIN` (`mock-scoring.ts`); `sectionOf` (`mock-papers.ts`).
- Produces:
  - `canViewStudent(db, caller: Caller, studentId: string): Promise<boolean>`
  - `gamsatFeedback(db, caller: Caller, studentId: string, now: number): Promise<{ status: number; body: Record<string, unknown> }>`. The 200 body is:
    ```
    { estimates: { s1, s2, s3, overall },
      target: number | null,
      skills: SkillRow[],
      mocks: MockLine[],
      essays: EssayRow[],
      viewer: { canEdit: boolean, isAdmin: boolean } }
    ```
    - Each estimate is `{ score: number | null, basis, answered?, essays?, needed?, trend: "up" | "down" | null }`.
    - `overall` also carries `gap` (target − score), when both exist.
    - `MockLine = { paperId, name, writing?: { attemptId, s2, percentile? }, reasoning?: { attemptId, s1, s3, s1Percentile?, s3Percentile? }, overall?: { score, percentile? } }`. It covers first attempts only. `attemptId` is included only when `viewer.canEdit` (the student themself).
    - `EssayRow = { attemptId, task, band: number | null, createdAt, overallImpression, criteriaScores }`, for the last 5 GAMSAT essays (practice and mock writing), plus `criteriaAverages: Array<{ name, avg }>` sorted ascending.
  - `setTarget(db, caller, body): Result`: the caller's own row only; upsert `{ user_id, target }`. A target that isn't an integer from 0 to 100 gives 400.
  - Routes, all `requireUser`:
    - `GET /api/gamsat/feedback?student=`: `student` defaults to the caller.
    - `PUT /api/gamsat/feedback/target`.

**Data loading:**
- **Practice answers:** `answer_log` for the student with `answered_at ≥ now − 90 days`, selecting `question_id, correct, answered_at`, paged with `range` 1000 at a time.
  - Their questions come from `questions` by id in chunks of 200, selecting `id, subject, skills, difficulty`.
  - Only questions whose `sectionOf(subject)` is s1 or s3 are kept.
- **Mock reasoning attempts:** the student's attempts with `finished_at` (or settled done) and their `mock_questions`.
  - Skills and estimates use only the sections whose `state.sections[sec].submittedAt != null`.
  - The mock's section score is the stored `scores[sec].score` when it is a number. Otherwise it is `estimatedScore(p)` from `scoreReasoning` over that section.
- **Essay marks:**
  - From `gamsat_essay_marks`.
  - From the student's finished writing mock attempts, using `essays.A.band` and `essays.B.band`; mock writing is first attempts and retakes alike.
- **Percentiles:**
  - S1 and S3: the stored `scores[sec].percentile`.
  - S2: `percentile` of this s2 among `cohortAttempts(db, paper, "writing")` with both bands, when there are at least `COHORT_MIN`.
  - Overall: `percentile` of this overall among the users who have both cohort first attempts, counted the same way and gated by the same minimum.

- [ ] **Step 1: Write the failing tests** (fake world: two students, one tutor linked to student A, one unlinked tutor, one admin, GAMSAT questions with skills and difficulty, answer_log rows, one finished mock):
  - **"only the student, their tutors and admins can see the page":**
    - A sees A: 200, with `canEdit` true.
    - The linked tutor sees A: 200, with `canEdit` false, and the mock line has no `attemptId`.
    - The unlinked tutor gets 403, and B asking for A gets 403.
    - The admin sees A: 200.
  - **"an open mock section counts nowhere":**
    - An unfinished reasoning attempt with Section 1 open, whose answers are all correct on `inference` questions.
    - The skills and the S1 estimate are identical with and without that attempt's answers.
  - **"Section 2 reads server-written marks only":**
    - `writing_attempts.feedback.band = 99` on a practice row with no mark row, plus marks of 60 and 62 (both task A).
    - Expected: s2.score is 61.
  - **"estimates end to end":**
    - 60 practice answers in Section 1 spread over the bands, and a first mock finished 10 days ago with a stored s1.score of 60.
    - s1 is `blend` of the two, with basis `mock+practice`.
    - With no S3 data, s3 is `{ score: null, needed: 60 }`, and overall is null.
  - **"the target is the student's own":**
    - `setTarget` with 65 stores it, and with 101 gives 400.
    - The returned `overall.gap` uses the target.
  - **"Section 2 and overall percentiles need the cohort":** with 49 staff-free writing first attempts there is no S2 percentile. With 50 there is, and it equals `percentile(...)`.
- [ ] **Step 2: Run** `npx tsx --test test/gamsat-feedback.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `canViewStudent`, `gamsatFeedback` and `setTarget`, then the router.
  - Check access before loading anything.
  - Use Task 2 for every calculation, so no maths is repeated in this file.
- [ ] **Step 4: Run** the test file, then `npx tsc --noEmit -p .`. Expected: PASS, and a clean typecheck.
- [ ] **Step 5: Commit** with the message "GAMSAT feedback endpoint: estimates, skills, mocks, essays, target".

### Task 5: Practise this skill and reset first attempt

**Files:**
- Modify: `artifacts/api-server/src/lib/gamsat-feedback.ts`
- Modify: `artifacts/api-server/src/routes/gamsat-feedback.ts`
- Modify: `artifacts/api-server/src/lib/mock-papers.ts` (add `resetFirstAttempt`), with its route in `routes/gamsat-bank.ts`.
- Test: `artifacts/api-server/test/gamsat-feedback-practice.test.ts`

**Interfaces:**
- Produces:
  - `practiceSet(db, userId: string, skill: string, now: number): Promise<{ ids: string[] }>`
    - Takes questions whose subject's section matches the skill's section and whose `skills` include it, excluding ids in `curriculum_hidden_questions`.
    - Groups them into units by `passage_id` (or the question's own id), sorting each unit by `set_position`.
    - Ranks the units: those the student has never answered come first, then units with any answer whose latest answer was wrong. Units whose latest answers are all correct within 60 days are left out.
    - Takes whole units until there are at least 10 ids, never splitting a unit. Ties go to more skill-tagged questions in the unit, then to the id.
    - An unknown skill or an empty result gives `{ ids: [] }`.
  - Route `GET /api/gamsat/feedback/practice?skill=`: the caller's own only.
  - `resetFirstAttempt(db, caller: { isAdmin: boolean }, attemptId: string): Promise<Result>`
    - Admins only (403 otherwise). An attempt that isn't a first attempt gives 409.
    - Sets `first_attempt = false` and returns `{ reset: attemptId }`.
  - Route `POST /api/admin/mocks/attempts/:id/reset-first`.

- [ ] **Step 1: Write the failing tests:**
  - **"practice picks unseen units first and never splits a unit":**
    - Inputs: passage P1 with 4 questions (2 tagged `inference`); passage P2 with 3 questions (1 tagged), answered wrong; a lone question Q (tagged), answered right 5 days ago; passage P3 with 5 questions (tagged), unseen.
    - Expected: `ids` is P3's 5 in order, then P1's 4 in order, then P2's 3. Q isn't included.
  - **"an unknown skill gives nothing":** `{ ids: [] }`.
  - **"a reset first attempt becomes a retake, and the next start is first":**
    - Only admins can reset (403 otherwise); resetting the same attempt again gives 409.
    - After a reset, `startMockSitting` with `{ retake: true }` creates an attempt with `first_attempt: true`. The existing rule is that "first" means no first attempt exists.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the test file and the whole API suite (`npm test`). Expected: all pass.
- [ ] **Step 5: Commit** with the message "Practise a skill from feedback; admins can reset a first mock attempt".

### Task 6: The feedback page (student)

**Files:**
- Create: `artifacts/gradefarm/src/lib/gamsatFeedback.js`
- Create: `artifacts/gradefarm/src/lib/gamsatFeedback.test.js`
- Create: `artifacts/gradefarm/src/components/GamsatFeedback.jsx`
- Modify: `artifacts/gradefarm/src/App.jsx`. At `/my-stats`, when the current subject's stage is GAMSAT (use the same test as the "GAMSAT mocks" nav item), render `<GamsatFeedback mode="student" onStartSession={onStartSession} />` instead of `ProfileScreen view="stats"`.
- Modify: `artifacts/gradefarm/src/components/MockResults.jsx`. Add a link, "See your GAMSAT feedback", to `/my-stats`.

**Interfaces:**
- Consumes: Task 4's body; Task 5's practice route; `onStartSession({ mode: 'review', reviewIds, subtopics: [] })` (existing).
- Produces:
  - `estimateTile(e, label)` → `{ title, value, sub }`:
    - value is `~58`, or `Not enough yet`;
    - sub is a basis label: "mock + 240 practice answers", "from a retake", "240 practice answers", "4 essays", or "60 more answers needed" / "1 more essay needed".
  - `gapLabel(overall, target)` → "7 to target" / "3 above target" / "On target" / "".
  - `trendGlyph(t)` → "↑" / "↓" / "".
  - `<GamsatFeedback mode="student" | "viewer" studentId? onStartSession? isAdmin? />`.

- [ ] **Step 1: Write the failing tests** in `gamsatFeedback.test.js`:
  - `estimateTile({ score: 57.6, basis: 'mock+practice', answered: 240 }, 'Section 1')` → `{ title: 'Section 1', value: '~58', sub: 'mock + 240 practice answers' }`
  - `estimateTile({ score: null, answered: 20, needed: 40 }, 'Section 3').value` → `'Not enough yet'`, with sub `'40 more answers needed'`
  - `estimateTile({ score: null, essays: 1, needed: 1 }, 'Section 2').sub` → `'1 more essay needed'`
  - `gapLabel({ score: 58 }, 65)` → `'7 to target'`
  - `gapLabel({ score: 66.4 }, 65)` → `'1 above target'`
  - `gapLabel({ score: 65.2 }, 65)` → `'On target'`
  - `gapLabel(null, 65)` → `''`
  - `trendGlyph('up')` → `'↑'`
- [ ] **Step 2: Run** `cd artifacts/gradefarm && node --test src/lib/gamsatFeedback.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement the helpers and the component.**
  - Layout, in order:
    - a header row with four tiles and the target (the student can edit it inline; saving calls `adminApiPut('/api/gamsat/feedback/target')`);
    - "Weakest skills", as bars with a "Practise this skill" button (student only);
    - "Strongest skills", collapsed (`details`);
    - "Mocks", a table whose rows link to `/mocks/attempts/:id` when there is an `attemptId`;
    - "Essays": the last 5, each expanding to its feedback, then the criteria averages with the weakest first.
  - The button fetches the practice set. With ids it calls `onStartSession`; with none it shows "No more questions on this skill right now."
  - Every heading notes "estimates, not official ACER results".
  - Wrap at phone width.
- [ ] **Step 4: Run** the helper tests, `npm test` and `npm run build`. Expected: all pass, and the build succeeds.
- [ ] **Step 5: Browser check** using the dev server and a temporary harness with a stubbed `/api/gamsat/feedback` (as in piece 4). Check:
  - the tiles, the "Not enough yet" state and the target edit;
  - Practise starts a review session with the stubbed ids;
  - a 375 px width has no horizontal scroll and no page errors.

  Delete the harness afterwards.
- [ ] **Step 6: Commit** with the message "GAMSAT feedback page for students".

### Task 7: Tutor and admin views

**Files:**
- Modify: `artifacts/gradefarm/src/components/TutorScreen.jsx` (`ProgressTab`). When the selected student has a GAMSAT subject, show `<GamsatFeedback mode="viewer" studentId={selectedStudentId} />` under a "GAMSAT feedback" heading. Detect a GAMSAT subject from the same student data `fetchStudentProgressForTutor` already loads, or from the endpoint: a 200 with any data.
- Modify: `artifacts/gradefarm/src/components/AdminPeopleTab.jsx`. In the selected person's panel, add the same component with `isAdmin`. Each mock line gets "Reset first attempt", which calls `adminApiPost('/api/admin/mocks/attempts/:id/reset-first')` after `confirmDialog` and then reloads.
- Modify: `artifacts/api-server/src/lib/gamsat-feedback.ts`. For admins, `MockLine` includes the attempt ids (`attemptId` stays hidden from tutors), so reset has a target. Extend Task 4's access test: an admin's mock line has its ids and a tutor's doesn't.
- Modify: `artifacts/gradefarm/src/lib/gamsatFeedback.js` and its test. Add `showReset(viewer, line)`: true only when `viewer.isAdmin` and the line has an attempt id.

- [ ] **Step 1: Write the failing tests:**
  - App: `showReset({ isAdmin: true }, { reasoning: { attemptId: 'r1' } })` → true; for `{ isAdmin: false }` → false.
  - API: add to the Task 4 access test as described above.
- [ ] **Step 2: Run both.** Expected: FAIL.
- [ ] **Step 3: Implement.** The viewer mode has no target editing and no Practise buttons, and shows the student's name in the heading.
- [ ] **Step 4: Run** both suites, the typecheck and the build. Expected: all pass. Then browser check with stubs:
  - the tutor panel is read-only;
  - the admin reset asks for confirmation and posts.
- [ ] **Step 5: Commit** with the message "GAMSAT feedback for tutors and admins, with first-attempt reset".

## Self-review notes

**Spec coverage:**

| Spec goal | Task |
|---|---|
| 1 | 2, 4, 6 |
| 2 | 2, 4, 6 |
| 3 | 5, 6 |
| 4 | 4 (percentiles), 6 |
| 5 | 4, 6 |
| 6 | 1, 3 |
| 7 | 4, 7 |
| 8 | 5, 7 |

Non-goals (parents, emails, a Writing History view) have no task.

**Ruling for the executor to ledger:** Essay Marker sends `subject: 'gamsat'`, not the spec's "GAMSAT Section 2". It is stored as sent, and GAMSAT essays are identified by `essay_type`.
