# GAMSAT bank filling: design

Piece 3 of the GAMSAT plan. The earlier pieces are skill tags (merged in #315) and the graph builder (merged in #316). The later pieces are the full mock (4) and the feedback dashboard (5).

## Intent

GradeFarm should be where a GAMSAT candidate does all their practice, mocks and feedback, even if they learn the content elsewhere. That only works if the question banks are:

1. **Correct.** Every answer is right.
2. **Faithful.** It feels like the real exam: the same mix of question types, the same kind of reasoning, and a realistic difficulty spread.

The owner chose accuracy over speed: **a person reviews every GAMSAT question before students see it**. The owner may bring in a helper to review.

So this piece is about making that human review fast, giving the reviewer better information, and steering generation toward a target bank that mirrors the exam. It is not about generating faster.

## Current state (1 Dec 2026)

- **Three draft subjects exist, all with zero questions generated or live.**
  - **GAMSAT Section 1** has 9 topics and 18 subtopics. Prose, Poetry, and Drama & lyrics use `gamsat_text`. Comparing texts uses `gamsat_compare`, Arguments `gamsat_debate`, Diagrams `gamsat_diagram`, Short stimuli `gamsat_short`, and Social science data `gamsat_data`. Visual (cartoons, art, photos) uses `standard` and is filled through the visual finder.
  - **GAMSAT Section 3** has 5 topics and 26 subtopics, all `gamsat_science`: Biology, General Chemistry, Organic Chemistry, Physics, and Quantitative reasoning.
  - **GAMSAT Section 2** has no topics. It is a writing tool (Essay Marker, Task A and Task B).
- **Generation.** `generateGamsatToDrafts` writes whole units (a stimulus plus its questions) into `draft_questions`, always for review. Each question already passes the answer checker (`filterVerifiedQuestions`, strict) before it is saved. Questions that fail are dropped, and the verdict is not stored. Difficulty is an integer from 1 to 5.
- **Review.** `AdminReviewScreen` reviews one question at a time. It shows the stimulus, skill chips and the graph editor, and has a re-check button. Approving inserts into `questions` straight from the browser.
- **Access.**
  - `draft_questions` has one RLS policy, `draft_questions_admin` (ALL, admins only).
  - `questions` inserts are admin-only (`questions_insert_admin`).
  - API routes use `requireAdmin`.
  - The admin UI sits behind `AdminRoute`, which checks `profile.is_admin`.
- **Section 2 themes.** These are generated on the fly by `/api/writing/prompt` and never reviewed. They contain four "quotations" with attributions, so the AI can invent quotes and attribute them to real people. That is an accuracy problem.

## Goals

1. **Bank board.** For each GAMSAT section, show progress against a target per topic (live + waiting in review). Show the overall proportion against the exam's weighting, and the difficulty spread against its target.
2. **Fill to target.** One button per topic generates what that topic is short of, spread across its subtopics with the right difficulty mix. Every new unit runs the answer check and the new exam-likeness check, and both results are stored.
3. **Unit review.** Review a whole unit on one screen: its stimulus, all its questions, both check results and the difficulty tags. Flagged units come first. Approve or reject the unit or any single question, and keep the existing edit tools (text, options, skills, graph editor, re-check).
4. **Reviewer login.** An admin can mark a person as a GAMSAT reviewer. A reviewer can do three things and nothing else:
   - use the bank board, Fill to target and unit review for GAMSAT subjects;
   - edit and approve GAMSAT drafts;
   - use the graph and visual-finder tools those screens need.

   They have no access to student data, people, billing, settings or non-GAMSAT subjects.
5. **Section 2 theme bank.** Store reviewed Task A and Task B themes, each with four quotations whose sources the reviewer has confirmed. Essay Marker's GAMSAT tasks draw from approved themes. The target is about 40 themes, 20 per task.

## Non-goals

- Auto-publishing anything. Every GAMSAT question and theme is approved by a person.
- The full mock exam (piece 4) and the student feedback dashboard (piece 5).
- New question formats. The seven GAMSAT styles, the figure types and the visual finder already exist.
- Reviewer accounts for other subjects (SACE etc.).
- Running bulk generation automatically. A person presses Fill to target, because it spends AI credits.

## Anti-goals (failure even if it "works")

- **Fabricated quotations or attributions reaching students** in Section 2 themes.
- **A reviewer who can reach anything outside GAMSAT review**, especially student data. This includes access through RLS that is broader than the UI.
- **A bank that drifts from the exam's shape**, for example 80% biology because biology generates easily.
- **Review that is still one question at a time for a 4–8 question unit.**
- **An exam-likeness check that silently drops questions.** It flags them for the reviewer and decides nothing itself.

## Approaches considered

1. **Extend the existing admin review queue (chosen by the owner).** Add a bank board, Fill to target, a unit review screen and a reviewer role inside the current admin. This reuses the review screen, graph editor, re-check and visual finder.
2. **A separate reviewer page outside admin.** Better isolation, but it duplicates the review screen and graph editor. Dropped, because a scoped role plus scoped RLS gives the same protection.
3. **Review in shared Google Docs.** The helper needs no login. Dropped because the reviewer can't see graphs or cartoons as students see them, and each round trip is slow, which works against accuracy.

## Design

### Targets (my call: defaults, editable on the board by admins only, because targets drive AI spend)

- **New column `curriculum_topics.target_questions int null`.** Null means no target, and the topic is shown without a bar. Existing GAMSAT topics are seeded in the migration.
- **Section 1: 300 questions in total.**

  | Topic | Target |
  | --- | --- |
  | Prose | 90 |
  | Poetry | 35 |
  | Drama & lyrics | 20 |
  | Comparing texts | 25 |
  | Arguments | 25 |
  | Visual | 45 |
  | Diagrams | 15 |
  | Short stimuli | 20 |
  | Social science data | 25 |

- **Section 3: 300 questions in total.** ACER weights Section 3 at about 40% biology, 40% chemistry and 20% physics, so the targets are 40/40/20 with quantitative reasoning counted inside the physics share. (Real quantitative items cut across subjects. Keeping it as its own topic is fine.)

  | Topic | Target |
  | --- | --- |
  | Biology | 120 |
  | General Chemistry | 70 |
  | Organic Chemistry | 50 |
  | Physics | 45 |
  | Quantitative reasoning | 15 |

- **Difficulty target for every GAMSAT subject:**
  - easy (1–2): 25%
  - medium (3): 45%
  - hard (4–5): 30%

  This is a code constant shown on the board as a target and actual.
- **Counting.** Progress counts live questions plus questions waiting in review, shown separately (for example "62 live + 18 waiting / 90").

### Stored checks

- **New column `draft_questions.checks jsonb null`.** It is copied into nothing else: `questions` doesn't need it. Shape:

  ```
  { answer: { verdict: "correct", explanation },
    exam:   { score: 1-5, flags: string[], note } | null }
  ```

- **Answer check.** `filterVerifiedQuestions` already runs at generation time. Keep its kept-question verdict and explanation, and write them into `checks.answer` when inserting.
- **Exam-likeness check.** This is new: `checkExamLikeness(unit, style)` in the API, one AI call per unit, covering all of its questions. The rubric lives in code and is written from general knowledge of the GAMSAT format. The ACER and prep materials in the owner's Drive are a reference for the author only. **Their text is never copied into prompts or the repo.**
  - **Flags are drawn from a fixed list:**
    - `recall_not_reasoning`: answerable from memorised facts without the stimulus.
    - `giveaway_distractor`: an option is obviously wrong or the odd one out.
    - `answer_in_question`: the stem gives the answer away.
    - `too_easy_for_level`.
    - `too_wordy`: the stem or options are longer than the exam's style.
    - `off_format`: it doesn't look like this GAMSAT question type.
    - `stimulus_not_needed`.
    - `ambiguous_best_answer`: two options are defensible. This matters most in Section 1.
  - **Each question also gets** a score from 1 to 5 ("how much this looks like a real GAMSAT item") and a one-sentence note.
- **The exam-likeness check never drops a question.** It only stores flags. If the call fails, `checks.exam` is null and the review screen shows "Not checked".
- **Re-check also refreshes `checks.answer`.** The existing `recheckStimulus` / `recheckDraft` routes write their verdicts back into `checks.answer`, so the review screen shows the latest result.

### Fill to target

- **A button on each topic row of the bank board** (Section 1 and 3 subjects).
- **Deficit** is the topic's target minus (live + waiting).
- **The client loop** calls a new endpoint, `POST /api/admin/gamsat/fill`, with `{ topicId }`. Each call:
  1. picks the subtopic with the fewest live + waiting questions (round-robin, so subtopics fill evenly);
  2. picks the difficulty band furthest below its share across the whole subject (live + waiting);
  3. generates one request's worth of units with that band's `difficultyInstruction`, through the existing `generateGamsatToDrafts`;
  4. runs the exam-likeness check on each unit before saving;
  5. returns `{ inserted, deficit }`.

  The loop repeats until the deficit is 0 or the person presses Stop. Each call stays inside the existing per-request limits (at most 3 units, within Vercel's 300 s).
- **The Visual topic can't be generated** (`standard` style on a GAMSAT subject; `skipOnGamsatSubject`). Its row shows "Find visuals" instead, which links to the existing visual finder.
- **Failures** (AI error or timeout) count as a zero-insert step. After 3 zero-insert steps in a row the loop stops and says why.

### Unit review screen

- **Reached from the bank board** ("Review N waiting"), and also as a "Units" view in the existing review area for GAMSAT subjects.
- **Order.** Drafts are grouped by `passage_id`. A unit with any flag (an answer verdict other than correct, any exam flag, or an exam score of 2 or less) comes first, then the oldest. Questions without a passage form a one-question unit.
- **One card per unit:**
  - the stimulus (via `PassageView`, with Edit graph as today);
  - each question showing its options, the marked answer, the solution, skill chips, difficulty, the answer-check badge, the exam-likeness score, flags and note;
  - Edit on a question opens the existing editor inline;
  - "Approve unit", plus approve and reject on each question.
- **A unit goes live all at once (my call, for accuracy).** Students never see half a unit.
  - Approving or rejecting a question only records a decision on the draft (approved or rejected, still waiting).
  - The unit is published when every question in it has a decision. A server endpoint, `POST /api/admin/gamsat/units/:passageId/publish`, inserts the approved questions in one go and renumbers `set_position` 1..n in order.
  - Publishing is refused if:
    - fewer questions survive than the style's minimum (`SPECS` in `gamsat-units.ts`);
    - a stimulus part's `from_position` points at a rejected question.

    The card then says why, and offers "Reject unit" or editing.
  - Single questions with no passage publish on their own, as today.
  - On the board, "live" counts only published questions.
- **Approve unit approves only the questions whose answer check says correct (my call).**
  - A question with any other verdict is left undecided and highlighted. The reviewer must fix it (edit, then re-check) or approve that question individually, which takes a second confirmation.
  - Bulk approval never publishes a disputed answer key.
  - The existing approval rules still apply (topic set, 1–3 skills, duplicate check), as does the "graph changed, not re-checked" warning.
- **Keyboard shortcuts.** `a` approves the unit, `r` rejects the focused question, and `j`/`k` move between units.

### Reviewer role

- **New column `profiles.is_gamsat_reviewer boolean not null default false`.**
- **In People, admins get a "GAMSAT reviewer" toggle** on a person.
- **RLS:**
  - **New SQL helper** `is_gamsat_reviewer()` (security definer, stable) returns the column for `auth.uid()`.
  - **`draft_questions`:** a new policy for SELECT and UPDATE, for reviewers, where `subject` is the name of a curriculum with `level_label = 'GAMSAT'`.
  - **`questions`:** a new INSERT policy, for reviewers, with the same subject condition.

  Nothing else is widened. Reviewers can't change topic targets: the board shows them read-only to reviewers, and edits go through an admin-only route.
  - **Draft saves** use a plain update for existing drafts, not `upsert` (which also needs INSERT permission), so reviewer saves work under the UPDATE policy.
  - **Passages and live questions.** `is_staff()` covers admins and tutors only (checked), so reviewers can't read passages or live questions today. Two new SELECT policies, both limited to GAMSAT:
    - `passages` where `curriculum_id` is a GAMSAT curriculum;
    - `questions` where `subject` is a GAMSAT curriculum name. The approval duplicate check and the live-question count read these.

    Passage writes stay API-only. `is_staff()` itself is not changed, because tutors' and other code paths rely on it.
- **API.**
  - **New `requireGamsatReviewer(req, res)`** passes for admins or reviewers. Routes that act on one draft or passage also check that it belongs to a GAMSAT subject; otherwise they return 403.
  - **It is used by:**
    - the figure preview;
    - the stimulus graph save;
    - both re-check routes;
    - the new fill and exam-check routes;
    - the visual finder routes for GAMSAT subjects.
- **App.**
  - **New route `/review`** (behind a `ReviewerRoute`: admin or reviewer). It renders the bank board and unit review for GAMSAT subjects only.
  - **Navigation.** Admins also reach these screens from Admin. Reviewers see a "Review" item and no Admin item.
  - **A reviewer keeps their normal student account (owner's decision).** They can still practise GAMSAT on the student side, even though they have seen the bank's questions and answers. The "Review" item is added to their usual navigation; nothing is taken away.

### Section 2 theme bank

- **New table `writing_themes`:**

  ```
  id uuid primary key
  task text check (task in ('A','B'))
  theme text
  quotes jsonb    -- [{ text, attribution, source_url?, verified: boolean }]
  status text check (status in ('draft','approved','rejected')) default 'draft'
  created_at, reviewed_at, reviewed_by
  ```

  RLS: approved themes are readable by authenticated users. Drafts are readable and writable by admins and reviewers only.
- **Generating themes.** A "Generate themes" action asks the AI for a theme with four quotations by real, named people, for a given task. It then looks each quotation up on Wikiquote (public API) and stores `source_url` and `verified: true` only when the text is found under that person. Unverified quotes are marked clearly.
- **Reviewing themes.** The reviewer approves a theme only when all four quotes are verified, or after replacing a quote by hand with one they have checked themselves (pasting a source URL). The review screen is a simple list of cards on the bank board's Section 2 tab.
- **In Essay Marker,** GAMSAT Task A and Task B draw a random approved theme for that task, preferring ones this student hasn't written on. On-the-fly generation is used only when no approved theme exists, and it is marked "practice theme, not reviewed".
- **Target:** 20 approved themes per task.

### Migration

- **One migration:**
  - `curriculum_topics.target_questions` (seeded for GAMSAT topics);
  - `draft_questions.checks`;
  - `profiles.is_gamsat_reviewer`;
  - the `is_gamsat_reviewer()` function;
  - the new RLS policies;
  - the `writing_themes` table with its RLS.
- **Recorded** in `schema_migrations` as usual.
- **Deploy order.** The app must tolerate the columns being missing (select `*`, optional reads), as earlier pieces did.

## Constraints

- **Stack:** React + Vite app (`artifacts/gradefarm`), Express + TypeScript API (`artifacts/api-server`), Supabase, and Vercel with a 300 s function limit.
- **Tests:** `node --test` for the app libs, `tsx --test` for the API, and a fake Supabase client for route logic.
- **The owner reviews and merges every PR.** Migrations are applied to production only with the owner's go-ahead.
- **Drive materials** (ACER, AceGAMSAT, Des O'Neill) are reference only. Nothing is copied from them.

## Left to the builder

- Exact rubric wording for the exam-likeness prompt, within the fixed flag list.
- The layout details of the board and unit cards, matching the existing admin look (`adminUi`).
- How the fill loop shows progress (a counter and the last unit's title are enough).
