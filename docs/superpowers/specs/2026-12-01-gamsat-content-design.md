# GAMSAT content: design

Status: approved by owner · 2026-12-01

## Intent

GradeFarm adds GAMSAT (the graduate-medicine admissions test) as its first medical-entry product. UCAT may follow on a shared "Medical Entry" landing page, but the content comes first: students must be able to practise all three GAMSAT sections in the formats the real test uses.

The test is stimulus-based. Most questions come in **units**: one stimulus (a passage, a set of poems, a cartoon, a data table, a graph) followed by several questions. The difficulty comes from interpreting unfamiliar material, not from recall. A GradeFarm GAMSAT question that doesn't look and feel like that is a failure even if it is technically correct.

The question-type inventory comes from the six official ACER practice booklets in the owner's Drive ("Gamsat stuff/ACER papers"), checked against the AceGAMSAT guides. Those materials are copyrighted and some carry other people's personal details in watermarks, so they are **reference only**: nothing from them is loaded into GradeFarm.

## Goals

1. Three GAMSAT subjects, grouped under a new **GAMSAT** cohort level:
   - **Section 1 — Reasoning in Humanities & Social Sciences** (subject_category `humanities`, Exam Mode on).
   - **Section 2 — Written Communication** (Essay Marker on: GAMSAT Task A and Task B already exist; no MCQs).
   - **Section 3 — Reasoning in Biological & Physical Sciences** (subject_category `science`, Exam Mode on).
2. Generated units that cover every Section 1 and Section 3 question format found in the ACER booklets (inventory below), except the ones deferred to the second project.
3. A **visual stimulus finder** in Admin: search public-domain collections, see screened candidates with a licence badge, click **Use** to turn one into a GAMSAT unit; a **Find 10** button does a batch.
4. Every generated unit goes through answer verification and the review queue, and reviewers see the whole stimulus (text, image, table, graph) while reviewing.
5. Exam Mode for Sections 1 and 3 uses the current paper format (Practice Test A: 62 questions in Section 1, ~75 in Section 3). Confirm the timings on ACER's site before setting them.

## Non-goals (this project)

- The advanced graph engine (multi-axis, log, ternary, spectra, nomogram-like charts). Second project.
- Haworth, Fischer and Newman projections and resonance structures. Second project. (Skeletal and full structural formulas already exist: chemistry questions write SMILES and the server draws them in `lib/chem-figures.ts`. Section 3 units use that now.)
- The `/gamsat` and `/medicine` landing pages, pricing, and adult-friendly onboarding.
- UCAT.
- Ingesting the Drive materials as questions.

## Anti-goals

- Units that are really standalone questions with a passage stapled on.
- Modern AI prose where the real test uses older or literary English.
- Section 3 questions that need a calculator (the real test bans calculators).
- Images whose licence we can't show, or which carry racist or sexist caricature (common in old cartoons).
- A reviewer approving a unit without seeing its stimulus.

## Question-type inventory (from the ACER booklets)

### Section 1

| Format | Example in ACER | Unit shape |
|---|---|---|
| Prose extract, fiction or non-fiction, modern or 19th-century | Conrad memoir; Freud on dream-work; essay on Beau Brummell; novel extracts | 1 text, 3–6 Qs |
| Several texts compared | four WWI poems; three passages on history; two extracts from one novel | 2–4 labelled texts (I, II, III), 4–6 Qs |
| Poetry | WWI poems; "Sandpiper" | 1+ poems, 3–5 Qs |
| Drama / dialogue, song lyrics | song sets on "carpe diem" | 1+ texts, 3–5 Qs |
| Short stimulus | a Chinese proverb; a one-line quotation | 1 item, 1–2 Qs |
| Argument sorting | "Should babies with severe disabilities be allowed to die?": classify each comment as for / against / neither | proposition + 5–9 comments, each comment is a Q with the same options |
| Editorial cartoon, propaganda poster, illustration | cartoon on 1995 NT euthanasia law; WWII ride-sharing poster | 1 image, 1–4 Qs |
| Drawn diagram | 2×2 grid (advantage to self / others); matching rooms to floor plans | 1 diagram, 1–3 Qs |
| Social-science text + figure | heart-disease article with a risk-factor diagram; hospital performance charts; journal abstract | text + table/chart, 2–5 Qs |

### Section 3

Split (AceGAMSAT): Biology 40%, General Chemistry 20%, Organic Chemistry 20%, Physics 20%.

| Format | Example in ACER |
|---|---|
| Experiment described in text + data table | Salmonella mutants on media; diet experiment |
| Text + graph (curve / spectrum / dose–depth / dissociation) | absorbance spectra; electron-beam depth–dose |
| Text + diagram | meiosis in an ascus; Golgi transport models; lever model of the spine |
| Unfamiliar system or notation | letter "ciphers" for molecule structures; DNA fragment overlap |
| Unfamiliar equation to apply | water activity a_w = γ_w × x_w; Arrhenius two-temperature form |
| Estimation, no calculator | fingernail growth rate; radio "bubble" size |
| Competing models | two models of transport through the Golgi |
| Extra information partway through a unit | "Questions 47 and 48 refer to the following additional information" |

**Deferred to the second project:** molecule drawings; dual-axis, log-scale, ternary and nomogram-like graphs.

## Approaches considered

**Where the visuals come from** (agreed in conversation):

- **A. Admin-sourced images, AI-written unit** (chosen), via a finder that pulls public-domain candidates so the admin approves rather than hunts.
- B. AI-generated cartoons: rejected, because image models are weak at captions and satire, which is what Section 1 tests.
- C. Code-drawn visuals (tables, charts, SVG diagrams): used for data and diagrams, not cartoons.

**How the finder pulls** (agreed): (1) on-demand finder in Admin plus a Find 10 batch button (chosen); (2) nightly harvester (rejected: more moving parts, stores unused images); (3) one-off bulk script (rejected: no ongoing tool).

**Scope split** (agreed): this project as above; graph engine and molecule renderer next.

**How units are stored** (my call). The options:

- *Extend `passages` into a general stimulus* (chosen). Practice already keeps a passage's questions together (`engine.js`), the exam simulator and quiz screens show it (`PassageView`), drafts already carry `passage_id`, and generation already writes passage sets.
- *Use question sets* (`set_key` / `shared_info` / `shared_image_url`). Rejected: drafts have no set columns, and sets were built for loaded past papers.
- *A new `stimuli` table.* Rejected: it duplicates passages and would mean rewiring every screen that reads `passage_id`.

## Design

### 1. Data model

`passages` becomes the stimulus for a unit (the table keeps its name):

- `kind` gains `drama`, `lyrics`, `quote`, `debate`, `image`, `diagram`, `science` alongside `prose` and `poem`.
- New nullable columns:
  - `parts jsonb`: several texts in one unit, as `[{ label: "I", kind, title, body }]`. Additional information that appears partway through a unit is a part with `from_position: n`.
  - `image_url`: copied into the `question-images` bucket.
  - `alt_text`: a description of the image, used for accessibility and by the answer checker.
  - `credit`, `source_url`, `licence`.
  - `table_data`, `graph`, `diagram`: the same shapes questions already use.
- `body` stays not-null. For image units it holds a short framing sentence ("The following cartoon was published in 1938."). The `body` constraint and the `kind` check change in a migration.
- Question order within a unit is needed for `from_position`. Reuse `set_position` (on `questions`; add it to `draft_questions`), filled in at insert.

### 2. Display

`PassageView` renders every kind. It shows labelled parts and the credit line under images, and draws tables, graphs and diagrams with the existing `TableView` / `GraphView` / `DiagramView`. Parts with `from_position` appear only from that question onwards. The label changes by kind ("Read the poems", "Look at the cartoon", "Use the following information").

The **review screen** shows the draft's stimulus above the question. Approving copies everything; that half is already fixed and pushed (`draftToQuestionRow`, commit 759df04).

### 3. GAMSAT setup

- Add `GAMSAT` to `COHORT_LEVEL_OPTIONS`. Make `buildCanonicalCurriculumName` produce "GAMSAT Section 1", not "GAMSAT Section 1 GAMSAT".
- Connect Exam Mode on GAMSAT subjects to the existing `gamsat` score band (`examScore.js`).
- Check that a subject with only Essay Marker and no MCQ topics (Section 2) shows and opens correctly.
- The owner creates the three subjects in Admin → Curricula. The plan includes a setup checklist with topics, subtopics, `question_style` per topic, `exam_context` text and Exam Mode settings. Proposed topics:
  - **Section 1:** Prose; Poetry; Drama & lyrics; Comparing texts; Short stimuli; Arguments; Visual (cartoons, posters, art); Diagrams; Social science data.
  - **Section 3:** Biology; General Chemistry; Organic Chemistry; Physics; Quantitative reasoning (estimation, logs, scientific notation, rearranging formulas).

### 4. Generation

A topic's `question_style` picks the generator. `passage` stays as it is for school subjects. New styles:

| Style | Produces |
|---|---|
| `gamsat_text` | One text, prose or poem or drama or lyrics, 3–6 Qs. Adult length (≈400–900 words), with a mix of modern, 20th-century and pre-1900 registers. |
| `gamsat_compare` | 2–4 labelled texts on one theme, 4–6 Qs, some needing comparison across texts. |
| `gamsat_short` | A proverb or quotation, 1–2 Qs. |
| `gamsat_debate` | A proposition plus 5–9 comments; each Q has the options For / Against / Neither (or the unit's own). |
| `gamsat_diagram` | An AI-drawn SVG diagram (2×2 grid, plan, flow) plus 1–3 Qs. |
| `gamsat_data` | Social-science text plus table or simple chart, 2–5 Qs. |
| `gamsat_science` | Science stimulus text plus at least one of table / existing function graph / diagram / apparatus figure, 2–6 Qs, with rules (below). |

Section 3 rules:
- Solvable without a calculator.
- Numbers chosen to be estimable.
- At least one question per unit needs the data rather than recall.
- Some units deliberately introduce an unfamiliar system, notation or equation, competing models, or extra information partway through.

The prompts carry the curriculum's `exam_context`. Older-English texts are generated in period style for now. Pulling real public-domain texts (Project Gutenberg) is a later addition to the finder, not this project.

The answer checker gets the whole stimulus: text, parts, table, `describeGraph`, `alt_text`. For image units it also gets the image itself (vision), not only `alt_text`.

Generation with these styles goes to drafts (the review queue), not straight to live questions.

### 5. Visual stimulus finder (Admin → GAMSAT Section 1 → Visual finder)

- **Inputs:** kind (cartoon / poster / artwork / photo), optional theme words, Search or Find 10.
- **Sources** (no API keys):
  - Library of Congress (`loc.gov` JSON API: cartoons, posters, prints).
  - Wikimedia Commons (MediaWiki API: licence from `extmetadata`).
  - Met Museum Open Access (`isPublicDomain`).
  - Art Institute of Chicago (`is_public_domain`).
- **Licences accepted:** public domain, CC0, or Library of Congress "No known restrictions". Everything else is dropped, including CC-BY-SA, NC and ND.
- **Screening:** Claude (vision) checks each candidate for:
  - suitability for a reasoning question;
  - legible caption or text;
  - no racist or sexist caricature, gore or sexual content;
  - adequate resolution.

  It returns pass or fail with a reason. Only passes are shown.
- **Use:** copy the image to `question-images`, create the `image` passage with credit, source and licence, and write 1–4 questions (vision), then verify with the image. The result lands in drafts.
- **Find 10:** runs search → screen → Use for up to 10 candidates. It shows progress and skips duplicates, using a stored `source_url` to avoid reusing an image.

## Constraints

- The stack stays as it is: React + Vite front end, Express/TypeScript API, Supabase, Anthropic SDK. No new image provider.
- Network access in this cloud environment: the four collection hosts (plus their image hosts) must be allowed before the finder can be tested here. Production reachability depends on where the API server runs (`.replit` / `vercel.json` are both present).
- Migrations must be additive and safe on the live database. Existing passage sets (Year 6 English) must keep working unchanged.

## Left to the builder

- Exact prompt wording and per-style question counts within the ranges above.
- Finder search query building and paging per source.
- Component layout of the finder and review-screen stimulus panel, within existing admin styles (`adminUi`).
- Whether `from_position` uses `set_position` or a passage-local ordinal, as long as order is stable from insert.

## Known related issue

Three live SACE Mathematical Methods Stage 2 questions lost their graph when they were approved, before the fix. Their graphs were restored from their drafts on 2026-12-01 with the owner's approval.
