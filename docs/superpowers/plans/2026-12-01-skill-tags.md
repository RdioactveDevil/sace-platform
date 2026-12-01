# Skill Tags Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every generated GAMSAT question carries 1–3 skills from its section's fixed list, through review and approval.

**Architecture:**
- A `skills text[]` column on `questions` and `draft_questions`.
- One skill list per GAMSAT section. The list is defined once in the app (`gamsatSkills.js`); the API keeps a copy, and a test fails if the two drift apart.
- The unit generator and the visual finder ask for skills and keep only valid ones. Approval carries them across, and reviewers edit them as chips.

**Tech Stack:** Supabase Postgres (`supabase/migrations`, SQL tests via `psql` on a scratch cluster), Express + TypeScript (`tsx --test`), React + Vite (`node --test`).

**Spec:** `docs/superpowers/specs/2026-12-01-skill-tags-design.md`

## Global Constraints

- **Skill names, exactly as approved.** Section 1:
  Main idea · Tone and attitude · Inference and implication · Writer's purpose · Figurative language and imagery · Meaning in context · Comparing texts · Evaluating arguments · Interpreting images · Reading social-science data

  Section 3:
  Reading tables · Reading graphs · Applying a given equation or model · Calculation · Estimation and orders of magnitude · Experimental design and controls · Drawing and testing conclusions · Working with unfamiliar notation · Core science knowledge
- **1–3 skills per question.** Only ids from the question's section list are kept, de-duplicated, in the model's order.
- **Which list applies:**
  - The `gamsat_science` style uses Section 3.
  - Every other GAMSAT style, and the visual finder, uses Section 1.
  - In the app, a subject whose name matches `/GAMSAT Section 1/i` gets Section 1, and `/GAMSAT Section 3/i` gets Section 3. Other subjects get no list.
- **Deploy order.** The migration is applied to production before the code that writes `skills` is deployed. Older passage sets and standard questions never write `skills`.

## Review Focus

1. **The model returns no valid skill for a question** (empty, misspelt, or the other section's ids). Expect that question dropped like a malformed one, and the unit kept if enough questions remain. Test: Task 3, "a question with no valid skill is dropped".
2. **The model returns more than three skills, or repeats one.** Expect the first three distinct valid ids. Test: Task 3, "skills are de-duplicated and capped at three".
3. **A reviewer removes every skill and approves.** Expect approval refused with a message, not a live question with no skills. Test: Task 4, "a GAMSAT draft with no skills can't be approved".
4. **The two skill lists drift apart** (an id or name changed in one place). Expect the API test suite to fail. Test: Task 2, "the API and app skill lists match".
5. **An older Year 6 passage set or a standard question.** Expect no `skills` key written (the column is optional) and behaviour unchanged. Test: Task 3, "older passage sets write no skills".

---

### Task 1: Migration

**Files:**
- Create: `supabase/migrations/20261201000002_question_skills.sql`
- Test: `supabase/tests/question-skills.sql`

**Interfaces:**
- Produces: `public.questions.skills text[]` and `public.draft_questions.skills text[]`, both nullable, with no default. The check constraint `<table>_skills_count_check` allows `skills is null or cardinality(skills) between 1 and 3`.

- [ ] **Step 1:** Write the SQL test, in the header pattern of `supabase/tests/gamsat-stimuli.sql`. Create minimal `questions (id text primary key)` and `draft_questions (id uuid primary key default gen_random_uuid())`, then run `\i :migration` twice. Assert:
  - `'{tone_attitude}'` and null are accepted on both tables;
  - `'{}'` and a 4-element array fail with `check_violation`.

  Print `PASS`.
- [ ] **Step 2:** Run it against a scratch cluster, with the same commands as the GAMSAT plan's Task 1. Expected: error, because the file is missing.
- [ ] **Step 3:** Write the migration. Use `add column if not exists`, and `drop constraint if exists` before each `add constraint`. Give it a header comment.
- [ ] **Step 4:** Run the test. Expected: `PASS`.
- [ ] **Step 5:** Commit: "Add skills to questions".

---

### Task 2: Skill lists

**Files:**
- Create: `artifacts/gradefarm/src/lib/gamsatSkills.js` + `gamsatSkills.test.js`
- Create: `artifacts/api-server/src/lib/gamsat-skills.ts`
- Test: `artifacts/api-server/test/gamsat-skills.test.ts`

**Interfaces:**
- Produces (app):
  - `export const GAMSAT_SKILLS = { s1: [{ id, name }], s3: [{ id, name }] }`, in the order of the Global Constraints;
  - `export function skillListForSubject(subjectName): Array<{id,name}> | null`;
  - `export function skillName(id): string`, which returns `''` when the id is unknown.
- Produces (API):
  - `export const GAMSAT_SKILLS: Record<"s1"|"s3", Array<{ id: string; name: string }>>`, with the same data;
  - `export function skillSection(style: GamsatStyle | "visual"): "s1" | "s3"`;
  - `export function cleanSkills(raw: unknown, section: "s1"|"s3"): string[]`.
- Ids, in order:
  - **s1:** `main_idea`, `tone_attitude`, `inference`, `writers_purpose`, `figurative_language`, `meaning_in_context`, `comparing_texts`, `evaluating_arguments`, `interpreting_images`, `social_science_data`
  - **s3:** `reading_tables`, `reading_graphs`, `applying_equation`, `calculation`, `estimation`, `experimental_design`, `drawing_conclusions`, `unfamiliar_notation`, `core_knowledge`

- [ ] **Step 1: Write the failing tests.**
  - App:
    - `"each section lists its skills in order"`: the names deep-equal the Global Constraints lists.
    - `"subjects map to their section's list"`: "GAMSAT Section 1" → s1, "GAMSAT Section 3" → s3, "GAMSAT Section 2" → null, "Year 6 English" → null.
  - API:
    - `"the API and app skill lists match"`: import `../../gradefarm/src/lib/gamsatSkills.js` and deep-equal it to the API's `GAMSAT_SKILLS`.
    - `"skills are de-duplicated and capped at three"`: `cleanSkills(["tone_attitude","tone_attitude","main_idea","inference","writers_purpose"],"s1")` → `["tone_attitude","main_idea","inference"]`.
    - `"only the section's own ids are kept"`: `cleanSkills(["reading_graphs","Tone","main_idea"],"s1")` → `["main_idea"]`; non-array → `[]`.
    - `"science units use the Section 3 list"`: `skillSection("gamsat_science")` → "s3"; `skillSection("gamsat_debate")` and `skillSection("visual")` → "s1".
- [ ] **Step 2:** Run both test files. Expected: FAIL, because the modules are missing.
- [ ] **Step 3:** Implement both modules.
- [ ] **Step 4:** Run the tests, both suites, and the API typecheck. Expected: PASS.
- [ ] **Step 5:** Commit: "Add the GAMSAT skill lists".

---

### Task 3: Generator and finder tag questions

**Files:**
- Modify: `artifacts/api-server/src/lib/gamsat-units.ts` (`cleanQuestions`, `unitSystemPrompt`, `parseUnit`)
- Modify: `artifacts/api-server/src/lib/visual-stimulus.ts` (`WRITE_SYSTEM`, `writeImageUnit`)
- Modify: `artifacts/api-server/src/lib/passages.ts` (`PassageQuestion`, `insertPassageSets`)
- Test: `test/gamsat-units.test.ts`, `test/passage-insert.test.ts`, `test/visual-stimulus.test.ts`

**Interfaces:**
- Consumes: `cleanSkills` and `skillSection` (Task 2).
- Produces:
  - `cleanQuestions(raw: unknown, max: number, section?: "s1"|"s3")`. When `section` is given, each question gets `skills: cleanSkills(q.skills, section)`, and questions left with `[]` are dropped.
  - `parseUnit` passes `skillSection(style)`.
  - `PassageQuestion.skills?: string[]`.
  - `insertPassageSets` writes `skills` only when the array is non-empty.
- Prompts: each question object gains `skills (array of 1–3 ids from this list: <id — name, …>)`, listing the section's ids and names. The image writer uses s1.

- [ ] **Step 1: Write the failing tests:**
  - `"a question with no valid skill is dropped"`: `parseUnit("gamsat_text", …)` where one of four questions has `skills: ["nonsense"]` → 3 questions.
  - `"unit questions keep their cleaned skills"`: `skills: ["tone_attitude","tone_attitude"]` → `["tone_attitude"]`.
  - `"science prompts list the Section 3 skills"`: the `unitSystemPrompt("gamsat_science", …)` text contains `calculation — Calculation` and not `tone_attitude`.
  - `"skills are saved with each question"` (passage-insert): a question with `skills: ["main_idea"]` → its draft row has `skills` deep-equal `["main_idea"]`.
  - `"older passage sets write no skills"` (passage-insert): no `skills` key on the rows.
  - `"image questions are tagged from the Section 1 list"` (visual-stimulus): export `IMAGE_SKILL_SECTION` and assert it equals `"s1"`. The `WRITE_SYSTEM` string contains `interpreting_images`.
- [ ] **Step 2:** Run the three test files. Expected: the new tests FAIL. Update the earlier GAMSAT unit test fixtures to include a valid `skills` array, since questions without one are now dropped.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the API suite and typecheck. Expected: PASS.
- [ ] **Step 5:** Commit: "Tag GAMSAT questions with skills".

---

### Task 4: Review and approval

**Files:**
- Modify: `artifacts/gradefarm/src/lib/draftApproval.js` (`CARRIED` gains `'skills'`; add `missingSkills(draft, subjectName): boolean`)
- Modify: `artifacts/gradefarm/src/lib/adminDb.js` (`approveDraftQuestion`: refuse when `missingSkills`)
- Modify: `artifacts/gradefarm/src/components/AdminReviewScreen.jsx` (skill chips in the panel)
- Create: `artifacts/gradefarm/src/lib/skillChips.js` + test
- Test: `src/lib/draftApproval.test.js`, `src/lib/skillChips.test.js`

**Interfaces:**
- Consumes: `skillListForSubject` and `skillName` (Task 2).
- Produces:
  - `toggleSkill(current: string[], id: string): string[]`. It adds a missing id unless that would make 4, and removes an id that's present.
  - `missingSkills(draft, subjectName)`. True when the subject has a skill list and the draft's `skills` is empty or missing.
- Approval error copy: "Choose at least one skill before approving."
- Chips:
  - shown only when the subject has a list;
  - selected chips use `chip(true)`;
  - a hint "1–3 skills" appears next to them.

- [ ] **Step 1: Write the failing tests:**
  - `"keeps the question's skills"`: `draftToQuestionRow({...BASE, skills:["main_idea"]}).skills` → `["main_idea"]`.
  - `"a GAMSAT draft with no skills can't be approved"`: `missingSkills({skills:[]}, "GAMSAT Section 1")` → true; `missingSkills({}, "Year 6 English")` → false; `missingSkills({skills:["main_idea"]}, "GAMSAT Section 1")` → false.
  - `"toggling skills keeps at most three"`: `toggleSkill(["a","b","c"],"d")` → `["a","b","c"]`; `toggleSkill(["a","b"],"a")` → `["b"]`; `toggleSkill([],"a")` → `["a"]`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement the helpers, the approval check (before the duplicate check) and the chips.
- [ ] **Step 4:** Run the frontend suite and `npx vite build`. Expected: PASS and a successful build.
- [ ] **Step 5:** Commit: "Let reviewers see and edit question skills".

---

### Task 5: Apply and ship

- [ ] **Step 1:** Apply `20261201000002_question_skills` to production. Use the Supabase MCP `apply_migration` with the file's SQL, plus `insert into public.schema_migrations (version) values ('20261201000002_question_skills') on conflict do nothing`. First confirm it is the only pending file (as for 20261201000001).
- [ ] **Step 2:** Verify that `skills` exists on both tables with the constraint, and that existing rows are untouched (count before and after).
- [ ] **Step 3:** Push the branch and open the PR. The owner merges it.
