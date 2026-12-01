// Generating GAMSAT units for a subtopic, for both the admin "Add questions"
// route (generate-questions.ts) and the subject-wide "Approve and generate"
// run (curriculum.ts). Units always go to the review queue, a few per
// request, each saved as soon as it is checked.

import type { SupabaseClient } from "@supabase/supabase-js";
import { generateGamsatUnits, styleSpec, isGamsatStyle, type GamsatStyle, type GamsatUnit, type UnitRequest } from "./gamsat-units";
import { insertPassageSets } from "./passages";

/** Units per request: enough for the count asked, at most three, so a request fits the time limit. */
export const MAX_UNITS_PER_REQUEST = 3;
export function unitsPerRequest(style: GamsatStyle, count: number): number {
  return Math.min(MAX_UNITS_PER_REQUEST, Math.max(1, Math.round(count / styleSpec(style).maxQ)));
}

/**
 * GAMSAT subjects are filled only through GAMSAT formats and the visual
 * finder: a standard or reading-passage topic there generates nothing, rather
 * than standalone questions that skip review.
 */
export function skipOnGamsatSubject(levelLabel: string | null | undefined, style: string): boolean {
  return String(levelLabel || "").trim() === "GAMSAT" && !isGamsatStyle(style);
}

/** Questions for a GAMSAT subject always go through the review queue (where skills are checked), whatever the caller asks. */
export function reviewRequiredFor(levelLabel: string | null | undefined): boolean {
  return String(levelLabel || "").trim() === "GAMSAT";
}

export type DraftTarget = { subject: string; topic: string; subtopic: string; curriculumId: string | null; subtopicId: string | null; topicCode?: string };

/** Write units for a subtopic into draft_questions. */
export async function generateGamsatToDrafts(
  admin: SupabaseClient,
  o: Omit<UnitRequest, "style"> & { style: GamsatStyle; count: number; target: DraftTarget },
  deps: { writeUnit?: (o: UnitRequest) => Promise<GamsatUnit | null> } = {},
): Promise<{ inserted: number; units: number }> {
  let inserted = 0, units = 0;
  await generateGamsatUnits(
    { style: o.style, topicName: o.topicName, subtopicName: o.subtopicName, examContext: o.examContext, difficultyInstruction: o.difficultyInstruction, units: unitsPerRequest(o.style, o.count) },
    {
      produce: deps.writeUnit,
      onUnit: async (u) => {
        const rows = await insertPassageSets(admin, [{ passage: u.stimulus, questions: u.questions }], { table: "draft_questions", ...o.target, unitPositions: true });
        inserted += rows.length;
        units++;
      },
    },
  );
  return { inserted, units };
}
