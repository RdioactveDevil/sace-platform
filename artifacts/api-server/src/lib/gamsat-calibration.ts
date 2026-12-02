// The level GAMSAT units should be written at, described from reading ACER's
// official practice papers. Our own description only: no wording, passages,
// figures or items from those papers belong here or anywhere in the repo.
// Used by the unit writer (gamsat-units.ts) and the exam-likeness check.

import type { GamsatStyle } from "./gamsat-units";

export const CALIBRATION: { s1: string; s3: string } = {
  s1: [
    "Section 1 at the official level:",
    "- Texts are demanding: dense, often older literary, philosophical or social writing (essays, memoir, commentary, period fiction) of roughly 250–400 words, with line numbers and brief glosses for archaic or foreign words.",
    "- Many units set four to six short excerpts (labelled I, II, III …) on one theme, and ask which excerpt is most or least something; the options are then the excerpt numerals.",
    "- Questions test implication, tone, attitude, irony, the writer's assumptions and what a line suggests, usually tied to a line reference (\"lines 4–6 suggest …\").",
    "- Options are short and close in meaning (for example four near-synonyms for a feeling); only a careful reading of context separates the right one.",
    "- Non-prose units apply a stated viewpoint to place something in a diagram or quadrant, or classify a statement as for, against, either side, or not relevant to a debate topic.",
    "- Nothing is answerable from general knowledge; every answer rests on the text.",
  ].join("\n"),
  s3: [
    "Section 3 at the official level:",
    "- Every unit sets up an unfamiliar context and supplies what is needed — a figure, a table, an equation, or a rule or notation defined in the stimulus — on top of first-year university biology and chemistry and senior school physics. The questions reward reasoning from the stimulus, not recall.",
    "- Data reading is central: curves with several series, contour or isoline plots, logarithmic axes, charts read across several scales at once, ternary or phase diagrams, and tables whose trend must be extended to a new case.",
    "- A model or notation is often defined and then applied (a simplified flow model with numbers to complete, a coding scheme for structures, a stated law with constants).",
    "- Arithmetic is done without a calculator: orders of magnitude, ratios, halvings, best estimates, using any values the stimulus gives (for example given trigonometric values).",
    "- Logic formats appear: rival hypotheses and which observation rules one out; \"I only / II only / both / neither\"; \"cannot be determined from the information provided\".",
    "- Organic questions map atoms across an analogous reaction or reason from structure to a property.",
    "- Most questions need two or three reasoning steps; distractors match real slips (reversed direction, misread axis or units, a dropped factor, confusing related quantities).",
    "- Units have two to four questions.",
  ].join("\n"),
};

/** The level description for a GAMSAT style: Section 3 for science units, Section 1 otherwise. */
export function calibrationFor(style: GamsatStyle): string {
  return style === "gamsat_science" ? CALIBRATION.s3 : CALIBRATION.s1;
}
