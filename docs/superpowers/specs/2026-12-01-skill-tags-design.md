# Skill tags: design

Status: approved by owner · 2026-12-01 · Piece 1 of 5 in the GAMSAT practice plan: skill tags → graph builder → filling the banks → full mock → feedback dashboard.

## Intent

GradeFarm is where GAMSAT candidates do all their practice, mocks and feedback, while they learn content elsewhere. Feedback has to say *what kind of thinking* a student is weak at ("tone and attitude", "reading graphs"), not only which topic. Every question therefore carries the skills it tests. The tags go in now, before the banks are filled, so nothing needs re-tagging later.

## Goals

- Every generated GAMSAT question carries 1–3 skills from its section's fixed list.
- Tags survive review and approval, and reviewers can see and correct them.
- A student's performance by skill can be computed from data the app already keeps: `struggle_profiles` attempts and wrong answers per question, joined to each question's skills. The dashboard itself is piece 5.

## Non-goals

- The feedback dashboard (piece 5).
- Tags for SACE and VCE subjects. The list is kept per subject, so they can follow later.
- Re-tagging existing questions. There are no GAMSAT questions yet.

## Anti-goals

- Free-text or invented skills. Only names from the list are kept.
- Repeating the stimulus type as a skill. It is already known from the unit's passage kind.

## Approaches considered

- **A `skills` list on each question** (chosen). It is simple to query and carries across approval like the other columns.
- A separate question–skill table. Rejected: it adds joins everywhere for no gain at this size.
- Reusing `concept_tag`. Rejected: it already means subject|topic|subtopic and drives practice selection.

Tags are assigned by the generator: it tags each question as it writes it, and anything outside the list is dropped. Assigning them in the answer checker was rejected to keep the two jobs separate.

## The lists (owner-approved names)

**Section 1:** Main idea · Tone and attitude · Inference and implication · Writer's purpose · Figurative language and imagery · Meaning in context · Comparing texts · Evaluating arguments · Interpreting images · Reading social-science data

**Section 3:** Reading tables · Reading graphs · Applying a given equation or model · Calculation · Estimation and orders of magnitude · Experimental design and controls · Drawing and testing conclusions · Working with unfamiliar notation · Core science knowledge

Each list is stored with stable ids (e.g. `tone_attitude`) and display names, kept in one place shared by the server prompts and the app. A subject uses the Section 1 list or the Section 3 list according to its GAMSAT section. Units from the visual finder use the Section 1 list.

## Left to the builder

- Where the lists live and how a subject maps to its list. One shared module plus a lookup by subject name is enough for now.
- How reviewers edit tags: a set of chips in the review panel.
