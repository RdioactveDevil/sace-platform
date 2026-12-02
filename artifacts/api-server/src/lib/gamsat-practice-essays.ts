// GAMSAT practice essays from Essay Marker: saved by the server once marked,
// with the 0–100 band in gamsat_essay_marks (server-written) rather than in
// writing_attempts.feedback, which students can update. The feedback page's
// Section 2 estimate reads the band from there.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Feedback } from "./essay-marking";

export function taskOf(essayType: string): "A" | "B" | null {
  if (essayType === "gamsat_argument") return "A";
  if (essayType === "gamsat_reflective") return "B";
  return null;
}

/** Save a marked GAMSAT practice essay; returns the attempt id (null if it isn't a GAMSAT task). */
export async function savePracticeEssay(
  db: SupabaseClient, userId: string,
  input: { subject: string; essayType: string; prompt: string; content: unknown; mode: string; imageUrl?: string },
  feedback: Feedback,
): Promise<string | null> {
  const task = taskOf(input.essayType);
  if (!task) return null;
  const { band, ...rest } = feedback;
  const { data, error } = await db.from("writing_attempts").insert({
    user_id: userId, subject: input.subject, essay_type: input.essayType, mode: input.mode, prompt: input.prompt,
    image_url: input.imageUrl || null, content: input.content ?? "", feedback: rest, timed: false,
  }).select("id").single();
  if (error || !data) throw new Error(`Saving the essay failed: ${error?.message || "no row"}`);
  const attemptId = String((data as { id: unknown }).id);
  if (typeof band === "number") {
    const { error: mErr } = await db.from("gamsat_essay_marks").insert({ attempt_id: attemptId, user_id: userId, task, band });
    if (mErr) throw new Error(`Saving the essay's mark failed: ${mErr.message}`);
  }
  return attemptId;
}
