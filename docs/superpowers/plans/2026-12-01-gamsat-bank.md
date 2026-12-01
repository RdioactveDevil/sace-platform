# GAMSAT Bank Filling Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make human review of a target-shaped GAMSAT bank fast and well-informed. That means a bank board with targets, Fill to target, stored answer and exam-likeness checks, unit-at-once review and publishing, a GAMSAT reviewer role, and a reviewed Section 2 theme bank.

**Architecture:**
- **Server (`artifacts/api-server`):**
  - Pure helpers in new `lib/gamsat-bank.ts`, `lib/exam-likeness.ts`, `lib/unit-publish.ts` and `lib/writing-themes.ts`, unit-tested with injected AI and fetch.
  - Routes in new `routes/gamsat-bank.ts` and `routes/writing-themes.ts`, tested through the fake Supabase client.
- **App (`artifacts/gradefarm`):**
  - Pure logic in `lib/gamsatBank.js` and `lib/unitReview.js`, tested with `node --test`.
  - Screens `GamsatBankBoard.jsx`, `GamsatUnitReview.jsx` and `ThemeReview.jsx`, shown under `/admin` (admins) and `/review` (reviewers).
- **Migration:** one migration adds the columns, the reviewer function, the scoped RLS and `writing_themes`.

**Tech Stack:** React + Vite, Express + TypeScript, Supabase Postgres (RLS), Anthropic API via the existing `callClaude` / `verifyQuestionPayload` helpers, the Wikiquote public API.

**Spec:** `docs/superpowers/specs/2026-12-01-gamsat-bank-design.md`

## Global Constraints

- **Review:**
  - Every GAMSAT question and theme is approved by a person. Nothing auto-publishes.
  - The exam-likeness check only flags. It never drops a question.
- **Units:**
  - A unit goes live all at once, only when every question in it has a decision.
  - Publishing is refused if fewer than the style's `minQ` survive, or if a part's `from_position` points at a rejected question.
- **Approve unit:**
  - It approves only questions whose `checks.answer.verdict` is `"correct"`.
  - Others need individual approval with a second confirmation.
- **Reviewer access:**
  - A reviewer (`profiles.is_gamsat_reviewer`) can reach GAMSAT subjects only. Every API route that acts on a draft or passage checks its subject is GAMSAT (`curricula.level_label = 'GAMSAT'`) and otherwise returns 403.
  - Reviewers keep their normal student account and navigation, plus a "Review" item.
  - Only admins edit topic targets.
- **Targets:**
  - Section 1: Prose 90, Poetry 35, Drama & lyrics 20, Comparing texts 25, Arguments 25, Visual 45, Diagrams 15, Short stimuli 20, Social science data 25.
  - Section 3: Biology 120, General Chemistry 70, Organic Chemistry 50, Physics 45, Quantitative reasoning 15.
  - Difficulty bands: easy (1–2) 25%, medium (3) 45%, hard (4–5) 30%.
- **Exam flags (fixed list):** `recall_not_reasoning`, `giveaway_distractor`, `answer_in_question`, `too_easy_for_level`, `too_wordy`, `off_format`, `stimulus_not_needed`, `ambiguous_best_answer`.
- **Section 2 themes:**
  - The target is 20 approved per task (A, B).
  - A quote is `verified: true` only when Wikiquote has the text under that person.
  - Essay Marker falls back to generation only when no approved theme exists, labelled "practice theme, not reviewed".
- **Drive materials** (ACER, AceGAMSAT, Des O'Neill) are reference only. No text is copied into prompts or the repo.
- **Deploy order:** the app must work before the migration is applied (select `*`, optional columns).
- **Production:** the migration is applied only with the owner's go-ahead.
- **Tests:**
  - app: `cd artifacts/gradefarm && npm test`
  - API: `cd artifacts/api-server && npm test && npm run typecheck`
- **Commits:** every commit ends with the session's attribution lines.

## Review Focus

1. **A reviewer calling a route on a non-GAMSAT draft or passage** (an id guessed or copied from elsewhere). Expected: 403, and nothing read or changed. Test: Task 3, "reviewers are refused outside GAMSAT".
2. **Fill on a topic already at or over its target, or with every subtopic failing.** Expected: no generation when the deficit is 0, and the loop stops after 3 zero-insert steps with a reason. Tests: Task 5, "a full topic generates nothing", and Task 7, "the fill loop stops after three empty steps".
3. **Publishing a unit where a question before a `from_position` part was rejected.** Expected: positions renumber 1..n and the part's `from_position` moves with its question. Test: Task 6, "renumbering carries part positions".
4. **Wikiquote down, rate-limited, or returning a different person's page.** Expected: the quote is stored unverified, with no error and no false `verified`. Test: Task 10, "Wikiquote failures leave quotes unverified".
5. **The exam-likeness AI returning malformed JSON, unknown flags or out-of-range scores.** Expected: unknown flags dropped, score clamped to 1–5, and `null` on failure with the unit still saved. Test: Task 4, "bad exam-check output is cleaned or null".

---

### Task 1: Migration

**Files:**
- Create: `supabase/migrations/20261201000003_gamsat_bank.sql`
- Test: `artifacts/api-server/test/gamsat-bank-migration.test.ts`

**Interfaces:**
- **Produces (columns):**
  - `curriculum_topics.target_questions int null`
  - `draft_questions.checks jsonb null`
  - `draft_questions.decision text null check (decision in ('approve','reject'))`
  - `profiles.is_gamsat_reviewer boolean not null default false`
- **Produces (functions):**
  - `public.is_gamsat_reviewer()` returns boolean (security definer, stable, `search_path public`).
  - `public.gamsat_subject_names()` returns setof text: the names of curricula with `level_label = 'GAMSAT'` (security definer, stable).
- **Produces (policies):**
  - `draft_questions_gamsat_reviewer_select` and `draft_questions_gamsat_reviewer_update`: `is_gamsat_reviewer() and subject in (select gamsat_subject_names())`.
  - `questions_gamsat_reviewer_select`: same condition.
  - `passages_gamsat_reviewer_select`: `is_gamsat_reviewer() and curriculum_id in (select id from curricula where level_label = 'GAMSAT')`.
  - There is no reviewer INSERT on `questions`, because publishing is server-side (Task 6).
- **Produces (table `writing_themes`):**
  - Columns: `id uuid pk default gen_random_uuid()`, `task text check in ('A','B')`, `theme text not null`, `quotes jsonb not null default '[]'`, `status text check in ('draft','approved','rejected') default 'draft'`, `created_at timestamptz default now()`, `reviewed_at timestamptz`, `reviewed_by uuid`.
  - RLS: `writing_themes_read_approved` lets any authenticated user SELECT where `status = 'approved'`. `writing_themes_staff` gives ALL to `is_admin` or `is_gamsat_reviewer()`.
- **Produces (seed):** `update curriculum_topics set target_questions = … from curricula` for each GAMSAT topic, by curriculum name and topic name, using the Global Constraints targets.

- [ ] **Step 1: Write the failing test.** `gamsat-bank-migration.test.ts` reads the SQL file and asserts:
  - each column, function, policy and table name above appears;
  - every `create policy … gamsat_reviewer …` text contains `gamsat_subject_names()` or `level_label = 'GAMSAT'`;
  - there is no `create policy` on `questions` `for insert`;
  - the seed contains `'Prose'` with `90`, and `'Biology'` with `120`.
- [ ] **Step 2:** Run `cd artifacts/api-server && npx tsx --test test/gamsat-bank-migration.test.ts`. Expected: FAIL (file missing).
- [ ] **Step 3:** Write the migration. Use idempotent forms: `add column if not exists`, `create or replace function`, and `drop policy if exists` before `create policy`.
- [ ] **Step 4:** Run it again. Expected: PASS.
- [ ] **Step 5:** Commit with the message "Migration for the GAMSAT bank: targets, checks, decisions, reviewers and themes".

### Task 2: Bank status and targets (server)

**Files:**
- Create: `artifacts/api-server/src/lib/gamsat-bank.ts`, `artifacts/api-server/src/routes/gamsat-bank.ts` (register it in `routes/index.ts`)
- Test: `artifacts/api-server/test/gamsat-bank.test.ts`

**Interfaces:**
- **Consumes:** the Task 1 columns.
- **Produces:**
  - `DIFFICULTY_TARGET = { easy: 0.25, medium: 0.45, hard: 0.30 }`.
  - `bandOf(difficulty: number): "easy" | "medium" | "hard"`: 1–2 is easy, 3 is medium, 4–5 is hard. A missing value counts as medium.
  - `pickSubtopic(subs: { id: string; count: number }[]): string | null`: the lowest count, with ties going to list order.
  - `pickBand(counts: Record<Band, number>): Band`: the band whose actual share is furthest below its target. All zero gives `"medium"`.
  - `bankStatus(db, curriculumId): Promise<BankStatus>`, where:
    - `BankStatus = { curriculumId, name, topics: TopicStatus[], difficulty: Record<Band, number> }`
    - `TopicStatus = { id, name, style, target: number | null, live: number, waiting: number, deficit: number, subtopics: { id, name, live, waiting }[] }`
    - `deficit = max(0, target − live − waiting)`, or 0 when there is no target.
    - "live" counts `questions` rows for the subject by `subtopic_id`. "waiting" counts `draft_questions` with `status = 'pending'`.
  - **Routes:**
    - `GET /api/admin/gamsat/bank/:curriculumId`: `requireGamsatReviewer` (Task 3), and the curriculum must be GAMSAT.
    - `PATCH /api/admin/gamsat/topics/:topicId/target`: `requireAdmin`, body `{ target: number | null }`, an integer from 0 to 2000, or null.

- [ ] **Step 1: Write the failing tests:**
  - `bandOf maps 1–5 to easy, medium and hard`
  - `pickSubtopic fills the emptiest subtopic first`
  - `pickBand chases the band furthest below target`: `{easy:10, medium:10, hard:10}` gives `"medium"`, and `{easy:0, medium:45, hard:30}` gives `"easy"`.
  - `bank status counts live and waiting per topic and subtopic`: in a fake DB, a topic with target 10, 3 live and 2 pending gives `deficit 5`.
  - `only admins change targets`: a reviewer gets 403, an admin gets 200, and `target: -1` gives 400.
- [ ] **Step 2:** Run `npx tsx --test test/gamsat-bank.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. Tasks 2 and 3 land in one commit if `requireGamsatReviewer` is needed first; build Task 3's auth helper before the routes.
- [ ] **Step 4:** Run it again. Expected: PASS.
- [ ] **Step 5:** Commit with the message "Bank status and topic targets for GAMSAT".

### Task 3: Reviewer access (server)

**Files:**
- Modify: `artifacts/api-server/src/lib/auth.ts`, `artifacts/api-server/src/routes/science-figures.ts`, the visual finder routes (`routes/visual-stimuli.ts`), and `routes/admin-people.ts`.
- Test: `artifacts/api-server/test/gamsat-reviewer.test.ts`

**Interfaces:**
- **Produces:**
  - `Caller.isGamsatReviewer: boolean`, read from `profiles.is_gamsat_reviewer`. If the column is missing it is false; select `*` or catch the error.
  - `requireGamsatReviewer(req, res): Promise<Caller | null>`: passes admins or reviewers. Otherwise it sends 403 `"Forbidden: GAMSAT reviewers only"`.
  - `isGamsatSubject(db, subject: string): Promise<boolean>`.
  - `assertGamsatDraft(db, draftId)` and `assertGamsatPassage(db, passageId)`, each `Promise<boolean>`. For a passage, match `curriculum_id` to a GAMSAT curriculum.
  - `PATCH /api/admin/people/:id/gamsat-reviewer`, body `{ on: boolean }`, `requireAdmin`.
- **Changes:**
  - The figure preview, the stimulus graph save and both re-check routes switch to `requireGamsatReviewer`.
  - For a reviewer who isn't an admin, they also call the matching `assertGamsat*`, returning 403 on false.
  - The visual finder routes do the same, by curriculum.

- [ ] **Step 1: Write the failing tests:**
  - `reviewers are refused outside GAMSAT`: a reviewer re-checking a draft whose subject is "Chemistry" gets 403, and the verify function is never called.
  - `reviewers are allowed on GAMSAT drafts and passages`.
  - `students are refused`: 403.
  - `admins toggle the reviewer flag`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement. Route handlers take an injected `db` where the existing pattern does (see `recheckDraft`). Test the guard functions directly with the fake DB.
- [ ] **Step 4:** Run `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit with the message "GAMSAT reviewer role on the server".

### Task 4: Stored answer checks and the exam-likeness check

**Files:**
- Create: `artifacts/api-server/src/lib/exam-likeness.ts`
- Modify: `lib/verify-question.ts` (`filterVerifiedQuestions`), `lib/gamsat-units.ts`, `lib/passages.ts` (`insertPassageSets`), and `routes/science-figures.ts` (re-check writes `checks.answer`).
- Test: `artifacts/api-server/test/exam-likeness.test.ts`

**Interfaces:**
- **Produces:**
  - `filterVerifiedQuestions` also returns `verdicts: Array<{ verdict: string; explanation: string } | null>`, aligned with `kept`.
  - `EXAM_FLAGS`: the fixed list from Global Constraints.
  - `ExamCheck = { score: number; flags: string[]; note: string }`.
  - `checkExamLikeness(unit: GamsatUnit, style: GamsatStyle, deps?: { ask?: (system: string, user: string) => Promise<string> }): Promise<(ExamCheck | null)[]>`: one per question, in order, from one AI call. Unknown flags are removed, the score is clamped and rounded to 1–5, and the note is at most 200 characters. If the call or the parse fails, every entry is `null`.
  - The rubric prompt states the GAMSAT format in the author's own words and lists each flag's meaning (as in the spec).
  - Each `GamsatUnit` question gains an optional `checks: { answer, exam }`.
  - `insertPassageSets` writes `checks` only when `table === "draft_questions"`.
  - `generateGamsatUnits` runs `checkExamLikeness` after the answer check, before `onUnit`. Its failure never blocks the unit.
  - `recheckStimulus` and `recheckDraft` update `draft_questions.checks.answer` for each result, keeping `checks.exam`.

- [ ] **Step 1: Write the failing tests:**
  - `kept questions carry their answer verdict`.
  - `exam check maps one result per question`.
  - `bad exam-check output is cleaned or null`: unknown flag dropped, score 9 becomes 5, invalid JSON gives all null.
  - `a failed exam check still saves the unit with exam null`.
  - `re-check refreshes the stored answer check`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the full API suite and the typecheck. Expected: PASS.
- [ ] **Step 5:** Commit with the message "Store answer checks and add the exam-likeness check".

### Task 5: Fill to target (server)

**Files:**
- Modify: `artifacts/api-server/src/routes/gamsat-bank.ts`
- Test: add to `artifacts/api-server/test/gamsat-bank.test.ts`

**Interfaces:**
- **Consumes:** `bankStatus`, `pickSubtopic`, `pickBand` (Task 2), `generateGamsatToDrafts`, `skipOnGamsatSubject`, and `requireGamsatReviewer`.
- **Produces:**
  - `fillStep(db, topicId, deps?: { generate?: typeof generateGamsatToDrafts }): Promise<{ status: number; body: { inserted: number; deficit: number; subtopic?: string; band?: Band; error?: string } }>`.
  - `POST /api/admin/gamsat/fill`, body `{ topicId }`, `requireGamsatReviewer`.
  - Band instructions:

    | Band | Instruction |
    | --- | --- |
    | easy | `"All questions easy: difficulty 1–2."` |
    | medium | `"All questions medium: difficulty 3."` |
    | hard | `"All questions hard: difficulty 4–5."` |

- **Rules:**
  - A deficit of 0 returns `{inserted:0, deficit:0}` without generating.
  - A topic whose style isn't a GAMSAT style (Visual) returns 400 `"Use the visual finder for this topic"`.
  - Count asked = `min(deficit, styleSpec(style).maxQ * MAX_UNITS_PER_REQUEST)`.
  - The step's `subtopic` and `band` are returned.

- [ ] **Step 1: Write the failing tests:**
  - `a full topic generates nothing`.
  - `fill targets the emptiest subtopic and the band furthest below target`: the generate stub receives the expected `subtopicName` and `difficultyInstruction`.
  - `the Visual topic is refused`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit with the message "Fill a GAMSAT topic toward its target".

### Task 6: Unit decisions and publishing (server)

**Files:**
- Create: `artifacts/api-server/src/lib/unit-publish.ts`
- Modify: `artifacts/api-server/src/routes/gamsat-bank.ts`
- Test: `artifacts/api-server/test/unit-publish.test.ts`, and `artifacts/api-server/test/draft-row-parity.test.ts`

**Interfaces:**
- **Produces:**
  - `planUnitPublish(drafts: Draft[], parts: StimulusPart[], minQ: number)`, which returns either:
    - `{ ok: true, approve: { id: string; position: number }[], reject: string[], parts: StimulusPart[] }`, or
    - `{ ok: false, reason: string }`.

    It only plans when every draft has `decision` set. Approved questions keep their `set_position` order, renumbered 1..n. Each part's `from_position` maps to its question's new position.
    - Reasons (exact copy):
      - `"Still waiting on N question(s)"`
      - `"Only N question(s) approved; this kind of unit needs at least M"`
      - `"Part X is introduced by question N, which was rejected"`
  - `draftRowToQuestion(draft, id)`: a TypeScript port of the app's `draftToQuestionRow`, with the same `CARRIED` list.
  - `POST /api/admin/gamsat/units/:passageId/publish`, `requireGamsatReviewer` plus `assertGamsatPassage`. When the plan is ok, it:
    1. inserts the approved questions (id `gamsat_${Date.now()}_${random}`), skipping any that `repeatsLiveQuestion`-style match a live question with the same text and passage;
    2. updates their drafts to `status 'approved'`, `set_position`, `reviewed_at` and `reviewed_by`;
    3. sets rejected drafts to `status 'rejected'`;
    4. writes the renumbered parts to `passages.parts`.

    The response is 200 `{ published: n }`, or 409 `{ error: reason }`.
  - `POST /api/admin/gamsat/drafts/:id/decision`, body `{ decision: 'approve' | 'reject' | null }`, `requireGamsatReviewer` plus `assertGamsatDraft`. For a draft with no `passage_id` and decision `approve`, it publishes that one question immediately, using the same approval rules as `approveDraftQuestion`: topic set, 1–3 skills, duplicate check.
  - `minQ` comes from `styleSpec(style).minQ`, where `style` is the `question_style` of the draft's subtopic's topic.

- [ ] **Step 1: Write the failing tests:**
  - `a unit waits until every question is decided`.
  - `too few approved refuses with the minimum`.
  - `a part introduced by a rejected question refuses`.
  - `renumbering carries part positions`: positions [1,2,3,4] with 2 rejected and a part `from_position 3` give approved positions 1,2,3 and the part `from_position 2`.
  - `publish inserts approved questions and closes every draft`.
  - `the server's draft-to-question row matches the app's`: import `../../gradefarm/src/lib/draftApproval.js` in the test and compare on a full fixture, as the existing skills parity test does.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the full suite and the typecheck. Expected: PASS.
- [ ] **Step 5:** Commit with the message "Publish a GAMSAT unit all at once once every question is decided".

### Task 7: Bank board (app)

**Files:**
- Create: `artifacts/gradefarm/src/lib/gamsatBank.js` (+ test), `artifacts/gradefarm/src/components/GamsatBankBoard.jsx`
- Modify: `AdminScreen` (or the admin tab list, wherever subject tabs live) to add a "GAMSAT bank" tab.

**Interfaces:**
- **Consumes:** the Task 2 and Task 5 endpoints.
- **Produces:**
  - `progressLabel(t) → "62 live + 18 waiting / 90"`, or `"62 live + 18 waiting"` with no target.
  - `bandShares(difficulty) → { easy, medium, hard }` as fractions that sum to 1, or all 0 when empty.
  - `runFill(topicId, { post, onStep, shouldStop }) → Promise<{ reason: 'done' | 'stopped' | 'stalled' | 'error', inserted: number, error?: string }>`. It loops `post('/api/admin/gamsat/fill', {topicId})` until the deficit is 0, it is stopped, there are 3 zero-insert steps in a row (`stalled`), or a request throws twice in a row (`error`).
  - `GamsatBankBoard({ profile, theme, onReviewUnits })`:
    - a tab per GAMSAT subject (and Section 2 for themes, Task 10);
    - topic rows showing the progress bar, the deficit, and "Fill to target" (or "Find visuals", which links to the visual finder);
    - a target editor shown only when `profile.is_admin`;
    - a difficulty strip (actual vs 25/45/30);
    - "Review N waiting", which calls `onReviewUnits(subject)`.

- [ ] **Step 1: Write the failing tests:**
  - `progress label counts live and waiting`.
  - `band shares are fractions`.
  - `the fill loop stops at target, on stop, and after three empty steps`.
  - `two errors in a row end the fill with the message`.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement the lib and the component, in the `adminUi` style.
- [ ] **Step 4:** Run `npm test && npx vite build`, then SSR-render the board with a fixture status. Expected: PASS, with "Fill to target" and "Find visuals" present.
- [ ] **Step 5:** Commit with the message "GAMSAT bank board with fill to target".

### Task 8: Unit review (app)

**Files:**
- Create: `artifacts/gradefarm/src/lib/unitReview.js` (+ test), `artifacts/gradefarm/src/components/GamsatUnitReview.jsx`
- Modify: `artifacts/gradefarm/src/lib/adminDb.js`. `upsertDraftQuestion` becomes `.update(...).eq('id', id)` when the draft has an id, so reviewers can save under the UPDATE policy; inserts are kept for new drafts.

**Interfaces:**
- **Consumes:** `/api/admin/gamsat/drafts/:id/decision`, `/api/admin/gamsat/units/:passageId/publish`, the existing editor pieces (`GraphEditor`, the skill chips, `PassageView`), and the re-check routes.
- **Produces:**
  - `groupUnits(drafts) → Unit[]`, where `Unit = { key, passageId | null, passage, questions }`. Questions are sorted by `set_position`. A draft with no passage is its own unit.
  - `questionFlags(q) → string[]`: the answer verdict if not `correct`, plus `checks.exam.flags`, plus `'low_exam_score'` when the exam score is 2 or less.
  - `sortUnits(units)`: flagged first, then oldest `created_at`.
  - `bulkApprovable(unit) → { approve: id[], held: id[] }`: approve holds the questions whose `checks.answer.verdict === 'correct'` and that have no decision yet.
  - `GamsatUnitReview({ profile, theme, subject })`:
    - one card per unit;
    - "Approve unit" records decisions for the `approve` list and then calls publish;
    - single approve and reject buttons. Approving a held question uses `confirmDialog("The answer checker disputes this answer. Approve it anyway?")`.
    - publish refusals (409) show the reason on the card;
    - keys: `a` approves the unit, `r` rejects the focused question, `j`/`k` move between units. Keys are ignored while typing in an input or textarea.

- [ ] **Step 1: Write the failing tests:**
  - `units group by passage in position order`.
  - `flags come from both checks`.
  - `flagged units sort first`.
  - `approve unit never includes a disputed answer`.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test && npx vite build`, then SSR-render a two-unit fixture. Expected: PASS, with the flagged unit first.
- [ ] **Step 5:** Commit with the message "Review GAMSAT units on one screen".

### Task 9: Reviewer access (app) and GAMSAT approvals in the old queue

**Files:**
- Create: `artifacts/gradefarm/src/components/ReviewerRoute.jsx`, `artifacts/gradefarm/src/components/ReviewScreen.jsx` (a board plus unit review for reviewers)
- Modify: `App.jsx` (the `/review` route; a nav item `{ id: 'review', label: 'Review', sub: 'GAMSAT questions', path: '/review' }` when `profile.is_gamsat_reviewer && !profile.is_admin`), `AdminPersonControls.jsx` (the "GAMSAT reviewer" toggle that calls the Task 3 endpoint), `AdminReviewScreen.jsx` / `adminDb.js`.

**Interfaces:**
- **Produces:**
  - `canReview(profile) → boolean`: admin or reviewer.
  - `isUnitDraftOnGamsat(draft, levelLabel) → boolean`.
  - In the existing per-question queue, approving or rejecting any GAMSAT draft goes through the decision endpoint, instead of inserting into `questions` from the browser. Reviewers have no INSERT on `questions`.
    - A unit draft then calls publish.
    - A single question publishes inside the decision endpoint.

    The publish result or refusal is shown in the existing action message.

- [ ] **Step 1: Write the failing tests:**
  - `canReview lets admins and reviewers in`.
  - `GAMSAT drafts approve through the server and unit drafts don't publish one at a time`.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement. `ReviewScreen` lists GAMSAT subjects only, and the reviewer's normal student navigation is unchanged.
- [ ] **Step 4:** Run `npm test && npx vite build`. Expected: PASS.
- [ ] **Step 5:** Commit with the message "Reviewer login and unit-safe approvals in the review queue".

### Task 10: Section 2 theme bank

**Files:**
- Create: `artifacts/api-server/src/lib/writing-themes.ts`, `artifacts/api-server/src/routes/writing-themes.ts`, `artifacts/gradefarm/src/components/ThemeReview.jsx`
- Modify: `artifacts/api-server/src/routes/writing.ts` (GAMSAT branch of `/writing/prompt`), `GamsatBankBoard.jsx` (Section 2 tab)
- Test: `artifacts/api-server/test/writing-themes.test.ts`

**Interfaces:**
- **Produces:**
  - `Quote = { text: string; attribution: string; source_url?: string; verified: boolean }`.
  - `verifyQuote(q, deps: { fetch }): Promise<Quote>`:
    - It looks up the attribution's page through `https://en.wikiquote.org/w/api.php?action=parse&page=<attribution>&prop=wikitext&format=json&redirects=1`.
    - The quote is `verified` when the normalised quote text (lower case, punctuation and whitespace collapsed) is a substring of the normalised page wikitext.
    - `source_url` is `https://en.wikiquote.org/wiki/<Page_Title>`.
    - Any error, non-200 or missing page gives `verified: false` and no `source_url`.
  - `generateTheme(task: 'A' | 'B', deps: { ask, fetch }): Promise<{ theme: string; quotes: Quote[] } | null>`. It asks for four quotations from real named people on one theme, then verifies each.
  - `formatThemePrompt(theme, quotes, task) → string`, in the existing Essay Marker prompt text layout:
    1. the theme line;
    2. four lines of `- "text" — attribution`;
    3. the closing instruction.
  - **Routes:**
    - `POST /api/admin/writing-themes/generate`, body `{ task }`, `requireGamsatReviewer`. It inserts a draft theme.
    - `GET /api/admin/writing-themes?status=`.
    - `PATCH /api/admin/writing-themes/:id`, body `{ quotes?, status? }`. Approving is refused (400) unless every quote is verified or has a `source_url` the reviewer entered.
  - `/writing/prompt` for `gamsat_argument` and `gamsat_reflective`:
    - It picks a random approved theme for the task, preferring one not in this student's `writing_attempts` prompts.
    - With no approved theme, it generates as today and returns `{ prompt, reviewed: false }`. Essay Marker shows "Practice theme, not reviewed" when `reviewed === false`.
- **`ThemeReview.jsx`:**
  - "Generate theme (Task A/B)";
  - one card per theme, with each quote shown as verified (a link) or unverified;
  - replace a quote's text, attribution or source URL;
  - approve and reject;
  - the count against the target of 20 per task.

- [ ] **Step 1: Write the failing tests:**
  - `a quote found on the person's Wikiquote page is verified`.
  - `Wikiquote failures leave quotes unverified`: a throw, a 429, a missing page, and the text not on the page.
  - `approval needs every quote verified or sourced`.
  - `Essay Marker serves an approved theme, preferring unseen ones`.
  - `with no approved themes the prompt is generated and marked unreviewed`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run both suites, the typecheck and the build. Expected: PASS.
- [ ] **Step 5:** Commit with the message "Reviewed Section 2 theme bank with Wikiquote checks".

### Task 11: Ship

- [ ] **Step 1:** Run both suites, the typecheck and the build.
- [ ] **Step 2:** Push the branch and open the PR. Its description says the migration `20261201000003_gamsat_bank` must be applied before the reviewer role, targets, checks and themes work. Until then, the app behaves as before.
- [ ] **Step 3:** Ask the owner for the go-ahead before applying the migration to production.
