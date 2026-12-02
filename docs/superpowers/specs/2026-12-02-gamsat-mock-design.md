# GAMSAT full mock: design

This is piece 4 of the GAMSAT plan. Earlier pieces: skill tags (#315), the graph builder (#316) and the reviewed bank (#317). The feedback dashboard (5) comes next.

## Intent

GradeFarm should be where a GAMSAT candidate does all their practice, mocks and feedback. A mock is only worth sitting if it feels like test day and its score means something.

The owner chose accuracy throughout, which means:

- **Fixed mock papers.** "Mock A" and "Mock B" are the same for everyone. They are built from reviewed questions that are held back from practice, so scores are comparable and percentiles are honest.
- **Two mocks at launch.** The bank targets rise so that practice keeps its 300 questions per section (see Targets).
- **Mock questions live in their own tables.** Practice reads questions in about 30 places, and none of them can see a mock question by construction.

## Test-day format (from current public guides, confirmed by the introduction to ACER's Practice Test A)

Timings and counts are settings (constants in one place), so a format change is a one-line edit. Check them against ACER's current information booklet before launch.

**Sitting 1: Section 2, Written Communication.** Two writing tasks, Task A and Task B, in 65 minutes in total. On test day this is a separate day, about three weeks before Sitting 2.

**Sitting 2: Sections 1 and 3 on one day, with a break between them:**
- Section 1 (Humanities and Social Sciences): 62 questions, 100 minutes.
- Break: up to 30 minutes, which the candidate can end early (ACER's practice tests advise a 30-minute break).
- Section 3 (Biological and Physical Sciences): 75 questions, 150 minutes.

**Overall score:** (Section 1 + Section 2 + 2 × Section 3) ÷ 4. It is worked out from the unrounded section scores, then rounded, as ACER does.

## Goals

1. **Mock papers stored apart from the bank.** A reviewed unit is published either to the live bank or into a mock paper. The mock gets a copy of the passage and questions in mock tables, and nothing in practice reads those tables.
2. **Building a paper.** Each mock has a blueprint: questions per topic and a difficulty spread. The bank board shows each mock's fill against its blueprint. When a unit is published in unit review, the reviewer chooses its destination ("Live bank" or a mock that still has room in that topic). The app suggests the mock furthest below blueprint.
3. **Publishing a paper.** An admin publishes a mock once:
   - Section 1 has exactly 62 questions;
   - Section 3 has exactly 75;
   - each topic is within ±2 of its blueprint;
   - one approved Task A theme and one approved Task B theme are attached.

   The question order is fixed at publish: units are interleaved across topics, and units stay whole. After that the paper is locked.
4. **Sitting a mock.**
   - **Timing is enforced by the server.** It records the start and the deadline for each section and the break.
   - **Answers save as the candidate goes.** A refresh or dropped connection resumes with the clock still running. When time runs out, the section is submitted automatically.
   - **Within a section** the candidate can move freely, flag questions and use a review screen, as in the computer-based test. Once a section is submitted, it can't be reopened.
   - **No pausing.**
5. **Answers stay secret until submission.** Students get mock content only from the API, with answers and solutions removed. Those come back only after the section is submitted. Students can't read the mock tables directly.
6. **Scoring:**
   - **Sections 1 and 3:** raw correct, with voided questions excluded, turned into an estimated scaled score (see Scoring).
   - **Section 2:** each essay is marked by Essay Marker with its GAMSAT criteria and a numeric band out of 100. The section score is the mean of the two bands, labelled "AI-marked estimate".
   - **When scores appear:** the overall score appears once both sittings are done, and each sitting's own results appear when it ends.
   - **Labelling:** everything is labelled estimated or indicative, never official.
7. **Results page.** It shows:
   - the section scores and the overall score;
   - a percentile among first attempts on the same paper, once at least 50 people have sat it;
   - results per skill (the skill tags from #315);
   - the time used per section;
   - a full review of every question with the right answer and the worked solution;
   - each essay's feedback by criterion.

   The scores and per-skill results are stored so the feedback dashboard (piece 5) can use them.
8. **Attempts (my calls, from the builder check).**
   - A candidate's first attempt at each sitting is their scored attempt. It is never reset by the candidate; an admin can reset one.
   - Retakes are allowed but labelled "Retake: you've seen these questions". They show their own sitting scores, have no overall score, and never count towards the cohort.
   - **Abandoned sections.** A section past its deadline counts as submitted with whatever was saved, and blanks are wrong. The server applies this on any request, including when cohort statistics are worked out, since there is no background job.
   - **Who counts towards the cohort.** A first attempt counts towards the 50-attempt threshold, percentiles and scaling only when it is finished: both reasoning sections submitted, or the writing sitting submitted. Staff never count: admins, tutors and GAMSAT reviewers, because reviewers have seen the items.
   - **The mock result.** It combines the candidate's first Writing attempt and first Reasoning attempt. Its overall score appears once both are finished. The sittings can be done in either order; the screen recommends Writing first, as on test day.
   - **Percentiles.** Shown for Section 1, Section 2, Section 3 and overall. The overall percentile is among candidates who have finished both first attempts.
9. **Voiding a question.** If a published mock question turns out to be wrong, an admin can void it. It then counts for nobody, and every attempt is re-scored.

## Non-goals

- Adaptive or computer-adaptive testing. The format is fixed.
- Proctoring, webcam checks or lockdown.
- More than two mocks at launch. The design supports any number, but more need more reviewed questions.
- Editing a paper after publishing, other than voiding a question.
- Untimed or "practice mode" mocks. The per-subject practice exam already exists for that.
- Official or guaranteed scores.

## Anti-goals (failure even if it "works")

- A mock question reaching practice, or a practice question appearing in a mock.
- Answers reachable before the section is submitted, whether through the API, the database or the page.
- A timer that can be stretched by refreshing, closing the tab or editing the clock.
- Scores presented as official ACER results.
- Half a unit in a paper: units stay whole.

## Approaches considered

1. **Separate mock tables (chosen by the owner).** Mock content is copied out of review into its own tables. Practice can't see it by construction. The existing multi-section exam simulator is the base for the sitting screen.
2. **A "reserved" flag on live questions.** Less new structure, but each of the ~30 read paths has to filter the flag, now and forever. One miss leaks the mock. Dropped.
3. **Reuse the tutors' exam builder** (`built_exams` / `built_exam_attempts`). It is built for hand-marked tutor papers, keeps answers with the paper, uses tutor-oriented access rules, and still reads from the live bank. Dropped.

## Design

### Targets (my calls; the owner agreed to raise them for two mocks)

**Mock blueprint.** One mock's share of each topic, in proportion to the practice targets and rounded so the sections total exactly 62 and 75:

| Section 1 topic | Mock blueprint | | Section 3 topic | Mock blueprint |
| --- | --- | --- | --- | --- |
| Prose | 19 | | Biology | 30 |
| Poetry | 7 | | General Chemistry | 18 |
| Drama & lyrics | 4 | | Organic Chemistry | 12 |
| Comparing texts | 5 | | Physics | 11 |
| Arguments | 5 | | Quantitative reasoning | 4 |
| Visual | 9 | | | |
| Diagrams | 3 | | | |
| Short stimuli | 4 | | | |
| Social science data | 6 | | | |
| **Total** | **62** | | **Total** | **75** |

**Bank targets.** Each new topic target is the practice target plus two mocks' worth. For example, Prose becomes 90 + 2 × 19 = 128. This gives Section 1 424 and Section 3 450. A migration updates `curriculum_topics.target_questions` for topics still on the old defaults.

**Difficulty per mock:** 25% easy, 45% medium, 30% hard, the same as the bank.

**Section 2 themes.** The target becomes 22 approved themes per task: 20 for practice and one per mock. A theme attached to a mock is held back from Essay Marker.

### Data (new migration)

- **`mock_papers`:**
  - `id`, `name` (e.g. "Mock A");
  - `status` (`draft` | `live` | `retired`);
  - `s1_curriculum_id`, `s3_curriculum_id`;
  - `theme_a_id`, `theme_b_id` → `writing_themes`;
  - `blueprint` jsonb (per-section topic counts);
  - `item_order` jsonb (the fixed order, set at publish);
  - `published_at`, `created_at`.
- **`mock_passages`:** a copy of a unit's stimulus, with the same columns as `passages` that the student view needs, plus `paper_id`.
- **`mock_questions`:**
  - `id`, `paper_id`, `section` (`s1` | `s3`), `topic`, `subtopic`, `mock_passage_id`, `set_position`;
  - the question fields copied from the draft (stem, options, `answer_index`, solution, difficulty, skills, diagram, `table_data`, graph, …);
  - `source_draft_id`;
  - `voided_at`.
- **`mock_attempts`:**
  - `id`, `user_id`, `paper_id`, `sitting` (`writing` | `reasoning`), `first_attempt` boolean;
  - `state` jsonb: the current section; per-section `started_at`, `deadline`, `submitted_at`; break start and end;
  - `answers` jsonb (question id → chosen index, plus flags);
  - `essays` jsonb (task A and B: text, feedback, band);
  - `scores` jsonb (raw and estimated scores per section, per-skill tallies);
  - `created_at`, `finished_at`.
  - Unique on (`user_id`, `paper_id`, `sitting`) where `first_attempt`.
- **Draft link:** `draft_questions.published_to` (text, null) records where a unit went (`bank` or a mock paper id).
- **`writing_themes.mock_paper_id`** (null): a theme attached to a mock is excluded from `pickTheme`.
- **RLS:**
  - Mock tables are readable and writable only by the service role (the API).
  - Admins and GAMSAT reviewers read paper status and fill through the API.
  - Students read their own `mock_attempts` rows (SELECT only), and every write goes through the API.

### Building and publishing (admin and reviewer, API)

- **Bank board, "Mocks" tab.** Each mock shows its blueprint against its fill per topic, its difficulty spread, its two themes and a "Publish mock" button for admins. The button is enabled only when the publish rules in Goal 3 hold.
- **Unit review.**
  - When every question in a unit is decided, the publish step asks "Live bank" or "Mock A / Mock B", with the suggestion pre-selected.
  - Publishing to a mock copies the passage and the approved questions into the mock tables, under the same unit rules as #317: renumbering, part positions, and the claim step against double publishing.
  - **The original stimulus row (my call).** It is then deleted from `passages`, so the stimulus isn't readable there once it belongs to a mock. The visual finder's "image already used" check also looks at `mock_passages.source_url`.
  - **Known gap.** While a unit is waiting in review, its stimulus (without questions or answers) can still be read directly by entitled students, as for all units today. That is accepted, because nothing links it to a mock until it is published.
  - It refuses if the topic is already full for that mock.
  - Single questions without a stimulus can go to a mock too.
- **Section 2 themes (my call: a mock theme must be one no student has seen).**
  - Theme review gets "Approve for Mock A / Mock B" beside "Approve". It approves and attaches the theme in one step, so it never reaches Essay Marker.
  - An already-approved practice theme can't be attached to a mock.
  - Attached themes are excluded from `pickTheme` and from the student read rule (`writing_themes_read_approved` gains `mock_paper_id is null`).
- **Publishing a paper.** An admin action checks the rules and fixes `item_order` by interleaving units across topics in a stable order (seeded by the paper id). It sets `live`, after which no more content goes in.
- **Voiding.** An admin action sets `voided_at` on a mock question and re-scores every attempt.

### Sitting (student, API)

- **Where mocks appear.** A "Mocks" entry appears for students who can read both GAMSAT Section 1 and Section 3 (`readable_curriculum_ids`). It lists live papers with each sitting's status.
- **`POST /api/mocks/:paperId/sittings/:sitting/start`:**
  - creates or resumes the attempt;
  - on a first start, sets the first section's deadline from the server clock;
  - returns the current section's content without answers.

  For the reasoning sitting, Section 3 opens only after Section 1 is submitted and the break is over (or ended early).
- **`PUT /api/mocks/attempts/:id/answers`** saves answers and flags for the current section. It is refused after that section's deadline plus a short grace period (my call: 10 s for network lag).
- **`POST /api/mocks/attempts/:id/submit-section`** submits a section. A section whose deadline has passed is treated as submitted on the next request: the server checks deadlines on every call, so the client clock is never trusted.
- **Writing sitting:**
  - The candidate gets the two themes and one shared 65-minute clock, with a composer per task and a word count.
  - On submit (or at time-out), each essay is marked through the Essay Marker path. That path is extended so a GAMSAT mock essay returns a numeric `band` (0–100) as well as the feedback.
  - If marking fails, the essay is kept and marked again later.
- **Results:** `GET /api/mocks/attempts/:id/result` returns the scores and, for submitted sections only, the review with answers and solutions.

### Scoring (my calls, all labelled estimates)

- **Fixed curve.** Until a paper has 50 first attempts, Sections 1 and 3 convert the fraction correct `p` to an estimated score with this piecewise-linear curve, clamped to 0–100:

  | Fraction correct `p` | Estimated score |
  | --- | --- |
  | 0 | 20 |
  | 0.3 | 40 |
  | 0.5 | 55 |
  | 0.65 | 62 |
  | 0.75 | 68 |
  | 0.9 | 78 |
  | 1 | 85 |

  This roughly matches typical GAMSAT score ranges.
- **Cohort scaling.**
  - From 50 first attempts on that paper, a section score is the candidate's percentile among those first attempts, mapped onto a normal distribution with mean 58 and SD 10, clamped to 0–100.
  - Attempts are re-scored when they are viewed, so early sitters' scores firm up as the cohort grows.
  - The screen shows which method was used.
- **Section 2** is the mean of the two essay bands. It doesn't depend on the cohort.
- **Overall** = (S1 + S2 + 2 × S3) ÷ 4, from unrounded section scores.

### Screens (app)

- **Mocks list:** the papers, each sitting's status (not started, in progress with time left, done) and the scores so far.
- **Sitting screen:**
  - based on the existing multi-section `ExamSimulator` (timer, flagging, review screen, section summary);
  - driven by the server's deadlines and autosave;
  - adds the break screen and the writing sitting.
- **Results screen:** as in Goal 7.
- **Admin:** the bank board's Mocks tab, the destination choice in unit review, and theme attach.

### Difficulty calibration (owner's request: "similar difficulty to these")

**Source.** The owner supplied two ACER practice papers: Practice Test A (Sections 1 and 3) and a Section 3 Practice Test B captured from the computer-based test. They are reference only:
- no wording, passages, figures or items from them go into prompts, the repo or the bank;
- they are licensed personal copies, watermarked with the purchaser's details, and are not stored in the project.

What GradeFarm uses is the description below, written from reading them.

**Section 1 at that level:**
- **Texts.** Dense, often period or literary prose (19th to early 20th century essays, autobiography, social commentary) of about 250–400 words, with line numbers and glosses for archaic words.
- **Multi-text sets.** Four to six short excerpts labelled I–VI, with questions such as "which passage is most …" or "least concerned with …" where the options are the passage numerals.
- **What the questions test.** Implication, tone, attitude and the writer's assumptions, often tied to a line reference ("lines 4–6 suggest …"), with single-word or short-phrase options that differ subtly. For example, four near-synonyms for an emotional state where only one fits the context.
- **Non-prose units.** Concept quadrants and classification diagrams, where a position is placed by applying a stated viewpoint. Debate items classify a statement as for, against, either, or not relevant.
- **Unit size.** One to six questions per unit.

**Section 3 at that level:**
- **Stimuli.** Every stimulus introduces an unfamiliar context and supplies what is needed (a figure, table, equation or a rule defined in the stimulus), on top of first-year university biology and chemistry and school physics. Questions reward reasoning from the stimulus, not recall.
- **Data.** Heavy data reading:
  - multi-curve and contour plots;
  - log-scale titres;
  - nomogram-like charts read across several scales;
  - ternary phase diagrams;
  - tables whose trend must be extrapolated (for example, a property changing with substituent position).
- **Invented notation.** A notation or model is defined in the stimulus (a cipher for structures, a simplified circulation model with flows and saturations) and then applied.
- **Mental arithmetic.** Estimation without a calculator: orders of magnitude, ratios, half-life counting, "best estimate", given trigonometric values.
- **Logic formats.** Rival hypotheses ("which result rules out hypothesis II"); "I only / II only / both / neither"; "cannot be determined from the information provided".
- **Organic chemistry.** Mapping atoms across an analogous reaction scheme, and structure–property reasoning.
- **Unit size.** Two to four questions per unit, most needing two or three reasoning steps.
- **Distractors.** These match real slips: reversed direction, misread axis, a dropped factor, confusing related quantities.

**How the build uses it:**
- **Generation.** The calibration description (in the builder's own words, as above) goes into the generation prompts for the GAMSAT styles, as a "target level" alongside each style's format rules.
- **Exam-likeness check.** It is judged against this description. A new flag, `below_reference_level`, marks items clearly easier or shallower than it: single-step recall, a stimulus that isn't needed, no data reading in a Section 3 unit, or distractors no careful candidate would pick.
- **Mock blueprint difficulty.** Mocks should mostly hold items the check scores 4–5. An item with `below_reference_level` can't go into a mock, but can still be published to practice.
- **After launch.** Each mock item's real p-value (the share of first attempts that got it right) is shown on the Mocks tab. Items that more than 90% get right are flagged for replacement in the next mock version.

**On-screen layout to match the computer-based test (seen in Test B):**
- the stimulus on the left and the question on the right;
- "There are N questions in this unit" above the stimulus;
- a countdown timer in the top-right corner;
- a flag button on each question;
- a question navigator drop-down;
- longer stimuli split into "Page 1 / Additional information" tabs.

The sitting screen follows this layout.

## Constraints

- **Stack:** React + Vite app (`artifacts/gradefarm`), Express + TypeScript API (`artifacts/api-server`), Supabase, and Vercel with a 300 s function limit. Essay marking for two essays must fit, so mark each in its own request if needed.
- **Tests:** `node --test` for app libs, `tsx --test` for the API, a fake Supabase client for routes, and a throwaway Postgres for RLS checks (as in #317).
- **Owner sign-off:** the owner reviews PRs and merges or authorises merging. Migrations go to production only with the owner's go-ahead.
- **Drive materials** are reference only. Nothing is copied from them.
- **Deploy order:** the app must keep working before the migration is applied (mock screens hidden or empty).

## Left to the builder

- Exact screen layouts, matching the existing exam simulator and admin look.
- The interleaving algorithm for `item_order`, within the stated rules (stable, units whole, topics spread).
- How the writing sitting's composer looks (reuse Essay Marker's composer where possible).
- Exact error copy.
