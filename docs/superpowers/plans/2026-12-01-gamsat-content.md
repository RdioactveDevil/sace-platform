# GAMSAT Content Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** GAMSAT Sections 1–3 can be set up as subjects and filled with generated, verified, reviewable units in the formats the real test uses, including public-domain visual stimuli found from Admin.

**Architecture:** The `passages` table becomes the stimulus of a unit (new kinds, labelled parts, image with credit, table/graph/diagram), so practice, exams and the review queue keep working through `passage_id`. A new server module writes GAMSAT units per `curriculum_topics.question_style`. A finder pulls public-domain images from four collections, screens them with Claude vision and turns chosen ones into units. Everything generated lands in `draft_questions`.

**Tech Stack:** React + Vite (`artifacts/gradefarm`, tests `node --test`), Express + TypeScript (`artifacts/api-server`, tests `tsx --test test/*.test.ts`), Supabase Postgres (`supabase/migrations`, SQL tests in `supabase/tests` run with `psql` against a scratch cluster), Anthropic SDK.

**Spec:** `docs/superpowers/specs/2026-12-01-gamsat-content-design.md`

## Global Constraints

- Generated GAMSAT units always go to `draft_questions` (status `pending`), never straight to `questions`, whatever the caller's auto-approve setting.
- Migrations are additive and idempotent (`add column if not exists`, `drop constraint if exists`). Existing `prose`/`poem` passages and Year 6 English passage sets keep working unchanged.
- Image licences accepted: `public_domain`, `cc0`, `no_known_restrictions`. Everything else is dropped.
- Images are copied into the `question-images` storage bucket. The stored `image_url` never points at the source site.
- Section 3 units must be solvable without a calculator. Every Section 3 prompt carries that rule.
- Nothing from the owner's Drive materials (ACER, AceGAMSAT, Des O'Neill) is copied into prompts, fixtures or the database.
- Model ids: passages and units use `CLAUDE_PASSAGE_MODEL` (`lib/passages.ts`); verification uses the existing verifier model.
- Cohort label string: exactly `GAMSAT`.

## Review Focus

1. **An image unit whose picture fails to copy into storage** (source host down, 403, non-image content type). Expect the candidate to be skipped with a reason; no passage or draft row is left behind. Test: Task 10, "use skips a candidate whose image download fails".
2. **The same public-domain image picked twice** (Search then Find 10, or two Find 10 runs). Expect the second to be skipped as a duplicate by `source_url`. Test: Task 10, "find ten skips images already used".
3. **Old passages with no new columns** (`parts`, `image_url` null) shown in practice, the exam simulator and review. Expect exactly today's rendering. Test: Task 6, "a plain prose passage shows no parts, image or figure".
4. **A follow-on part (`from_position`) when the unit's questions are served out of order** or one question was rejected in review. Expect the part shown for every question whose `set_position` ≥ `from_position`, and never for earlier ones. Test: Task 6, "a follow-on part shows only from its question onwards".
5. **A generated unit that loses questions in verification.** Expect units below the style's minimum to be dropped, not saved short. A short stimulus is 1 question minimum, others 2. Test: Task 4, "units below the style minimum are dropped".

---

## File map

| File | Responsibility |
|---|---|
| `supabase/migrations/20261201000001_gamsat_stimuli.sql` | passages kinds and columns; `draft_questions.set_position` |
| `supabase/tests/gamsat-stimuli.sql` | SQL test for the migration |
| `artifacts/api-server/src/lib/stimulus.ts` | `Stimulus` type, sanitise, describe-for-verifier |
| `artifacts/api-server/src/lib/verify-question.ts` | verifier accepts an image |
| `artifacts/api-server/src/lib/gamsat-units.ts` | GAMSAT styles: specs, prompts, parsing, generation |
| `artifacts/api-server/src/lib/passages.ts` | insert writes stimulus columns and `set_position`; style lookup knows GAMSAT styles |
| `artifacts/api-server/src/routes/generate-questions.ts` | routes `gamsat_*` topics to the unit generator |
| `artifacts/api-server/src/lib/stimulus-sources.ts` | four collection adapters → `Candidate` |
| `artifacts/api-server/src/lib/visual-stimulus.ts` | screen, use, find-ten |
| `artifacts/api-server/src/routes/visual-stimuli.ts` | admin endpoints for the finder |
| `artifacts/gradefarm/src/lib/stimulusView.js` | pure display helpers |
| `artifacts/gradefarm/src/components/PassageView.jsx` | renders every stimulus kind |
| `artifacts/gradefarm/src/lib/db.js`, `lib/adminDb.js` | fetch new passage columns; drafts carry their passage |
| `artifacts/gradefarm/src/components/AdminReviewScreen.jsx` | shows the stimulus |
| `artifacts/gradefarm/src/lib/subjects.js`, `lib/examEngine.js`, `components/ExamSimulator.jsx` | GAMSAT cohort and score band |
| `artifacts/gradefarm/src/components/AdminVisualFinder.jsx`, `AdminSubjectLayout.jsx` | finder screen and tab |
| `docs/gamsat-setup.md` | owner's setup checklist |

---

### Task 1: Migration — passages become unit stimuli

**Files:**
- Create: `supabase/migrations/20261201000001_gamsat_stimuli.sql`
- Test: `supabase/tests/gamsat-stimuli.sql`

**Interfaces:**
- Produces columns on `public.passages`: `parts jsonb`, `image_url text`, `alt_text text`, `credit text`, `source_url text`, `licence text`, `table_data jsonb`, `graph jsonb`, `diagram jsonb`. `kind` check: `prose, poem, drama, lyrics, quote, debate, image, diagram, science`. `licence` check: null or one of `public_domain, cc0, no_known_restrictions`. Unique partial index `passages_source_url_key` on `source_url` where not null.
- Produces `public.draft_questions.set_position smallint`.

- [ ] **Step 1: Write the SQL test.** It follows the header pattern of `supabase/tests/consultation-booking.sql`: create minimal `curricula`, `curriculum_subtopics`, `passages` (as in `20261015000003_reading_passages.sql`) and `draft_questions (id uuid primary key)`, then `\i :migration`, then assert (raise on failure):
  - inserting kind `image` with `image_url`, `credit`, `licence='public_domain'` succeeds;
  - kind `cartoon` fails with check violation;
  - `licence='cc_by_sa'` fails;
  - two rows with the same `source_url` fail;
  - an old-style `prose` row with only title/kind/body still inserts;
  - `draft_questions.set_position` exists;
  - running the migration a second time succeeds (idempotent).

  Print `PASS` at the end.
- [ ] **Step 2: Run it to see it fail.**

  ```bash
  export PGDATA=$(mktemp -d) && /usr/lib/postgresql/16/bin/initdb -U postgres >/dev/null && /usr/lib/postgresql/16/bin/pg_ctl -o "-k /tmp -p 5499" -l $PGDATA/log start
  psql -h /tmp -p 5499 -U postgres -v ON_ERROR_STOP=1 -v migration=supabase/migrations/20261201000001_gamsat_stimuli.sql -f supabase/tests/gamsat-stimuli.sql
  ```

  Expected: error, because the migration file doesn't exist yet.
- [ ] **Step 3: Write the migration.** Steps: `drop constraint if exists passages_kind_check` then add the new check; the columns with `add column if not exists`; the licence check; the unique index `if not exists`; `draft_questions.set_position`. Add a header comment in the style of the neighbouring migrations.
- [ ] **Step 4: Run the test.** Same command. Expected: `PASS`. Stop the cluster with `pg_ctl stop`.
- [ ] **Step 5: Commit** — `git add supabase/migrations/20261201000001_gamsat_stimuli.sql supabase/tests/gamsat-stimuli.sql && git commit -m "Let passages hold any GAMSAT unit stimulus"`

The owner applies it later with the "Apply database migrations" workflow. Do not apply it to production from this plan.

---

### Task 2: Server stimulus model

**Files:**
- Create: `artifacts/api-server/src/lib/stimulus.ts`
- Modify: `artifacts/api-server/src/lib/advice.ts`: export the existing `tableText`
- Test: `artifacts/api-server/test/stimulus.test.ts`

**Interfaces:**
- Produces:

  ```ts
  export type StimulusKind = "prose"|"poem"|"drama"|"lyrics"|"quote"|"debate"|"image"|"diagram"|"science";
  export type StimulusPart = { label: string; kind: StimulusKind; title?: string; body: string; from_position?: number };
  export type Stimulus = { title: string; kind: StimulusKind; body: string; parts?: StimulusPart[];
    image_url?: string; alt_text?: string; credit?: string; source_url?: string;
    licence?: "public_domain"|"cc0"|"no_known_restrictions";
    table_data?: Record<string, unknown>; graph?: Record<string, unknown>; diagram?: Record<string, unknown> };
  export function sanitizeStimulus(raw: unknown): Stimulus | null;
  export function describeStimulus(s: Stimulus): string;
  ```

- `sanitizeStimulus` rules:
  - Unknown kinds become null.
  - Part kind defaults to the stimulus kind.
  - At most 4 parts; labels default to "I", "II", "III", "IV".
  - `from_position` must be an integer ≥ 2, otherwise it is dropped.
  - `graph` goes through `sanitizeGraph`; `diagram.figure` goes through `sanitizeChemFigure`.
  - The licence must be one of the three.
  - `body` defaults to "".
  - It returns null when there is no body, no parts and no image.
- `describeStimulus` produces, in order: the body; each part as `TEXT <label>: <title>\n<body>`, with `(given before question <n>)` when `from_position` is set; `tableText`; `describeGraph`; `describeChemDiagram`; and `IMAGE: <alt_text>` for images.

- [ ] **Step 1: Write the failing tests** in `test/stimulus.test.ts`:
  - `"a plain prose passage passes through"`: `{title:"T",kind:"prose",body:"x"}` deep-equals itself.
  - `"unknown kinds and licences are dropped"`: kind `cartoon` → null; licence `cc_by_sa` → no `licence` key.
  - `"parts get labels and keep only valid follow-on positions"`: three parts with no labels → labels `["I","II","III"]`; `from_position: 1` removed; `from_position: 3` kept.
  - `"an image with no body is kept"`: `{kind:"image",image_url:"https://x/y.png",alt_text:"A man…",body:""}` is not null.
  - `"describeStimulus lists parts, table and image text"`: the output includes `TEXT II:`, `(given before question 3)`, a cell value from `table_data`, and `IMAGE: A man`.
- [ ] **Step 2: Run** `cd artifacts/api-server && npx tsx --test test/stimulus.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `lib/stimulus.ts` and export `tableText` from `lib/advice.ts`.
- [ ] **Step 4: Run** the same command. Expected: PASS. Then run `npm run typecheck`. Expected: no errors.
- [ ] **Step 5: Commit** — `git commit -m "Add a stimulus model for GAMSAT units"`

---

### Task 3: Verifier sees images

**Files:**
- Modify: `artifacts/api-server/src/lib/verify-question.ts` (`askVerifier` at line 96, `verifyQuestionPayload` at line 148, `filterVerifiedQuestions` at line 188)
- Test: `artifacts/api-server/test/verify-content.test.ts`

**Interfaces:**
- Produces: `export function verifierContent(prompt: string, imageUrl?: string): string | Array<{type:"image";source:{type:"url";url:string}} | {type:"text";text:string}>`. It returns the bare string when there is no image, otherwise `[image block, text block]`.
- `askVerifier(prompt, limits, imageUrl?)` sends `verifierContent(prompt, imageUrl)` as the user content.
- `filterVerifiedQuestions` opts gain `stimulusImageUrl?: string`, passed through.
- Callers that don't pass it behave exactly as today.

- [ ] **Step 1: Write the failing tests.** `"text-only content stays a string"`: `verifierContent("p")` equals `"p"`. `"an image goes first, then the prompt"`: `verifierContent("p","https://a/b.png")` deep-equals `[{type:"image",source:{type:"url",url:"https://a/b.png"}},{type:"text",text:"p"}]`.
- [ ] **Step 2: Run** `npx tsx --test test/verify-content.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** and thread `imageUrl` through the three functions.
- [ ] **Step 4: Run** this test, then the whole suite with `npm test`, plus `npm run typecheck`. Expected: all pass.
- [ ] **Step 5: Commit** — `git commit -m "Let the answer checker look at an image stimulus"`

---

### Task 4: GAMSAT unit generator

**Files:**
- Create: `artifacts/api-server/src/lib/gamsat-units.ts`
- Test: `artifacts/api-server/test/gamsat-units.test.ts`

**Interfaces:**
- Consumes: `Stimulus`, `sanitizeStimulus`, `describeStimulus` (Task 2); `filterVerifiedQuestions(..., { stimulus, stimulusImageUrl, strict: true })` (Task 3); `PassageQuestion`; `CLAUDE_PASSAGE_MODEL` (`lib/passages.ts`); `chemPromptLines`, `attachChemFigures` (`lib/chem-figures.ts`).
- Produces:

  ```ts
  export const GAMSAT_STYLES = ["gamsat_text","gamsat_compare","gamsat_short","gamsat_debate","gamsat_diagram","gamsat_data","gamsat_science"] as const;
  export type GamsatStyle = typeof GAMSAT_STYLES[number];
  export function isGamsatStyle(s: unknown): s is GamsatStyle;
  export function styleSpec(style: GamsatStyle): { minQ: number; maxQ: number; kinds: StimulusKind[]; minParts: number };
  export function unitSystemPrompt(style: GamsatStyle, o: { topicName: string; subtopicName: string; examContext?: string; difficultyInstruction?: string }): string;
  export function parseUnit(style: GamsatStyle, raw: string): { stimulus: Stimulus; questions: PassageQuestion[] } | null;
  export async function generateGamsatUnits(o: { style: GamsatStyle; topicName: string; subtopicName: string; units: number; examContext?: string; difficultyInstruction?: string }): Promise<Array<{ stimulus: Stimulus; questions: PassageQuestion[] }>>;
  ```

- `styleSpec` values:

  | Style | minQ–maxQ | kinds | minParts |
  |---|---|---|---|
  | text | 3–6 | prose / poem / drama / lyrics | 0 |
  | compare | 4–6 | any text kind | 2 |
  | short | 1–2 | quote | 0 |
  | debate | 5–9 | debate | 0 |
  | diagram | 1–3 | diagram | 0 |
  | data | 2–5 | prose | 0 |
  | science | 2–6 | science | 0 |

- The model returns one JSON object: `{ stimulus: {...Stimulus fields...}, questions: [...] }`. `parseUnit` returns null when:
  - the JSON is missing or invalid, or the stimulus fails `sanitizeStimulus`;
  - the kind is outside the style's kinds;
  - there are fewer parts than `minParts`;
  - there are more than `maxQ` questions (it truncates to `maxQ`);
  - for debate, any question's options differ from the first question's.
- `generateGamsatUnits` runs, per unit:
  1. ask (one call, `CLAUDE_PASSAGE_MODEL`);
  2. `parseUnit`, retrying once on null;
  3. science only: `attachChemFigures` on the questions (structures from SMILES), and `diagram` stays SVG via `DiagramView` shape `{ svg, caption }`;
  4. verify with `stimulus: describeStimulus(stimulus)`, `strict: true`;
  5. drop the unit if fewer than `minQ` remain.
- Prompt rules that must appear (tests check these substrings):
  - every style: `"Original writing only"`;
  - text and compare: `"mix of modern, twentieth-century and pre-1900"`;
  - compare: `"at least one question must compare the texts"`;
  - debate: `"For"`, `"Against"`, `"Neither"`;
  - science: `"without a calculator"`, `"at least one question must need the data"`, and one of `"unfamiliar notation, system or equation"` / `"competing models"` / `"additional information"` picked at random, plus `chemPromptLines({ subject: "GAMSAT Section 3" })` when `topicName` matches `/organic|chem/i`;
  - every style: the `examContext` when given.

- [ ] **Step 1: Write the failing tests:**
  - `"every style has a spec"`: exact values from the table above.
  - `"science prompts forbid calculators and demand data use"`: checks the substrings.
  - `"compare units need two texts"`: `parseUnit("gamsat_compare", JSON with 1 part)` → null; with 2 parts → not null.
  - `"debate questions share their options"`: mismatched options → null.
  - `"extra questions are trimmed to the style maximum"`: 4 questions for `gamsat_short` → 2.
  - `"a kind outside the style is refused"`: `gamsat_short` with kind `prose` → null.
  - `"units below the style minimum are dropped"`: export the pure helper `keepUnit(style, questions)`; `keepUnit("gamsat_text", 2 questions)` false, `keepUnit("gamsat_short", 1 question)` true.
- [ ] **Step 2: Run** `npx tsx --test test/gamsat-units.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `lib/gamsat-units.ts`. Add `export function extractJsonObject(text: string): Record<string, unknown> | null` to `lib/json-latex.ts`, alongside `extractJsonArray` (strip code fences, take the outermost `{…}`, `JSON.parse` after `repairLatexJson`), and parse with it. Add one test for it in `test/gamsat-units.test.ts`: `"a fenced JSON object parses"`.
- [ ] **Step 4: Run** the tests, `npm test` and `npm run typecheck`. Expected: all pass.
- [ ] **Step 5: Commit** — `git commit -m "Generate GAMSAT units for every ACER question format"`

---

### Task 5: Save units and route GAMSAT topics

**Files:**
- Modify: `artifacts/api-server/src/lib/passages.ts` (`topicQuestionStyle` at line 27, `insertPassageSets` at line 218)
- Modify: `artifacts/api-server/src/routes/generate-questions.ts` (the passage branch at lines 372–406)
- Test: `artifacts/api-server/test/passage-insert.test.ts` (uses `test/fake-supabase.ts`)

**Interfaces:**
- Consumes: `Stimulus` (Task 2); `isGamsatStyle`, `generateGamsatUnits` (Task 4).
- Produces:
  - `topicQuestionStyle(...)` returns `"standard" | "passage" | GamsatStyle`.
  - `insertPassageSets(admin, sets: Array<{ passage: Stimulus; questions: PassageQuestion[] }>, target)` writes every `Stimulus` column to `passages`, and gives each question `set_position` 1..n in order. Signature is otherwise unchanged; `PassageSet` stays assignable.
- Route behaviour: for a GAMSAT style, `units = max(1, round(count / styleSpec(style).maxQ))`, and the target table is always `"draft_questions"`. The response is `{ inserted }`.

- [ ] **Step 1: Write the failing tests:**
  - `"old passage sets insert as before"`: a prose `PassageSet` inserts one `passages` row with title, kind and body, and questions with `passage_id`.
  - `"unit stimuli keep parts, image and credit"`: an image `Stimulus` with credit, licence and source_url round-trips into the fake `passages` table.
  - `"questions are numbered in unit order"`: three questions get `set_position` 1, 2, 3.
- [ ] **Step 2: Run** `npx tsx --test test/passage-insert.test.ts`. Expected: FAIL on the new fields.
- [ ] **Step 3: Implement** both changes. In the route, branch on `isGamsatStyle(style)` before the `"passage"` branch, reusing its curriculum/subtopic lookups.
- [ ] **Step 4: Run** the tests, `npm test` and `npm run typecheck`. Expected: all pass.
- [ ] **Step 5: Commit** — `git commit -m "Save GAMSAT units to the review queue"`

---

### Task 6: Show every stimulus kind to students

**Files:**
- Create: `artifacts/gradefarm/src/lib/stimulusView.js`, test `artifacts/gradefarm/src/lib/stimulusView.test.js`
- Modify: `artifacts/gradefarm/src/components/PassageView.jsx`
- Modify: `artifacts/gradefarm/src/lib/db.js:448`: select `id, title, kind, body, parts, image_url, alt_text, credit, source_url, licence, table_data, graph, diagram`
- Modify: callers of `PassageView` (`QuizScreen.jsx`, `ExamSimulator.jsx`, `ReadinessCheckScreen.jsx`) to pass `position={q.set_position}`

**Interfaces:**
- Produces:

  ```js
  export function stimulusHeading(kind, partCount) // string
  export function visibleParts(passage, position)  // parts with no from_position, or from_position <= position (position null → no follow-on parts)
  export function hasFigure(passage)               // !!(table_data || graph || diagram)
  ```

- `PassageView({ passage, theme, fill, position })` renders, in order:
  1. the heading;
  2. the title;
  3. the body (prose/poem as today, `drama` and `lyrics` keep line breaks);
  4. visible parts, each with a bold label;
  5. the image (`alt` = `alt_text`) with a credit line under it in `t.textFaint` 12px;
  6. `TableView`, `GraphView`, `DiagramView` / `ChemFigure` for figures.
- Heading copy:

  | Kind | Heading |
  |---|---|
  | prose | "Read the passage" |
  | prose with ≥ 2 parts | "Read the passages" |
  | poem | "Read the poem" |
  | poem with ≥ 2 parts | "Read the poems" |
  | drama | "Read the extract" |
  | lyrics | "Read the lyrics" |
  | quote | "Consider the following" |
  | debate | "Read the comments" |
  | image | "Look at the image" |
  | diagram | "Look at the diagram" |
  | science | "Use the following information" |

- [ ] **Step 1: Write the failing tests:**
  - `"a plain prose passage shows no parts, image or figure"`: `visibleParts({kind:"prose",body:"x"}, 1)` is `[]`, `hasFigure` is false, and the heading is "Read the passage".
  - `"a follow-on part shows only from its question onwards"`: parts `[{label:"I"},{label:"II",from_position:3}]`; at position 2 → only I; at position 3 and 4 → I and II; at null → only I.
  - `"headings follow the kind and number of texts"`: covers poem ×2 parts, image and science.
- [ ] **Step 2: Run** `cd artifacts/gradefarm && node --test src/lib/stimulusView.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `stimulusView.js`, then `PassageView` and the `db.js` select. Pass `position` from the three callers.
- [ ] **Step 4: Run** `node --test src/lib/stimulusView.test.js` and `npm test`. Expected: the new tests pass; the only failures are the three that need `react`/`katex`. Then build with `npx vite build`. Expected: success.
- [ ] **Step 5: Commit** — `git commit -m "Show GAMSAT unit stimuli to students"`

---

### Task 7: Reviewers see the stimulus

**Files:**
- Modify: `artifacts/gradefarm/src/lib/db.js`: export `withPassages`
- Modify: `artifacts/gradefarm/src/lib/adminDb.js`: `getDraftQuestions` returns drafts with `passage` attached via `withPassages`
- Modify: `artifacts/gradefarm/src/components/AdminReviewScreen.jsx`: render `<PassageView passage={draft.passage} position={draft.set_position} theme=… />` above the question when `draft.passage` is set
- Modify: `artifacts/gradefarm/src/lib/draftApproval.js`: add `set_position` to `CARRIED`
- Test: `artifacts/gradefarm/src/lib/draftApproval.test.js`

**Interfaces:**
- Consumes: `PassageView` with `position` (Task 6).
- Produces: approved unit questions keep `set_position`.

- [ ] **Step 1: Add a failing test** `"keeps the question's place in its unit"`: a draft with `set_position: 2` → row `set_position` 2.
- [ ] **Step 2: Run** `node --test src/lib/draftApproval.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** the `CARRIED` change, the passage attach and the review-screen render.
- [ ] **Step 4: Run** the test, `npm test` and `npx vite build`. Expected: pass and build.
- [ ] **Step 5: Commit** — `git commit -m "Show reviewers the stimulus a question belongs to"`

---

### Task 8: GAMSAT cohort, naming and score band

**Files:**
- Modify: `artifacts/gradefarm/src/lib/subjects.js` (`COHORT_LEVEL_OPTIONS` line 92, `buildCanonicalCurriculumName` line 137, `stripLevelFromTitle` line 159)
- Modify: `artifacts/gradefarm/src/lib/examEngine.js:120` (exam object) and `components/ExamSimulator.jsx` (`predictScore` call)
- Test: `src/lib/subjects.test.js`, `src/lib/examEngine.test.js`

**Interfaces:**
- Produces:
  - `COHORT_LEVEL_OPTIONS` includes `'GAMSAT'`.
  - `buildCanonicalCurriculumName('GAMSAT Section 1', 'GAMSAT')` returns `'GAMSAT Section 1'`.
  - `buildCanonicalCurriculumName('Section 1', 'GAMSAT')` returns `'GAMSAT Section 1'`.
  - The exam from `buildSubjectExam` has `scoreTrack: 'gamsat'` when `subject.stage === 'GAMSAT'`, otherwise no `scoreTrack`.
  - `ExamSimulator` calls `predictScore(paper.scoreTrack || trackId, …)`. `trackId` (and the percentile grouping) stays the per-subject id.

- [ ] **Step 1: Write the failing tests:**
  - `"GAMSAT is a cohort level"`.
  - `"GAMSAT names lead with GAMSAT"`: the two cases above.
  - `"a GAMSAT subject's exam uses the GAMSAT score band"`: the `scoreTrack` cases.
- [ ] **Step 2: Run** `node --test src/lib/subjects.test.js src/lib/examEngine.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.** In `buildCanonicalCurriculumName`, a `GAMSAT` level returns `GAMSAT ${title without a leading "GAMSAT "}`.
- [ ] **Step 4: Run** those tests, then `npm test` and `npx vite build`. Then start the app (`npm run dev`) and check that a curricula row with `level_label 'GAMSAT'` and only `features.essay_marker` (Section 2) shows a tile and opens to Essay Marker. If it doesn't, fix the picker or the subject screen to route an essay-only subject to Essay Marker, and add that case to the tests.
- [ ] **Step 5: Commit** — `git commit -m "Add GAMSAT as a cohort with its own score band"`

---

### Task 9: Public-domain collection adapters

**Files:**
- Create: `artifacts/api-server/src/lib/stimulus-sources.ts`
- Test: `artifacts/api-server/test/stimulus-sources.test.ts` with fixtures in `artifacts/api-server/test/fixtures/stimulus-sources/{loc,commons,met,aic}.json` (small hand-written samples shaped like each API's response, with no real copyrighted content needed)

**Interfaces:**
- Produces:

  ```ts
  export type VisualKind = "cartoon"|"poster"|"artwork"|"photo";
  export type Licence = "public_domain"|"cc0"|"no_known_restrictions";
  export type Candidate = { source: "loc"|"commons"|"met"|"aic"; sourceId: string; title: string; creator?: string; date?: string;
    imageUrl: string; thumbUrl: string; sourceUrl: string; licence: Licence };
  export function licenceFrom(source: Candidate["source"], raw: Record<string, unknown>): Licence | null;
  export function parseLoc(json: unknown): Candidate[];      // loc.gov ?fo=json results
  export function parseCommons(json: unknown): Candidate[];  // MediaWiki generator=search + prop=imageinfo&iiprop=url|extmetadata
  export function parseMet(objects: unknown[]): Candidate[]; // collectionapi object records
  export function parseAic(json: unknown): Candidate[];      // api.artic.edu/api/v1/artworks/search with fields incl. is_public_domain, image_id
  export async function searchCandidates(kind: VisualKind, theme: string, limit: number): Promise<Candidate[]>;
  ```

- Licence rules:
  - LOC: `rights_advisory` matches `/no known restrictions/i`, giving `no_known_restrictions`.
  - Commons: `extmetadata.LicenseShortName` matches `/^public domain|^pd/i` (giving `public_domain`) or `/^cc0/i` (giving `cc0`).
  - Met: `isPublicDomain === true`, giving `public_domain`.
  - AIC: `is_public_domain === true`, giving `public_domain`.
  - Anything else returns null and the item is dropped.
- Kind → source mix:

  | Kind | Sources |
  |---|---|
  | cartoon | LOC + Commons |
  | poster | LOC + Commons |
  | artwork | Met + AIC |
  | photo | LOC + Commons |

  `searchCandidates` queries its sources in parallel with a 10 s timeout each, drops failures, interleaves results, removes duplicates by `sourceUrl`, and returns up to `limit`. It sends a generic User-Agent, `GradeFarm-StimulusFinder/1.0`, with no personal details.

- [ ] **Step 1: Write the failing tests** (no network):
  - `"each source's records become candidates"`: one test per parser against its fixture, checking `imageUrl`, `sourceUrl` and `licence`.
  - `"restricted items are dropped"`: a Commons record with `CC BY-SA 4.0`, a LOC record with "Rights status not evaluated", a Met record with `isPublicDomain:false` → all excluded.
  - `"searchCandidates survives a source failing"`: stub `fetch` (inject via an optional `fetchImpl` parameter on `searchCandidates`) so one source rejects; results from the others still return.
- [ ] **Step 2: Run** `npx tsx --test test/stimulus-sources.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests, `npm test` and `npm run typecheck`. Expected: pass.
- [ ] **Step 5: Commit** — `git commit -m "Search public-domain collections for visual stimuli"`

---

### Task 10: Screen, use and find ten

**Files:**
- Create: `artifacts/api-server/src/lib/visual-stimulus.ts`
- Create: `artifacts/api-server/src/routes/visual-stimuli.ts`; register in `routes/index.ts` after `generateFromImageRouter`
- Test: `artifacts/api-server/test/visual-stimulus.test.ts`

**Interfaces:**
- Consumes: `Candidate`, `searchCandidates` (Task 9); `Stimulus` (Task 2); `insertPassageSets` (Task 5); `filterVerifiedQuestions` with `stimulusImageUrl` (Task 3); `requireAdmin` (`lib/auth.ts`).
- Produces:

  ```ts
  export type ScreenVerdict = { pass: boolean; reason: string; alt_text: string; credit: string };
  export function parseScreenVerdict(raw: string): ScreenVerdict | null;
  export async function screenCandidate(c: Candidate): Promise<ScreenVerdict>;
  export async function useCandidate(admin: SupabaseClient, c: Candidate, target: UnitTarget, deps?: { fetchImpl?: typeof fetch; writeUnit?: typeof writeImageUnit }): Promise<{ ok: true; questions: number } | { ok: false; reason: string }>;
  export async function writeImageUnit(imageUrl: string, verdict: ScreenVerdict, target: UnitTarget): Promise<PassageQuestion[]>;
  export async function findTen(admin: SupabaseClient, kind: VisualKind, theme: string, target: UnitTarget, deps?: { fetchImpl?: typeof fetch; writeUnit?: typeof writeImageUnit; search?: typeof searchCandidates; screen?: typeof screenCandidate }): Promise<{ added: number; skipped: Array<{ sourceUrl: string; reason: string }> }>;
  export type UnitTarget = { subject: string; topic: string; subtopic: string; curriculumId: string; subtopicId: string | null; topicCode?: string };
  ```

- Screening prompt (vision, `CLAUDE_PASSAGE_MODEL`) must refuse candidates with racist or sexist caricature, gore or sexual content, illegible text or captions, or resolution too low to read. It returns JSON `{pass, reason, alt_text, credit}`. `credit` is formed as `"<creator>, <title>, <date>. <source name>. <licence label>."`.
- `useCandidate`, in order:
  1. skip if `passages.source_url = c.sourceUrl` exists ("already used");
  2. download the image (must be `image/*`, ≤ 15 MB) and upload it to `question-images/gamsat/<source>-<sourceId>.<ext>`;
  3. `writeImageUnit` (vision: 1–4 questions about the image, the `gamsat_short`/visual rules from Task 4);
  4. verify with `stimulusImageUrl` = the stored public URL;
  5. `insertPassageSets` into `draft_questions` with a stimulus `{kind:"image", body: framing sentence, image_url, alt_text, credit, source_url, licence}`.

  On any failure before the insert, remove the uploaded object and return `{ ok:false, reason }`.
- Endpoints (all `requireAdmin`):
  - `POST /api/admin/visual-stimuli/search {kind, theme, limit≤24}` returns `{ candidates: Array<Candidate & { verdict: ScreenVerdict }> }`, passes only.
  - `POST /api/admin/visual-stimuli/use {candidate, curriculumId, topicId, subtopicId}` returns the `useCandidate` result.
  - `POST /api/admin/visual-stimuli/find-ten {kind, theme, curriculumId, topicId, subtopicId}` returns the `findTen` result. It searches 30, screens until 10 pass, and uses each.

- [ ] **Step 1: Write the failing tests:**
  - `"screen verdicts parse"`: valid JSON → object; prose → null.
  - `"use skips a candidate whose image download fails"`: `fetchImpl` returns 403. Result `{ok:false}`, and the fake db has no new `passages` or `draft_questions` rows.
  - `"use refuses non-image downloads"`: content-type `text/html` → `{ok:false}`.
  - `"find ten skips images already used"`: the fake db has a passage with candidate A's `source_url`, and the stubbed search returns A and B. Result: `added` 1, `skipped` includes A with "already used".
  - `"a used image lands in the review queue with its credit"`: stubbed `writeUnit` returns 2 questions. The fake `passages` row has kind `image`, `licence`, `credit` and `source_url`; 2 `draft_questions` rows have status `pending`.
- [ ] **Step 2: Run** `npx tsx --test test/visual-stimulus.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the lib and route. Add any storage calls the fake client lacks to `test/fake-supabase.ts` (`storage.from().upload/remove/getPublicUrl`).
- [ ] **Step 4: Run** the tests, `npm test` and `npm run typecheck`. Expected: pass.
- [ ] **Step 5: Commit** — `git commit -m "Turn public-domain images into GAMSAT units from Admin"`

---

### Task 11: Visual finder screen

**Files:**
- Create: `artifacts/gradefarm/src/components/AdminVisualFinder.jsx`
- Modify: `artifacts/gradefarm/src/components/AdminSubjectLayout.jsx` (tabs at lines 17–23: add `{ id: 'visuals', label: 'Visual finder', icon: Images }` under Content, shown only when the subject's `level_label` is `GAMSAT`)
- Modify: `artifacts/gradefarm/src/components/AdminCurriculumDetail.jsx` (the pages object near line 1000, next to `resources:`: add `visuals: <AdminVisualFinder curriculumId={curriculumId} topics={…} />`)
- Create: `artifacts/gradefarm/src/lib/visualFinder.js` + `visualFinder.test.js`

**Interfaces:**
- Consumes: the three endpoints (Task 10) via `adminApiPost(path, body)` from `src/lib/adminApi.js`.
- Produces: `export function licenceLabel(licence)` returning `'Public domain' | 'CC0' | 'No known restrictions'`, and `export function topicChoices(topics)` returning topics whose `question_style` is a GAMSAT style or that are named like "Visual", for the target picker.
- Screen:
  - kind segmented control (Cartoon / Poster / Artwork / Photo);
  - theme input;
  - target topic/subtopic select;
  - **Search** shows a grid of thumbnails with title, date, licence badge, screen reason and a **Use** button, which disables while running, then shows "Added N questions to the review queue" or the reason;
  - **Find 10** shows progress text and then "Added X · skipped Y" with the skip reasons listed.

  Use `adminUi` styles.

- [ ] **Step 1: Write the failing tests** for `licenceLabel` (all three plus unknown → `''`) and `topicChoices`.
- [ ] **Step 2: Run** `node --test src/lib/visualFinder.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** the helpers, the screen and the tab.
- [ ] **Step 4: Run** the tests, `npm test` and `npx vite build`. Expected: pass and build. Then run the app and the API locally, open a GAMSAT subject → Visual finder, and search "poster". This needs the collection hosts allowed in this environment (Task 12). If they aren't, note the screen renders and reports the network error cleanly.
- [ ] **Step 5: Commit** — `git commit -m "Add the visual finder to GAMSAT subjects in Admin"`

---

### Task 12: Setup checklist and end-to-end check

**Files:**
- Create: `docs/gamsat-setup.md`

- [ ] **Step 1: Write the checklist** for the owner:
  1. Run "Apply database migrations" (dry-run, then apply).
  2. Create the three subjects (Admin → Curricula, level `GAMSAT`), with topics and `question_style` per topic:

     | Topic | Style |
     |---|---|
     | Prose | `gamsat_text` |
     | Poetry | `gamsat_text` |
     | Drama & lyrics | `gamsat_text` |
     | Comparing texts | `gamsat_compare` |
     | Short stimuli | `gamsat_short` |
     | Arguments | `gamsat_debate` |
     | Diagrams | `gamsat_diagram` |
     | Social science data | `gamsat_data` |
     | Visual | finder only |
     | All Section 3 topics | `gamsat_science` |

  3. Paste the suggested `exam_context` for each section.
  4. Set Exam Mode counts and minutes after checking ACER's current format (Practice Test A: 62 questions in Section 1, about 75 in Section 3).
  5. Turn on Essay Marker for Section 2.
  6. Allow the collection hosts where the API runs:
     - `www.loc.gov`, `tile.loc.gov`
     - `commons.wikimedia.org`, `upload.wikimedia.org`
     - `collectionapi.metmuseum.org`, `images.metmuseum.org`
     - `api.artic.edu`, `www.artic.edu`
- [ ] **Step 2: End-to-end check** on a scratch curriculum (draft status, so students can't see it). Generate one unit for each of the seven styles and one finder unit. Confirm that each lands in the review queue with its stimulus visible, and that approving one shows it in practice with the stimulus. Record anything that misbehaves as a follow-up.
- [ ] **Step 3: Commit** — `git commit -m "Document GAMSAT setup"`
