// The kinds of thinking a GAMSAT question tests, one list per section. A copy
// of artifacts/gradefarm/src/lib/gamsatSkills.js (the app shows the names);
// test/gamsat-skills.test.ts fails if the two differ.

import type { GamsatStyle } from "./gamsat-units";

export type SkillSection = "s1" | "s3";

export const GAMSAT_SKILLS: Record<SkillSection, Array<{ id: string; name: string }>> = {
  s1: [
    { id: "main_idea", name: "Main idea" },
    { id: "tone_attitude", name: "Tone and attitude" },
    { id: "inference", name: "Inference and implication" },
    { id: "writers_purpose", name: "Writer's purpose" },
    { id: "figurative_language", name: "Figurative language and imagery" },
    { id: "meaning_in_context", name: "Meaning in context" },
    { id: "comparing_texts", name: "Comparing texts" },
    { id: "evaluating_arguments", name: "Evaluating arguments" },
    { id: "interpreting_images", name: "Interpreting images" },
    { id: "social_science_data", name: "Reading social-science data" },
  ],
  s3: [
    { id: "reading_tables", name: "Reading tables" },
    { id: "reading_graphs", name: "Reading graphs" },
    { id: "applying_equation", name: "Applying a given equation or model" },
    { id: "calculation", name: "Calculation" },
    { id: "estimation", name: "Estimation and orders of magnitude" },
    { id: "experimental_design", name: "Experimental design and controls" },
    { id: "drawing_conclusions", name: "Drawing and testing conclusions" },
    { id: "unfamiliar_notation", name: "Working with unfamiliar notation" },
    { id: "core_knowledge", name: "Core science knowledge" },
  ],
};

export const MAX_SKILLS = 3;

/** Which list a unit's questions are tagged from: science units use Section 3, everything else (and the visual finder) Section 1. */
export function skillSection(style: GamsatStyle | "visual"): SkillSection {
  return style === "gamsat_science" ? "s3" : "s1";
}

/** The valid skill ids from model output, de-duplicated, in order, at most three. */
export function cleanSkills(raw: unknown, section: SkillSection): string[] {
  if (!Array.isArray(raw)) return [];
  const allowed = new Set(GAMSAT_SKILLS[section].map((s) => s.id));
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v === "string" && allowed.has(v) && !out.includes(v)) out.push(v);
    if (out.length === MAX_SKILLS) break;
  }
  return out;
}

/** The section's skills as prompt lines: "id — name". */
export function skillPromptList(section: SkillSection): string {
  return GAMSAT_SKILLS[section].map((s) => `${s.id} — ${s.name}`).join("; ");
}
