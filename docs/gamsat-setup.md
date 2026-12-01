# Setting up GAMSAT on GradeFarm

What to do, once, after the GAMSAT content work is deployed. Design: `docs/superpowers/specs/2026-12-01-gamsat-content-design.md`.

## 1. Apply the database migration

Run it **before** (or together with) deploying this code:

1. GitHub → Actions → **Apply database migrations** → Run workflow → Mode **dry-run**. Check that it lists only `20261201000001_gamsat_stimuli`.
2. Run it again with Mode **apply**.

This migration:
- lets passages hold every GAMSAT stimulus kind, plus images with credits, tables, graphs and diagrams;
- adds `draft_questions.set_position`;
- adds the seven GAMSAT topic styles.

The code is written so Year 6 English reading passages keep working even if the code deploys first. GAMSAT generation and the visual finder need the migration.

## 2. Allow the image collections where the API runs

The visual finder downloads from these hosts. Allow them wherever the API server's outbound network is restricted:

- `www.loc.gov`, `tile.loc.gov` (Library of Congress)
- `commons.wikimedia.org`, `upload.wikimedia.org` (Wikimedia Commons)
- `api.artic.edu`, `www.artic.edu` (Art Institute of Chicago)

The Met is not used. Its search endpoint was retired in October 2026 and its replacement refuses automated requests.

## 3. Create the three subjects

Admin → Curricula → new subject, with level **GAMSAT** for each. Titles: "Section 1", "Section 2" and "Section 3"; the app names them "GAMSAT Section 1" and so on. Set each topic's style in its menu on the Topics page.

### GAMSAT Section 1 — Reasoning in Humanities & Social Sciences

| Topic | Style | Suggested subtopics |
|---|---|---|
| Prose | GAMSAT: one text | Fiction; Memoir and biography; Essays and argument; Older English (pre-1900) |
| Poetry | GAMSAT: one text | Imagery and figurative language; Tone and attitude |
| Drama & lyrics | GAMSAT: one text | Dialogue; Song lyrics |
| Comparing texts | GAMSAT: comparing texts | Poems on a theme; Passages on a theme |
| Short stimuli | GAMSAT: short stimulus | Proverbs and quotations |
| Arguments | GAMSAT: sorting arguments | For, against or neither |
| Diagrams | GAMSAT: diagram | Conceptual diagrams |
| Social science data | GAMSAT: text and data | Studies and surveys |
| Visual | Standard questions (filled only by the Visual finder; on a GAMSAT subject, Generate writes nothing for non-GAMSAT formats) | Cartoons; Posters; Artworks; Photographs |

### GAMSAT Section 2 — Written Communication

- No topics.
- Student features: turn on **Essay Marker**. GAMSAT Task A and Task B are already in it.
- To make it live, use **Go live**. It replaces "Approve and generate" on a subject with no topics and a writing tool switched on.

### GAMSAT Section 3 — Reasoning in Biological & Physical Sciences

Every topic uses **GAMSAT: science unit**.

| Topic | Suggested subtopics |
|---|---|
| Biology (~40%) | Cells and membranes; Genetics and inheritance; Metabolism and enzymes; Physiology; Immunology; Evolution and ecology |
| General Chemistry (~20%) | Stoichiometry; Equilibrium; Acids and bases; Kinetics; Thermochemistry; Electrochemistry; Spectroscopy and chromatography |
| Organic Chemistry (~20%) | Structure and isomerism; Stereochemistry; Reactions and mechanisms; Biomolecules |
| Physics (~20%) | Mechanics; Fluids; Waves, sound and optics; Electricity and magnetism; Radioactivity |
| Quantitative reasoning | Estimation; Logs and exponents; Rearranging formulas; Ratios and proportion |

Organic Chemistry units draw molecules from SMILES automatically.

## 4. About the exam (exam context)

Paste into each subject's **About the exam** page. Every generation prompt for that subject includes it.

- **Section 1:** "GAMSAT Section 1, ACER. Units of 1–6 multiple-choice questions on one stimulus: literary and non-fiction prose (including pre-1900 English), poetry, drama, song lyrics, several texts on one theme, proverbs, arguments to classify, cartoons and posters, conceptual diagrams, and social-science text with data. Questions test interpretation of tone, attitude, implication, purpose and argument, never outside knowledge. Four options, one defensible answer."
- **Section 3:** "GAMSAT Section 3, ACER. Units of 2–6 multiple-choice questions on an unfamiliar experimental or data stimulus (text with tables, graphs or diagrams). University-level biology and chemistry, Year 12 physics. No calculator: numbers must be workable by hand or by estimation. Reward interpreting the stimulus over recall; include unfamiliar notations and equations, competing models, and follow-on information."

## 5. Exam Mode

Check ACER's current format first. The newest official paper in the Drive folder (Practice Test A) has 62 questions in Section 1 and about 75 in Section 3.

- Section 1: Exam Mode on, 62 questions; set minutes to the current ACER timing.
- Section 3: Exam Mode on, 75 questions; set minutes to the current ACER timing.

A GAMSAT subject's practice exam shows an indicative GAMSAT section score.

## 6. Fill the banks

- **Approve and generate** on Sections 1 and 3 writes GAMSAT units into the **Review queue**, never straight to students, at most three units per subtopic per batch. The subject goes live when the run finishes, but students see only what you approve.

- **Generating:** GAMSAT generation is staff-only and always goes to the **Review queue**. Students' automatic top-ups don't write GAMSAT units.
- **Reviewing:** reviewers see each question's stimulus, and approving keeps it.
- **Visual finder** (Section 1 → Visual finder): pick a kind (cartoon, poster, artwork or photo) and an optional theme.
  - **Search** shows screened images. **Use** writes 1–4 questions about one image.
  - **Find 10** keeps going until ten units are added.
  - Images already used are skipped. Every image keeps its credit line.

## 7. End-to-end check (once, on a draft subject)

Before making the real subjects live, test on a scratch subject at level GAMSAT, left in **draft** status so students can't see it:

1. Make one topic for each of the seven styles. Generate 1 unit each from Add questions.
2. In the Review queue, check that every question shows its stimulus: texts labelled I, II…, follow-on information only from its question, the image with its credit, tables, graphs and diagrams.
3. Use the Visual finder once (Search → Use) and once with Find 10.
4. Approve one unit. Practise it and check that the stimulus shows with every question.
5. Delete the scratch subject.

Anything that misbehaves is a follow-up.
