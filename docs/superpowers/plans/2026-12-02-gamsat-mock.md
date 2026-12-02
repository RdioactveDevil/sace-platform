# GAMSAT Full Mock Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fixed GAMSAT mock papers (Mock A, Mock B) that students sit like test day: a Writing sitting, and a Reasoning sitting (Section 1, break, Section 3). Server-enforced timing, answers hidden until each section is submitted, estimated scaled scores, results per skill, and difficulty calibrated to ACER's practice papers.

**Architecture:**
- **Mock content** is copied out of review into its own tables (`mock_papers`, `mock_passages`, `mock_questions`), so practice can't see it.
- **Pure server libraries** hold the rules:
  - `lib/mock-papers.ts`: blueprint, fill, publishing a paper, item order.
  - `lib/mock-sitting.ts`: the timing state machine and the student view.
  - `lib/mock-scoring.ts`: curve, cohort, overall score.
  - `lib/essay-marking.ts`: marking extracted from `routes/writing.ts`.

  Thin routes sit in `routes/mocks.ts` (students) and `routes/gamsat-bank.ts` (admins and reviewers).
- **App:** the Mocks list, the sitting screen (split layout, like the computer-based test), the results screen, and admin additions on the bank board and in unit review.

**Tech Stack:** React + Vite, Express + TypeScript, Supabase Postgres (RLS), Anthropic via existing helpers.

**Spec:** `docs/superpowers/specs/2026-12-02-gamsat-mock-design.md`

## Global Constraints

- **Format** (constants in one place, `MOCK_FORMAT`):
  - Writing: 2 tasks (A, B) in 65 min.
  - Reasoning: Section 1, 62 questions in 100 min; break up to 30 min (can end early); Section 3, 75 questions in 150 min.
  - Overall = (S1 + S2 + 2 × S3) / 4, from unrounded section scores.
- **Mock blueprint** (one mock):
  - Section 1: Prose 19, Poetry 7, Drama & lyrics 4, Comparing texts 5, Arguments 5, Visual 9, Diagrams 3, Short stimuli 4, Social science data 6 (= 62).
  - Section 3: Biology 30, General Chemistry 18, Organic Chemistry 12, Physics 11, Quantitative reasoning 4 (= 75).
  - Difficulty bands 25/45/30.
  - Each topic within ±2 of blueprint; section totals exact.
- **Bank targets:** practice target + 2 × the mock blueprint per topic (Section 1 = 424, Section 3 = 450). Themes: 22 approved per task.
- **Units stay whole** in a mock. **Units publish all at once** (the #317 claim step).
- **Mock exclusions:** an item flagged `below_reference_level` can't go into a mock.
- **Answer secrecy:** students get mock content only through the API, and answers and solutions only after that section is submitted. Mock tables are service-role only. Students may SELECT their own `mock_attempts`.
- **Timing:** the server owns the clock. Grace for saves after the deadline is 10 s. A section past its deadline is auto-submitted on the next request. There is no pausing, and a submitted section can't be reopened.
- **Estimated curve** (fraction correct → score, piecewise linear, clamped 0–100): 0 → 20, 0.3 → 40, 0.5 → 55, 0.65 → 62, 0.75 → 68, 0.9 → 78, 1 → 85.
- **Cohort scaling:**
  - Who counts: finished first attempts only. Admins, tutors and GAMSAT reviewers never count.
  - Threshold: 50 such first attempts on the paper.
  - Score: the candidate's percentile mapped to N(mean 58, SD 10), clamped 0–100.
- **Section 2** = the mean of the two essay bands (0–100), labelled "AI-marked estimate".
- **Labels:** every score shown is labelled estimated or indicative, never official.
- **Mock themes** are approved directly into a mock. They are never served by Essay Marker and never readable by students directly.
- **Publishing a unit to a mock** deletes the original `passages` row. The visual finder's "used" check also reads `mock_passages.source_url`.
- **Calibration text:** written in our own words. No wording, passages, figures or items from the ACER papers go anywhere in the repo.
- **Deploy order:** the app works before the migration is applied (mock screens are hidden or empty).
- **Production:** the migration is applied only with the owner's go-ahead.
- **Tests:**
  - app: `cd artifacts/gradefarm && npm test && npx vite build`
  - API: `cd artifacts/api-server && npm test && npm run typecheck`

## Review Focus

1. **A student refreshes, closes the tab or edits their clock mid-section.** Expected: the deadline stays where the server set it, and saves after deadline + 10 s are refused. Test: Task 5, "the server's deadline can't be stretched".
2. **A student fetches a mock section, or a section they haven't submitted yet, and looks for answers.** Expected: no `answer_index`, `solution`, `checks` or `source_draft_id` until that section is submitted. Test: Task 5, "students never get answers before submitting".
3. **Mock material appearing in practice.** Expected: a mock theme is never picked by Essay Marker, and the original stimulus row is gone once its unit is in a mock. Test: Task 3, "mock content leaves practice".
4. **Two reviewers publishing into the same mock topic at once, or overfilling it.** Expected: the topic never exceeds blueprint + 2, and no unit is published twice. Test: Task 3, "a full topic refuses more".
5. **Essay marking failing** (timeout or a bad AI reply). Expected: the essay is kept, its band is null, and it is marked again when the results are viewed. Test: Task 6, "a failed essay mark is retried later".

---

### Task 1: Migration

**Files:**
- Create: `supabase/migrations/20261202000002_gamsat_mock.sql`
- Test: `artifacts/api-server/test/gamsat-mock-migration.test.ts`

**Interfaces:**
- **Produces (tables):**
  - `mock_papers`:
    - `id uuid pk default gen_random_uuid()`, `name text not null`;
    - `status text check in ('draft','live','retired') default 'draft'`;
    - `s1_curriculum_id uuid`, `s3_curriculum_id uuid`;
    - `theme_a_id uuid`, `theme_b_id uuid`;
    - `blueprint jsonb not null`, `item_order jsonb`;
    - `published_at timestamptz`, `created_at timestamptz default now()`.
  - `mock_passages`: `id uuid pk`, `paper_id uuid references mock_papers on delete cascade`, plus the same content columns as `passages`: `title`, `kind`, `body`, `parts`, `image_url`, `alt_text`, `credit`, `source_url`, `licence`, `table_data`, `graph`, `diagram`.
  - `mock_questions`:
    - `id uuid pk`, `paper_id uuid references mock_papers on delete cascade`;
    - `section text check in ('s1','s3')`, `topic text`, `subtopic text`;
    - `mock_passage_id uuid references mock_passages on delete cascade`, `set_position int`;
    - content: `question text`, `options jsonb`, `answer_index int`, `solution text`, `difficulty int`, `skills text[]`, `diagram jsonb`, `table_data jsonb`, `graph jsonb`, `image_url text`;
    - `checks jsonb`, `source_draft_id uuid`, `voided_at timestamptz`, `created_at`.
  - `mock_attempts`:
    - `id uuid pk`, `user_id uuid not null`, `paper_id uuid references mock_papers`;
    - `sitting text check in ('writing','reasoning')`, `first_attempt boolean not null`;
    - `state jsonb not null default '{}'`, `answers jsonb not null default '{}'`, `essays jsonb not null default '{}'`, `scores jsonb`;
    - `created_at`, `finished_at timestamptz`.
    - Unique index `mock_attempts_first` on (`user_id`, `paper_id`, `sitting`) where `first_attempt`.
- **Produces (columns):**
  - `draft_questions.published_to text`;
  - `writing_themes.mock_paper_id uuid references mock_papers on delete set null`.
- **Produces (RLS):**
  - RLS is enabled on all four tables, with no policies on `mock_papers`, `mock_passages` or `mock_questions` (service role only).
  - `mock_attempts_read_own` (SELECT `user_id = auth.uid()`).
  - `writing_themes_read_approved` is re-created with `status = 'approved' and mock_paper_id is null`.
- **Produces (targets):** an `update curriculum_topics set target_questions = …` for GAMSAT topics, only where the current value equals the old default:
  - Section 1: Prose 90 → 128, Poetry 35 → 49, Drama & lyrics 20 → 28, Comparing texts 25 → 35, Arguments 25 → 35, Visual 45 → 63, Diagrams 15 → 21, Short stimuli 20 → 28, Social science data 25 → 37.
  - Section 3: Biology 120 → 180, General Chemistry 70 → 106, Organic Chemistry 50 → 74, Physics 45 → 67, Quantitative reasoning 15 → 23.

- [ ] **Step 1: Write the failing test.** In `gamsat-mock-migration.test.ts`:
  - every table, column, index and policy name above appears;
  - no `create policy … on public.mock_questions`, `mock_passages` or `mock_papers`;
  - the theme policy contains `mock_paper_id is null`;
  - the target update has `'Prose', 90, 128` and `'Biology', 120, 180`;
  - the Section 1 new targets sum to 424 and the Section 3 ones to 450 (parse the values list).
- [ ] **Step 2:** Run `npx tsx --test test/gamsat-mock-migration.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Write the migration. Make it idempotent: `if not exists`, and `drop policy if exists` before `create`.
- [ ] **Step 4:** Run the test. Expected: PASS. Then apply the migration twice to a throwaway Postgres 16 with the 20261201000003/20261202000001 schema stubs (as in #317) and check:
  - a student can't select `mock_questions`;
  - a student can select only their own `mock_attempts`;
  - an approved theme with `mock_paper_id` set is invisible to a student.
- [ ] **Step 5:** Commit with the message "Migration for GAMSAT mock papers, attempts and raised targets".

### Task 2: Difficulty calibration in generation and the exam check

**Files:**
- Create: `artifacts/api-server/src/lib/gamsat-calibration.ts`
- Modify: `lib/gamsat-units.ts` (`unitSystemPrompt`), `lib/exam-likeness.ts`, `artifacts/gradefarm/src/lib/unitReview.js` (`FLAG_LABEL`)
- Test: `artifacts/api-server/test/gamsat-calibration.test.ts`

**Interfaces:**
- **Produces:**
  - `CALIBRATION: { s1: string; s3: string }`: the spec's "Section 1 at that level" and "Section 3 at that level" lists rewritten as prompt guidance, in our own words.
  - `calibrationFor(style: GamsatStyle): string`: s1 text for the Section 1 styles, s3 text for `gamsat_science`.
  - `EXAM_FLAGS` gains `below_reference_level`. `FLAG_LABEL.below_reference_level = 'Easier than the ACER practice papers'`.
  - `unitSystemPrompt(style, …)` includes `TARGET LEVEL:` plus `calibrationFor(style)`.
  - `examSystemPrompt(style)` describes the reference level and the new flag. A score of 4–5 requires that level.

- [ ] **Step 1: Write the failing tests:**
  - `unit prompts carry the target level`: the `gamsat_science` prompt contains "TARGET LEVEL" and "without a calculator"; the `gamsat_text` prompt contains "line" (line references).
  - `the exam check knows the reference level`: the prompt contains `below_reference_level`, and `cleanExamChecks` keeps that flag.
  - `the calibration copies no ACER wording`: the calibration text doesn't contain distinctive phrases from the papers. Assert it excludes "Infant System", "Brummell", "flounder", "tsetse", "paclitaxel", "bungee" and "pendulum".
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the API suite and the typecheck. Expected: PASS.
- [ ] **Step 5:** Commit with the message "Calibrate GAMSAT generation and the exam check to ACER's level".

### Task 3: Publishing units and themes into a mock

**Files:**
- Create: `artifacts/api-server/src/lib/mock-papers.ts`
- Modify: `lib/unit-publish.ts` (destination), `lib/writing-themes.ts` (`pickTheme`, `reviewTheme`), `routes/gamsat-bank.ts`, `routes/writing-themes.ts`, `lib/visual-finder` or wherever the "already used" `source_url` check lives
- Test: `artifacts/api-server/test/mock-papers.test.ts`

**Interfaces:**
- **Produces:**
  - `MOCK_BLUEPRINT: { s1: Record<string, number>; s3: Record<string, number> }`, from Global Constraints.
  - `sectionOf(subjectName: string): 's1' | 's3' | null`.
  - `mockFill(db, paperId): Promise<{ s1: Record<topic, number>; s3: Record<topic, number>; bands: Record<Band, number>; themes: { A: boolean; B: boolean } }>`.
  - `roomFor(fill, blueprint, section, topic, adding: number): boolean`: fill + adding ≤ blueprint + 2.
  - `suggestMock(papers: { id; fill; blueprint }[], section, topic): string | null`: the draft paper furthest below blueprint for that topic.
  - `publishUnit(db, passageId, reviewerId, destination: 'bank' | string = 'bank')`:
    - `'bank'` behaves as today.
    - For a paper id, after the same claim and plan steps it refuses (409) when:
      - the paper isn't `draft`;
      - there's no room: "Mock A already has its N Prose questions";
      - any approved question has `checks.exam.flags` containing `below_reference_level`: "Question N is easier than the reference level: publish it to the bank instead".
    - Otherwise it copies the passage to `mock_passages` and the approved questions (renumbered) to `mock_questions` with `section` and `source_draft_id`, sets the drafts to `approved` with `published_to = paperId`, and deletes the `passages` row.
  - `decideDraft(…, destination)`: the same for a single question.
  - `POST /api/admin/gamsat/units/:passageId/publish` accepts body `{ destination }`.
  - **Mock admin routes:**
    - `GET /api/admin/mocks`: papers plus fill and suggestions;
    - `POST /api/admin/mocks`: admin only, `{ name }`, creates a draft with `MOCK_BLUEPRINT`.
  - `reviewTheme(db, id, { status: 'approved', mock: { paperId, task } }, reviewerId)`: approves and sets `mock_paper_id` plus the paper's `theme_a_id`/`theme_b_id`. It refuses a theme that is already approved or a paper whose slot is already filled.
  - `pickTheme` filters `mock_paper_id is null`.

- [ ] **Step 1: Write the failing tests:**
  - `a unit published to a mock lands in the mock tables, not the bank`.
  - `mock content leaves practice`: the original passage row is deleted; `pickTheme` never returns a theme with `mock_paper_id`; the visual-finder used-check sees `mock_passages.source_url`.
  - `a full topic refuses more`: two concurrent publishes into a topic with room for one unit → one 200, one 409; the fill never exceeds blueprint + 2.
  - `a below-reference item can't go into a mock but can go to the bank`.
  - `the suggestion is the mock furthest below blueprint`.
  - `a theme is approved straight into a mock slot once`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement. Keep the existing bank path byte-for-byte in behaviour: the existing `unit-publish` tests must still pass.
- [ ] **Step 4:** Run the API suite and the typecheck. Expected: PASS.
- [ ] **Step 5:** Commit with the message "Publish reviewed units and themes into a mock paper".

### Task 4: Publishing a paper, its order and voiding

**Files:**
- Modify: `lib/mock-papers.ts`, `routes/gamsat-bank.ts`
- Test: add to `test/mock-papers.test.ts`

**Interfaces:**
- **Produces:**
  - `paperReady(fill, blueprint): { ok: boolean; reasons: string[] }`. It is ok only when:
    - Section 1 has exactly 62 and Section 3 exactly 75;
    - every topic is within ±2;
    - themes A and B are attached.

    Reasons use exact copy, e.g. "Section 1 has 60 of 62 questions", "Poetry has 4 (needs 5–9)", "No Task B theme yet".
  - `orderItems(units: { passageId; topic; size }[], seed: string): { s1: string[]; s3: string[] }`:
    - deterministic for a seed;
    - units are kept whole;
    - no two consecutive units share a topic where avoidable (round-robin over topics in a seeded shuffle).
  - `publishPaper(db, paperId)`: admin only. It refuses with the reasons, otherwise sets `item_order` (question ids per section, in order), `status 'live'` and `published_at`.
  - `voidMockQuestion(db, questionId)`: admin only. It sets `voided_at` and re-scores all attempts through Task 6's `rescoreAttempt`. Wire it once Task 6 exists; until then the route returns 501.
  - **Routes:**
    - `POST /api/admin/mocks/:id/publish`;
    - `POST /api/admin/mocks/questions/:id/void`;
    - `GET /api/admin/mocks/:id/stats`: per-item p-values from first finished attempts, with items over 0.9 flagged.

- [ ] **Step 1: Write the failing tests:**
  - `a paper publishes only when both sections are exactly full and both themes are set`.
  - `item order is stable, keeps units whole and spreads topics`.
  - `a live paper takes no more content` (publishUnit to it → 409).
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit with the message "Publish a mock paper with a fixed, interleaved order".

### Task 5: Sitting a mock (server)

**Files:**
- Create: `artifacts/api-server/src/lib/mock-sitting.ts`, `artifacts/api-server/src/routes/mocks.ts` (register it)
- Test: `artifacts/api-server/test/mock-sitting.test.ts`

**Interfaces:**
- **Produces:**
  - `MOCK_FORMAT = { writing: { minutes: 65 }, s1: { minutes: 100, questions: 62 }, break: { minutes: 30 }, s3: { minutes: 150, questions: 75 }, graceSeconds: 10 }`.
  - `SittingState = { section: 'writing' | 's1' | 'break' | 's3' | 'done'; sections: Record<string, { startedAt: number; deadline: number; submittedAt?: number }> }`.
  - `startState(sitting, now): SittingState`.
  - `settle(state, now): SittingState`:
    - auto-submits a section whose deadline has passed;
    - moves s1 → break → s3 (the break deadline is start + 30 min; s3 starts at the break's end or when the break is ended early);
    - moves the last section → `done`.
  - `canSave(state, now): boolean`: true while now ≤ deadline + grace.
  - `submitSection(state, now)` and `endBreak(state, now)`.
  - `studentQuestion(q)`: only id, stem, options, diagram, `table_data`, graph, `image_url`, `set_position`, unit size and passage id.
  - `canSitMocks(caller, db)`: staff, or an active `user_subscriptions` row for both the S1 and S3 subject names (stage '' or 'GAMSAT').
  - **Routes:**
    - `GET /api/mocks`: live papers and the caller's attempt status per sitting.
    - `POST /api/mocks/:paperId/sittings/:sitting/start`: creates the attempt (`first_attempt` true if none exists) or resumes it, settles the state, and returns `{ attempt: { id, state, answers }, content }`, where content is the current section's passages and questions (student view) in `item_order`, or the two themes for writing.
    - `PUT /api/mocks/attempts/:id/answers` `{ answers }`: settles first, saves only the current section's question ids, refuses (409) once `canSave` is false.
    - `POST /api/mocks/attempts/:id/submit-section` and `POST /api/mocks/attempts/:id/end-break`.
    - `PUT /api/mocks/attempts/:id/essays` `{ A?, B? }` for writing.
  - Every attempt route checks that `attempt.user_id === caller.userId`.

- [ ] **Step 1: Write the failing tests:**
  - `the server's deadline can't be stretched`: a start at t sets the s1 deadline to t + 100 min; a save at the deadline + 11 s → 409; resuming at t + 50 min keeps the same deadline.
  - `a section past its deadline submits itself and the break follows`: settle at t + 101 min → section `break`, with s1 submitted.
  - `ending the break early starts Section 3 now`.
  - `students never get answers before submitting`: the start content has no `answer_index`, `solution`, `checks` or `source_draft_id` keys anywhere (deep check).
  - `only entitled students can sit a mock`.
  - `someone else's attempt is refused`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement. Use `Date.now()` on the server only. The client clock is never read.
- [ ] **Step 4:** Run the API suite and the typecheck. Expected: PASS.
- [ ] **Step 5:** Commit with the message "Sit a GAMSAT mock with a server-held clock".

### Task 6: Marking and scoring

**Files:**
- Create: `artifacts/api-server/src/lib/essay-marking.ts`, `artifacts/api-server/src/lib/mock-scoring.ts`
- Modify: `routes/writing.ts` (use `markEssay`), `routes/mocks.ts` (result route), `lib/mock-papers.ts` (`voidMockQuestion` wiring)
- Test: `artifacts/api-server/test/mock-scoring.test.ts`, `artifacts/api-server/test/essay-marking.test.ts`

**Interfaces:**
- **Produces:**
  - `markEssay({ essayType, prompt, content, subject, mode }, opts: { band?: boolean }, deps?: { ask? }): Promise<Feedback & { band?: number }>`. This is the existing feedback logic moved out of the route, with identical responses for existing callers. With `band`, the system prompt asks for `"band": 0–100`, and the result clamps and rounds it.
  - `estimatedScore(p: number): number`: the Global Constraints curve, unrounded.
  - `percentile(value, values: number[]): number`: share strictly below plus half of ties, 0–100.
  - `cohortScore(pct: number): number`: inverse normal CDF of pct/100 (clamped to 0.5–99.5), mapped to 58 + 10z and clamped 0–100.
  - `overallScore(s1, s2, s3): number`: (s1 + s2 + 2·s3)/4.
  - `scoreReasoning(paperQuestions, answers): { s1: { correct, total, p }, s3: …, skills: Record<skill, { correct, total }> }`. Voided questions are excluded.
  - `cohortFor(db, paperId, sitting)`: finished first attempts whose users aren't admin, tutor or GAMSAT reviewer.
  - `rescoreAttempt(db, attemptId)`.
  - `GET /api/mocks/attempts/:id/result`:
    - settles the state, marks any unmarked essays (retrying failures), scores, and stores `scores`;
    - returns the scores with method labels (`estimated curve` or `scaled against N candidates`);
    - returns per-skill results, time used per section, and percentiles once the cohort is at least 50;
    - returns the review (with answers and solutions) for submitted sections only;
    - returns the overall score when the first writing and first reasoning attempts are both finished.

- [ ] **Step 1: Write the failing tests:**
  - `the curve hits its points`: estimatedScore(0.5) = 55, (0.75) = 68, (1) = 85, (0.4) = 47.5.
  - `overall weights Section 3 twice`: overallScore(60, 70, 65) = 65.
  - `cohort scaling starts at 50 finished first attempts and ignores staff and retakes`.
  - `cohortScore(50) is 58 and is monotonic`.
  - `voided questions count for nobody`.
  - `a failed essay mark is retried later`: the first `markEssay` throws, so `essays.A.band` is null and the result says marking is pending; a second result call marks it.
  - `Essay Marker's existing responses are unchanged`: the route response shape is identical for a stubbed model reply.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement. Wire `voidMockQuestion` to `rescoreAttempt` for every attempt on that paper.
- [ ] **Step 4:** Run the API suite and the typecheck. Expected: PASS.
- [ ] **Step 5:** Commit with the message "Score GAMSAT mocks: curve, cohort scaling, essays and overall".

### Task 7: Mocks list and sitting screen (app)

**Files:**
- Create: `artifacts/gradefarm/src/lib/mockSitting.js` (+ test), `components/MocksScreen.jsx`, `components/MockSitting.jsx`, `components/MockWriting.jsx`
- Modify: `App.jsx` (route `/mocks`, nav item "GAMSAT mocks" for entitled students: those with a GAMSAT subject), `lib/adminApi.js` if a PUT helper is needed

**Interfaces:**
- **Consumes:** the Task 5 routes.
- **Produces:**
  - `timeLeft(deadline, serverOffsetMs, now)`. The offset is measured from the server's `now` in each response, so the clock shown is the server's.
  - `unitHeader(size) → 'There are N questions in this unit.'`
  - `navigatorItems(questions, answers, flags)`: number, answered and flagged per question.
  - `debounceSave(fn, ms = 1500)`.
- **`MockSitting` layout, matching the computer-based test:**
  - the stimulus on the left (with "Page 1 / Additional information" tabs when the passage has parts);
  - the question on the right;
  - the countdown at the top right;
  - a flag button;
  - a navigator drop-down and a review screen before submitting;
  - the break screen with "End break and start Section 3".

  When the clock reaches 0 it calls the server, which settles the state.
- **`MockWriting`:** the two themes, two composers with word counts, one shared 65-minute clock, and essays saved as you type.

- [ ] **Step 1: Write the failing tests:**
  - `the shown clock follows the server, not the device`.
  - `the unit header reads like the real test`.
  - `the navigator shows answered and flagged`.
  - `saves are debounced`.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test && npx vite build`, then run a Playwright check against stubbed routes: start, answer, flag, reload (the clock continues), time-out and auto-submit, break, Section 3. Expected: PASS and no page errors.
- [ ] **Step 5:** Commit with the message "Sit GAMSAT mocks: list, timed sections, break and writing".

### Task 8: Results screen (app)

**Files:**
- Create: `components/MockResults.jsx`, `lib/mockResults.js` (+ test)

**Interfaces:**
- **Produces:**
  - `scoreLabel(score, method) → '~64 (estimated)'` or `'64 (scaled against 73 candidates)'`.
  - `skillRows(skills)`: skills sorted weakest first, with percentages.
- **The screen shows:**
  - the section scores and the overall score, labelled;
  - percentiles when present;
  - the per-skill table;
  - the time used;
  - "Essay marking in progress" while any band is null;
  - the review of every submitted question (your answer, the right answer, the worked solution);
  - the essay feedback by criterion.

- [ ] **Step 1: Write the failing tests:**
  - `labels never say official`.
  - `skills sort weakest first`.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test && npx vite build`, then do a browser check with stubbed results. Expected: PASS.
- [ ] **Step 5:** Commit with the message "Show GAMSAT mock results".

### Task 9: Admin and reviewer additions (app)

**Files:**
- Modify: `GamsatBankBoard.jsx` (a "Mocks" tab: per paper, blueprint against fill per topic, the difficulty spread, the themes, "Publish mock" for admins with the reasons, per-item p-values with flagged items, and void), `GamsatUnitReview.jsx` (the destination picker on the publish step, with the suggestion pre-selected), `ThemeReview.jsx` ("Approve for Mock A / B" with the task slot)
- Create: `lib/mockAdmin.js` (+ test)

**Interfaces:**
- **Produces:**
  - `fillRows(fill, blueprint)`: topic, has, needs, and a state of `short`, `ok` or `over`.
  - `destinationOptions(papers, section, topic, size)`: the bank plus mocks with room, the suggested one first.

- [ ] **Step 1: Write the failing tests:**
  - `fill rows mark short, ok and over`.
  - `only mocks with room are offered, the suggestion first`.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test && npx vite build`, then do a browser check of the Mocks tab and the publish picker with stubs. Expected: PASS.
- [ ] **Step 5:** Commit with the message "Build mock papers from the bank board and unit review".

### Task 10: Ship

- [ ] **Step 1:** Run both suites, the typecheck and the build.
- [ ] **Step 2:** Push and open the PR. Its description says:
  - the migration `20261202000002_gamsat_mock` is required, and is applied only with the owner's go-ahead;
  - the timings come from public guides and ACER's practice tests;
  - the calibration source is described, not copied.
