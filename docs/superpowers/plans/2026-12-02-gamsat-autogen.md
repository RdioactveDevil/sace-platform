# GAMSAT Auto-generation, Comeback and Play-while-you-wait Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** GAMSAT practice fills itself, as VCE/SACE does. Sets that pass five automated gates go live as "auto-checked". Reviewers spot-check them, and bad ones are pulled back automatically. Students get a whole-set comeback after a missed set, and can play a game while they wait for new questions.

**Architecture:**
- The gates are pure functions in `lib/gamsat-gates.ts`.
- The run pipeline (lock, caps, generate, gate, publish or queue) lives in `lib/gamsat-autogen.ts`, behind `routes/gamsat-autogen.ts`.
- Pull-back, report fixes and the server-side hidden check live in `lib/gamsat-pullback.ts`, hooked into the existing report and answer routes.
- Spot-check and seeding are admin routes on the bank board.
- The app reuses the VCE/SACE prefetch hook points and the break games.

**Tech Stack:**
- API: Express + TypeScript, tested with `tsx --test` against `test/fake-supabase.ts`.
- App: React + Vite, tested with `node --test` on `src/lib/*.js`.
- Database: Supabase Postgres.

**Spec:** `docs/superpowers/specs/2026-12-02-gamsat-autogen-design.md`

## Global Constraints

**Generation runs:**
- Low-water mark: 8 unseen questions in the session (`PREFETCH_LOW_WATER`).
- One top-up per session at a time, for its thinnest subtopic.
- Batch: 2 sets per run (`SETS_PER_RUN = 2`). Visual makes 3 images per run (`VISUAL_PER_RUN = 3`).
- Lock: one open run per `topic_id`. A run older than 5 minutes is stale and closed (`RUN_STALE_MS = 300_000`).

**Daily limits (UTC day):**
- 40 sets attempted per topic (`TOPIC_DAILY_SETS = 40`). Failed sets count. Seed runs don't count.
- 10 top-ups per student, of kind `topup` or `comeback` (`STUDENT_DAILY_RUNS = 10`).

**Gates:**
- A question is dropped if its exam score is below 3, or it has any of: `below_reference_level`, `too_easy_for_level`, `answer_in_question`, `ambiguous_best_answer`, `stimulus_not_needed`, `recall_not_reasoning`, `giveaway_distractor`.
- If the exam check itself fails, the set is queued for review.
- Duplicate: the normalised title is equal to an existing one, or the token overlap of the first 300 characters of the body is at least 0.8. Compared against `passages` and `mock_passages`.

**Pull-back** (live, auto-checked, not reviewed sets only):
- 3 or more reports across the set's questions since it went live, whatever their outcome; or
- a question with 20 or more first answers where some wrong option was chosen more often than the key. Checked at the 20th answer and every 10th after.
- Reviewed sets are never pulled automatically.

**Hidden reasons** in `curriculum_hidden_questions`:
- `retired_spot_check`, `pulled_back`, `auto_removed`.
- Hidden questions are refused by the server to non-staff, and left out of feedback estimates.

**Seeding:**
- Seeds a topic until it has 30 live sets (reviewed and auto-checked together); skips a topic already there.
- Obeys the lock but not the daily caps.

**Never:**
- Auto-checked sets in mocks.
- Single-question generation for questions with a passage.
- Changes to mock tables.

**Copy:**
- Waiting: "Your next set is being written, about 1–2 minutes."
- Out today: "No new questions on this topic today. Try another topic or a mixed session."
- Ready: "Your questions are ready".
- Games earn no XP and don't count toward the 30-answer break.

**Process:** migrations are applied to production only with the owner's go-ahead, and are verified on local Postgres 16 first.

## Review Focus

1. **Many students run low in the same topic at once.** Expected: one run writes 2 sets; the others get `busy` and wait for those. Test: Task 3, "one run per topic at a time".
2. **A run dies mid-way** (timeout or crash). Expected: its lock is released after 5 minutes, and its attempted sets still count toward the daily cap. Test: Task 3, "a stale run is closed and failed sets count".
3. **A set is pulled or retired while a student has it open.** Expected: the server refuses to present or mark it, and the session moves on. Test: Task 5, "hidden questions are refused to students".
4. **A bad-question report on the question a part's `from_position` points at, or one that would drop the set below its minimum.** Expected: the whole set is pulled, not one question hidden. Test: Task 5, "hiding never breaks a set".
5. **A student hits their daily limit, or a top-up fails.** Expected: the honest "No new questions on this topic today…" message, never an endless wait. Test: Task 8, "the wait screen tells the truth".

---

### Task 1: Migration

**Files:**
- Create: `supabase/migrations/20261202000004_gamsat_autogen.sql`
- Test: `artifacts/api-server/test/gamsat-autogen-migration.test.ts`

**Interfaces:**
- Produces:
  - **`passages`** gains:
    - `auto_checked boolean not null default false`
    - `reviewed_at timestamptz`
    - `reviewed_by uuid`
    - `pulled_at timestamptz`
    - `gate_report jsonb`
    - `fix_log jsonb not null default '[]'`
  - **`gamsat_generation_runs`:**
    - columns: `id uuid pk default gen_random_uuid()`, `curriculum_id uuid`, `topic_id uuid not null`, `subtopic_id uuid`, `triggered_by uuid`, `kind text check in ('topup','comeback','seed')`, `started_at timestamptz default now()`, `finished_at timestamptz`, `sets_attempted int default 0`, `sets_live int default 0`, `sets_queued int default 0`, `error text`;
    - a unique index `gamsat_generation_runs_open` on `(topic_id) where finished_at is null`;
    - an index on `(triggered_by, started_at)`;
    - RLS enabled with no policies.

- [ ] **Step 1: Write the failing test.** Read the SQL file. Test "autogen migration adds its columns, run table and lock":
  - Every column name above appears.
  - `create unique index if not exists gamsat_generation_runs_open` and `where finished_at is null` appear.
  - `alter table public.gamsat_generation_runs enable row level security` appears.
  - There is no `create policy` on `gamsat_generation_runs`.
  - Every statement is idempotent (`if not exists` / `add column if not exists`).
- [ ] **Step 2: Run** `cd artifacts/api-server && npx tsx --test test/gamsat-autogen-migration.test.ts`. Expected: FAIL (file missing).
- [ ] **Step 3: Write the migration.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Check on local Postgres 16** (stub `passages` and `auth.uid()`).
  - Apply the file twice.
  - Insert two open runs for one `topic_id`.
  - Expected: the second insert fails with 23505. After finishing the first run, a new open run inserts fine. The `authenticated` role can't select from the runs table.
- [ ] **Step 6: Commit** with the message "Add GAMSAT auto-generation columns and run table".

### Task 2: Quality gates

**Files:**
- Create: `artifacts/api-server/src/lib/gamsat-gates.ts`
- Modify: `artifacts/api-server/src/lib/gamsat-units.ts`:
  - Add `produceUnitChecked`, which returns every question with its answer verdict, *before* dropping any.
  - Make `checkExamLikeness` throw on failure instead of returning all-null. Existing callers in `generateGamsatUnits` already catch it.
  - Visual sets pass their image to the exam check.
- Test: `artifacts/api-server/test/gamsat-gates.test.ts`

**Interfaces:**
- Consumes: `GamsatUnit`, `GamsatStyle`, `keepUnit`, `styleSpec`, `sanitizeStimulus`, `ExamCheck`.
- Produces:
  - `BLOCKING_FLAGS: readonly string[]`: the seven flags in Global Constraints.
  - `MIN_EXAM_SCORE = 3`
  - `type QuestionGate = { kept: boolean; reasons: string[] }`, where each reason is one of `"answer"`, `"exam_score"`, `"flag:<name>"`.
  - `type GateResult = { live: boolean; reasons: string[]; questions: QuestionGate[]; keptQuestions: PassageQuestion[] }`
  - `gateUnit(unit: GamsatUnit, style: GamsatStyle | "visual", exam: ExamCheck[] | null, existing: Array<{ title?: string | null; body?: string | null }>): GateResult`. The `answer` verdict comes from `q.checks.answer`, where verifier verdict `correct` passes. Unit-level reasons:
    - `"exam_check_failed"` when `exam` is null;
    - `"figure"`: a Section 3 set without `table_data`, `graph` or `diagram`; `gamsat_data` without a table or chart; `gamsat_diagram` without `diagram.svg`; or any figure that `sanitizeStimulus` drops;
    - `"duplicate"`;
    - `"too_few"` when `keepUnit` fails after the drops.

    `live` is true only when there are no unit-level reasons.
  - `isDuplicate(stimulus: { title?: string; body?: string }, existing: Array<{ title?: string | null; body?: string | null }>): boolean`: normalise by lowercasing, collapsing whitespace and stripping punctuation. A duplicate has an equal normalised title, or a token Jaccard overlap of at least 0.8 on the first 300 characters of the body.
  - `produceUnitChecked(o: UnitRequest): Promise<{ unit: GamsatUnit; exam: ExamCheck[] | null } | null>`: null only when the writer returns nothing parseable.

- [ ] **Step 1: Write the failing tests:**
  - **"a clean set goes live":** 4 questions, all with answer `correct`, exam score 4 and no flags; a prose stimulus; nothing existing. Expected: `live: true`, 4 kept.
  - **"blocking flags and low scores drop questions; too_wordy alone doesn't":** with q2 flagged `below_reference_level`, q3 scored 2 and q4 flagged `too_wordy`:
    - kept = [q1, q4];
    - reasons `["flag:below_reference_level"]` and `["exam_score"]`;
    - unit reason `too_few`, because `gamsat_text` needs 3.
  - **"a failed exam check queues the set":** `gateUnit(u, "gamsat_text", null, [])` → `live: false`, reasons include `exam_check_failed`.
  - **"figures are required where the format needs them":**
    - a `gamsat_science` set with no table, graph or diagram → `figure`;
    - a `gamsat_diagram` set with `diagram: { svg: "" }` → `figure`.
  - **"near-duplicates are caught":**
    - the same title with different case and punctuation → true;
    - a body sharing 85% of the tokens in its first 300 characters → true;
    - an unrelated body → false.
  - **"the exam check reports its own failure":** `checkExamLikeness` with a stub `ask` that throws rejects (it used to resolve all-null).
- [ ] **Step 2: Run** `npx tsx --test test/gamsat-gates.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Update `generateGamsatUnits`' catch so it keeps its current behaviour for the review-queue path.
- [ ] **Step 4: Run** the gates tests plus `npx tsx --test test/gamsat-units*.test.ts test/exam-likeness*.test.ts`. Expected: PASS. If an existing test pinned the all-null behaviour, update it and record a ruling.
- [ ] **Step 5: Commit** with the message "GAMSAT quality gates for auto-checked sets".

### Task 3: Runs: lock, caps, generate, publish or queue

**Files:**
- Create: `artifacts/api-server/src/lib/gamsat-autogen.ts`
- Test: `artifacts/api-server/test/gamsat-autogen.test.ts`

**Interfaces:**
- Consumes: Task 2 (`gateUnit`, `produceUnitChecked`, `isDuplicate`); `insertPassageSets` (`passages.ts`) with `table: "questions"` for live sets and `table: "draft_questions"` for queued ones; the `generateGamsatToDrafts` target shape.
- Produces:
  - `type RunKind = "topup" | "comeback" | "seed"`
  - `type RunTarget = { curriculumId: string; topicId: string; subtopicId: string | null; subject: string; topic: string; subtopic: string; topicCode: string; style: GamsatStyle | "visual" }`
  - `resolveTarget(db, topicCode: string): Promise<RunTarget | null>`: resolves a subtopic code (`T{n}.{m}`) to its GAMSAT topic and style. Null for a non-GAMSAT topic.
  - `claimRun(db, target: RunTarget, userId: string | null, kind: RunKind, now: number): Promise<{ ok: true; runId: string } | { ok: false; status: "busy" | "capped" }>`
    - First closes open runs older than `RUN_STALE_MS` (sets `finished_at`, `error = 'stale'`).
    - `busy` if an open run exists for the topic.
    - `capped` if, for kind ≠ seed, the topic's sets attempted today (sum of `sets_attempted`, non-seed runs) plus `SETS_PER_RUN` would pass 40, or the user's top-up and comeback runs today number 10 or more.
    - Inserts the run. A 23505 error means `busy`.
  - `finishRun(db, runId, counts: { attempted: number; live: number; queued: number }, error?: string): Promise<void>`
  - `runTopUp(db, target: RunTarget, runId: string, deps?: { produce?; examCheck?; visual? }): Promise<{ liveQuestionIds: string[]; live: number; queued: number; attempted: number }>`
    - Writes `SETS_PER_RUN` sets in parallel (Visual: Task 4's `autoVisualSets`).
    - Loads existing titles and bodies for the duplicate check from `passages` (same curriculum) and `mock_passages`.
    - Gates each set:
      - **Live:** insert the kept questions with `table: "questions"`, set the passage's `auto_checked = true` and its `gate_report`.
      - **Queued:** insert *all* questions with `table: "draft_questions"`, with `gate_report` on the passage.
    - Counts every set it attempted.
    - `finishRun` always runs, also when a set throws.

- [ ] **Step 1: Write the failing tests** (fake world with one GAMSAT curriculum, Prose topic and subtopic `T1.1`; stub `produce` and `examCheck`):
  - **"one run per topic at a time":** with the first run still open, a second `claimRun` for the same topic gives `busy`. After `finishRun`, a new claim gives `ok`.
  - **"a stale run is closed and failed sets count":**
    - An open run started 6 minutes ago is closed with `error: "stale"`, and the new claim succeeds.
    - With today's runs totalling 39 attempted sets, a non-seed claim gives `capped`.
    - With 10 top-up runs today for user `stu`, `capped`.
    - A `seed` claim ignores both caps.
  - **"passing sets go live, failing sets are queued":**
    - `produce` returns one clean set and one with a failed exam check.
    - Expected: 1 passage with `auto_checked: true` and its questions in `questions`; 1 passage whose questions are in `draft_questions` with `gate_report.reasons` including `exam_check_failed`.
    - The run row has `sets_attempted 2, sets_live 1, sets_queued 1` and `finished_at` set.
  - **"a set that throws still finishes the run":** `produce` throws for one set. The run finishes with attempted 2 and live 1.
  - **"resolveTarget only takes GAMSAT topics":** a VCE subtopic code gives null.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** with the message "GAMSAT auto-generation runs: lock, caps, gate, publish or queue".

### Task 4: Top-up, status, seed endpoints and automatic Visual sets

**Files:**
- Create: `artifacts/api-server/src/routes/gamsat-autogen.ts`, registered in `routes/index.ts`.
- Modify: `artifacts/api-server/src/lib/visual-stimulus.ts`. Add `autoVisualSets(admin, target, count: number, deps?)`:
  - picks the kind by rotating `["artwork", "cartoon", "photo", "poster"]` by the day of the year, and a theme from a fixed list of 12 GAMSAT-style themes in the file;
  - screens and uses up to `count` candidates through the existing `findTen` steps;
  - returns the produced units with their exam results for Task 3 to gate (style `"visual"`).
- Modify: `artifacts/api-server/src/lib/gamsat-autogen.ts`. Add:
  - `topUp(db, caller, body, now)`
  - `topUpStatus(db, caller, topicCode, since: number, now)`
  - `seedStep(db, caller, body, now)`
- Test: `artifacts/api-server/test/gamsat-autogen-routes.test.ts`

**Interfaces:**
- Produces:
  - **`POST /api/gamsat/topup { topicCode, reason }`** (`requireUser`). The caller must have an active subscription to the topic's GAMSAT subject, or be staff (otherwise 403). Returns:
    - `{ status: "done", questions: Row[], live, queued }`, where `questions` are the full live `questions` rows (as `/api/generate-questions` returns them);
    - or `{ status: "busy" | "capped" | "failed" }`.
  - **`GET /api/gamsat/topup/status?topicCode=&since=`** → `{ running: boolean, questions: Row[] }`: live auto-checked questions in that subtopic created after `since`.
  - **`POST /api/admin/gamsat/seed { curriculumId }`** (admins only). Finds the first topic with fewer than 30 live sets, runs one seed run for it, and returns `{ topic, liveSets, target: 30, done: boolean }`. `done` is true when every topic is at 30.

- [ ] **Step 1: Write the failing tests:**
  - **"top-up checks access and returns live rows":**
    - A student without a subscription gets 403.
    - A subscribed student gets `done` with the live rows.
    - A second immediate call gets `busy` (the first left a run open: use a stub `produce` that resolves only after the claim).
  - **"status lists questions that went live since a time":** two live questions, one created before `since` → only the newer one is listed.
  - **"seeding walks topics until each has 30 live sets":** Prose with 30 live sets is skipped, and Poetry with 2 is seeded. Non-admins get 403.
  - **"visual top-ups choose their own kind":** `autoVisualSets` with a stub search uses the kind for the given day, and returns units carrying their image.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and `npx tsc --noEmit -p .`. Expected: PASS, and a clean typecheck.
- [ ] **Step 5: Commit** with the message "Top-up, status and seed endpoints; Visual sets fill automatically".

### Task 5: Hidden on the server, pull-back, and set-safe report fixes

**Files:**
- Create: `artifacts/api-server/src/lib/gamsat-pullback.ts`
- Modify: `artifacts/api-server/src/routes/answers.ts`:
  - `readableIds` leaves out, for non-staff, questions hidden with any of the three hidden reasons;
  - after a first answer is recorded, call `checkAnswerPullBack`.
- Modify: `artifacts/api-server/src/routes/report-question.ts`:
  - after a report is inserted, call `checkReportPullBack`;
  - questions with a `passage_id` go through `resolveGamsatReport`.
- Modify: `artifacts/api-server/src/lib/gamsat-feedback.ts`: `loadPractice` and `practiceSet` leave out hidden questions.
- Test: `artifacts/api-server/test/gamsat-pullback.test.ts`

**Interfaces:**
- Produces:
  - `HIDDEN_REASONS = ["retired_spot_check", "pulled_back", "auto_removed"] as const`
  - `hiddenIds(db, ids: string[]): Promise<Set<string>>`
  - `pullBackSet(db, passageId: string, why: string): Promise<void>`: hides every question in the set (reason `pulled_back`), sets `pulled_at`, and appends `{ at, kind: "pulled", why }` to `fix_log`.
  - `checkReportPullBack(db, questionId: string): Promise<boolean>`: true when it pulled.
  - `checkAnswerPullBack(db, questionId: string): Promise<boolean>`: runs only at 20 first answers and every 10th after.
  - `resolveGamsatReport(db, reportId: string, questionId: string, deps?: { verify? }): Promise<void>`:
    - The verifier gets `describeStimulus(passage)` and the image (`image_url`).
    - `correct` → dismissed.
    - `wrong_answer` with a correct index → rewrite `answer_index` and the solution, close the report as `fixed_index`, and log `{ kind: "key", questionId, from, to, oldSolution }`.
    - `wrong_question` → if hiding would leave fewer than the format's minimum, or another question's part has `from_position` equal to this one's `set_position`, call `pullBackSet`. Otherwise hide this question (reason `auto_removed`) and log `{ kind: "hidden", questionId }`.
    - Never deletes and never regenerates.

- [ ] **Step 1: Write the failing tests:**
  - **"hidden questions are refused to students":** with q1 hidden as `pulled_back`, a student's `readableIds` lacks q1, and a staff caller's still has it. (Export `readableIds` for the test, or test through the `/answers/present` handler.)
  - **"three reports pull an unreviewed set; reviewed sets stay":**
    - An auto-checked set with 3 reports across its questions → pulled, and every question is hidden.
    - The same with `reviewed_at` set → not pulled.
  - **"a wrong key after 20 answers pulls the set":**
    - 20 first answers on q1 (key 0): 12 chose 2 and 8 chose 0 → pulled.
    - At 19 answers → not checked.
  - **"report fixes rewrite keys and log them":** the verify stub returns `wrong_answer` with index 2 → q1's key becomes 2, the report is `fixed_index`, and `fix_log` has a `key` entry with `from: 0, to: 2`.
  - **"hiding never breaks a set":**
    - In a 4-question `gamsat_text` set, a `wrong_question` on q4 → q4 is hidden `auto_removed` and the set stays live.
    - In a 3-question set → the whole set is pulled.
    - In a set where a part has `from_position: 2`, a `wrong_question` on the question at position 2 → the whole set is pulled.
  - **"feedback leaves hidden answers out":** a hidden question's answer doesn't count toward the practice estimate's `answered`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the new tests, the report and answers tests, and the feedback tests. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Pull-back, server-side hiding and set-safe report fixes for GAMSAT".

### Task 6: Spot-check API

**Files:**
- Modify: `artifacts/api-server/src/lib/gamsat-pullback.ts`. Add:
  - `spotCheckList(db, caller, subject: string)`
  - `spotCheckAction(db, caller, passageId, action: "ok" | "retire")`
  - `fixKey(db, caller, questionId, { answerIndex, solution })`
  - `undoFix(db, caller, passageId, fixIndex: number)`
- Modify: `artifacts/api-server/src/routes/gamsat-bank.ts`: add routes under `/api/admin/gamsat/spot-check`.
- Test: `artifacts/api-server/test/gamsat-spotcheck.test.ts`

**Interfaces:**
- Produces:
  - **The list:** live (or pulled) auto-checked, unreviewed sets in the subject, newest first. Each is `{ passage, questions, gateReport, fixLog, reports, pulled }`, plus `count`.
  - **`ok`:** sets `reviewed_at` and `reviewed_by`, unhides `pulled_back` and `auto_removed` questions in the set, and closes the set's open reports.
  - **`retire`:** hides every question with `retired_spot_check` and closes the reports.
  - **`fixKey`:** updates the key and solution, marks the set reviewed, unhides it if it was pulled, and logs the fix.
  - **`undoFix`:**
    - for a `key` entry, restores `from` and the old solution;
    - for a `hidden` entry, unhides;
    - for a `pulled` entry, unhides the set.

    The log entry gets `undone: true`.
  - Access: admins, or GAMSAT reviewers whose subjects include the set's (piece 3 scoping). Otherwise 403.

- [ ] **Step 1: Write the failing tests:**
  - **"the list shows unreviewed auto-checked sets in the reviewer's subjects":** reviewed sets and other subjects are left out, and a Section 3 reviewer gets 403 for Section 1.
  - **"ok restores a pulled set and closes its reports"**
  - **"retire hides the whole set"**
  - **"fix key repairs and reviews a pulled set"**
  - **"undo restores an automatic key fix"**
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the typecheck. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Spot-check API for auto-checked GAMSAT sets".

### Task 7: GAMSAT comeback API

**Files:**
- Modify: `artifacts/api-server/src/lib/gamsat-feedback.ts`. Add `comebackSet(db, userId, missedQuestionIds: string[], now)`, reusing `practiceSet`'s ranking.
- Modify: `artifacts/api-server/src/routes/gamsat-feedback.ts`: add `POST /api/gamsat/comeback { missed: string[] }`.
- Test: `artifacts/api-server/test/gamsat-comeback.test.ts`

**Interfaces:**
- Produces: `comebackSet(...) → { ids: string[]; subject?: string; skill?: string }`. It:
  - takes the skills of the missed questions, most frequent first;
  - picks for the first skill with a candidate *exactly one* unit (its whole question list, in order), using the `practiceSet` rules and leaving out the unit the missed questions belong to;
  - returns `{ ids: [] }` when nothing fits.

  Refactor `practiceSet` into a shared `rankUnitsForSkill(db, userId, skill, now, excludeKeys)` used by both.

- [ ] **Step 1: Write the failing tests:**
  - **"one whole unit on the most-missed skill, never the missed unit":** misses on `inference` ×2 and `tone_attitude` ×1. Candidate units: the missed unit P0, an unseen P1 (inference), and an unseen P2 (tone). Expected: P1's ids only, with `skill: "inference"`.
  - **"falls back to the next skill":** with no inference unit left, the tone unit is chosen.
  - **"nothing fits gives no ids"**
  - **"Practise this skill still behaves the same":** the existing practice-set tests pass unchanged.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** these tests and the feedback practice tests. Expected: PASS.
- [ ] **Step 5: Commit** with the message "GAMSAT comeback: one whole set on the most-missed skill".

### Task 8: Quiz: GAMSAT top-up, comeback and play-while-you-wait

**Files:**
- Create: `artifacts/gradefarm/src/lib/autogen.js` and `artifacts/gradefarm/src/lib/autogen.test.js`
- Create: `artifacts/gradefarm/src/components/WaitWithGame.jsx`. It reuses the games `BreakTime` picks from (`./minigames`), with no XP.
- Modify: `artifacts/gradefarm/src/components/QuizScreen.jsx`:
  - **GAMSAT background prefetch:** when the subject is GAMSAT (`isGamsatSubject`), the background prefetch calls `POST /api/gamsat/topup { topicCode, reason: "low" }` without waiting, instead of `fetchAndPersistMoreQuestions`. On `done` it calls `onBankQuestionsAdded(questions)`.
  - **Running out:** for GAMSAT, the exhaustion handler calls top-up with `reason: "exhausted"`.
    - On `busy`, show `WaitWithGame` and poll status every 10 s.
    - On `capped` or `failed`, show the out-today message.
  - **Comeback:** for a question with a passage, track the misses in the current unit. When the next question would come from another unit (or the session ends) and there were misses:
    - call `POST /api/gamsat/comeback`;
    - put the returned ids at the front of the queue, as a "Comeback" set, using the existing comeback banner styling;
    - with none, start a `reason: "comeback"` top-up and show `WaitWithGame` only if nothing else is left to answer.
  - **Comeback reward:** the completion bonus is earned when at least half the comeback set is right.
  - **VCE/SACE:** their exhaustion spinner becomes `WaitWithGame`, ending when generation resolves.

**Interfaces:**
- Produces (pure, in `lib/autogen.js`):
  - `waitMessage(status)`: `"busy"` and `"running"` give the waiting copy, `"capped"` and `"failed"` give the out-today copy, `"ready"` gives "Your questions are ready" (exact copy from Global Constraints).
  - `unitEnded(prevQ, nextQ)`: true when `prevQ.passage_id` differs from `nextQ?.passage_id`, or `nextQ` is null.
  - `comebackEarned(results)`: true when the number right × 2 ≥ the number answered.
  - `nextPoll(startedAt, now)`: 10 000 ms, or null after 5 minutes (give up and show the out-today copy).

- [ ] **Step 1: Write the failing tests:**
  - **"the wait screen tells the truth":**
    - `waitMessage("capped")` → "No new questions on this topic today. Try another topic or a mixed session."
    - `waitMessage("busy")` → "Your next set is being written, about 1–2 minutes."
    - `waitMessage("ready")` → "Your questions are ready".
  - **"polling gives up after 5 minutes":**
    - `nextPoll(0, 60_000)` → 10000;
    - `nextPoll(0, 300_001)` → null.
  - **"a unit ends when the passage changes":**
    - `unitEnded({passage_id:'a'}, {passage_id:'b'})` → true;
    - with the same passage → false;
    - with `nextQ` null → true.
  - **"comeback bonus needs half right":**
    - `comebackEarned([true,false])` → true;
    - `comebackEarned([true,false,false])` → false.
- [ ] **Step 2: Run** `cd artifacts/gradefarm && node --test src/lib/autogen.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** the helpers, `WaitWithGame` and the QuizScreen changes.
- [ ] **Step 4: Run** `npm test` and `npm run build`. Expected: all pass, and the build succeeds.
- [ ] **Step 5: Browser check** with a temporary harness and a stubbed API (delete it afterwards):
  - `WaitWithGame` shows a game, and switches to "Your questions are ready" when a stubbed status poll returns questions;
  - with `capped`, it shows the out-today copy at once;
  - no page errors.
- [ ] **Step 6: Commit** with the message "Quiz: GAMSAT top-ups, set comebacks and play while you wait".

### Task 9: Bank board: Spot-check tab and Seed control

**Files:**
- Create: `artifacts/gradefarm/src/components/SpotCheck.jsx`, reusing the review queue's unit view from `GamsatUnitReview.jsx`.
- Create: `artifacts/gradefarm/src/lib/spotCheck.js` and `artifacts/gradefarm/src/lib/spotCheck.test.js`
- Modify: the bank board tabs (`extraTabs(profile)` in `AdminQuestionsScreen.jsx` and `ReviewScreen.jsx`).
  - Add "Spot-check (n)" for admins and GAMSAT reviewers.
  - Add a "Seed GAMSAT practice" control (admins only). It calls `/api/admin/gamsat/seed` repeatedly, shows `topic liveSets/30`, and stops on `done` or an error.

**Interfaces:**
- Produces:
  - `gateSummary(gateReport)`: plain words for each gate reason, for example `"flag:below_reference_level"` → "Easier than the ACER practice papers", reusing `FLAG_LABEL`.
  - `fixSummary(entry)`:
    - `key` → "Answer changed from B to C";
    - `hidden` → "Question 4 hidden";
    - `pulled` → "Set pulled: 3 reports".

- [ ] **Step 1: Write the failing tests:**
  - **"gate reasons read in plain words":** `gateSummary({ reasons: ["exam_check_failed"], questions: [{ reasons: ["flag:below_reference_level"] }] })` includes "The exam check didn't run" and "Easier than the ACER practice papers".
  - **"fix log lines":** `fixSummary({ kind: "key", from: 1, to: 2 })` → "Answer changed from B to C".
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Each set card offers **Looks good**, **Fix answer key** (pick the option, edit the solution), **Retire**, and an **Undo** on each auto-fix line, every one behind `confirmDialog`.
- [ ] **Step 4: Run** `npm test` and `npm run build`. Then browser check with a stub: a pulled set shows its reports and fix log, and each action posts the right request.
- [ ] **Step 5: Commit** with the message "Spot-check tab and GAMSAT seeding control".

## Self-review notes

**Spec coverage:**

| Spec goal | Task |
|---|---|
| 1 | 3, 4, 8 |
| 2 | 1, 3 |
| 3 | 2 |
| 4 | 3 |
| 5 | 6, 9 |
| 6 | 5 |
| 7 | no code: copies come only from drafts (piece 4) |
| 8 | 7, 8 |
| 9 | 8 |
| 10 | 4, 9 |
| 11 | 5 |

The report-fix goals (the owner's request) are in Task 5, and their undo in Task 6.
