// Who may review GAMSAT questions, and on what. Admins may act on anything;
// a GAMSAT reviewer (profiles.is_gamsat_reviewer) only on drafts, passages
// and curricula of GAMSAT subjects (curricula.level_label = 'GAMSAT').

import type { SupabaseClient } from "@supabase/supabase-js";

type Who = { isAdmin: boolean; isGamsatReviewer?: boolean };
type Result = { status: number; body: Record<string, unknown> };

export const canReviewGamsat = (c: Who): boolean => c.isAdmin || !!c.isGamsatReviewer;

/** The ids and names of GAMSAT curricula. */
async function gamsatCurricula(db: SupabaseClient): Promise<{ ids: Set<string>; names: Set<string> }> {
  const { data } = await db.from("curricula").select("id, name").eq("level_label", "GAMSAT");
  const rows = (data || []) as Array<{ id: string; name: string }>;
  return { ids: new Set(rows.map((r) => r.id)), names: new Set(rows.map((r) => r.name)) };
}

export async function isGamsatSubject(db: SupabaseClient, subject: string): Promise<boolean> {
  return (await gamsatCurricula(db)).names.has(subject);
}

export async function isGamsatCurriculum(db: SupabaseClient, id: string): Promise<boolean> {
  return (await gamsatCurricula(db)).ids.has(id);
}

export async function assertGamsatDraft(db: SupabaseClient, id: string): Promise<boolean> {
  const { data } = await db.from("draft_questions").select("subject").eq("id", id).maybeSingle();
  return !!data && isGamsatSubject(db, String((data as { subject?: string }).subject));
}

export async function assertGamsatPassage(db: SupabaseClient, id: string): Promise<boolean> {
  const { data } = await db.from("passages").select("curriculum_id").eq("id", id).maybeSingle();
  return !!data && isGamsatCurriculum(db, String((data as { curriculum_id?: string }).curriculum_id));
}

/**
 * True when this caller may act on the target: admins always; reviewers only
 * when every named target belongs to a GAMSAT subject; everyone else never.
 */
export async function gamsatGate(
  c: Who, db: SupabaseClient,
  target: { draftId?: string; passageId?: string; curriculumId?: string; subject?: string },
): Promise<boolean> {
  if (c.isAdmin) return true;
  if (!c.isGamsatReviewer) return false;
  if (target.draftId != null && !(await assertGamsatDraft(db, target.draftId))) return false;
  if (target.passageId != null && !(await assertGamsatPassage(db, target.passageId))) return false;
  if (target.curriculumId != null && !(await isGamsatCurriculum(db, target.curriculumId))) return false;
  if (target.subject != null && !(await isGamsatSubject(db, target.subject))) return false;
  return true;
}

/** Turn a person's GAMSAT reviewer role on or off (admins only; the route checks). */
export async function setGamsatReviewer(db: SupabaseClient, id: string, body: unknown): Promise<Result> {
  const on = (body as { on?: unknown } | null)?.on;
  if (typeof on !== "boolean") return { status: 400, body: { error: "on must be true or false" } };
  const { data } = await db.from("profiles").select("id").eq("id", id).maybeSingle();
  if (!data) return { status: 404, body: { error: "Person not found" } };
  const { error } = await db.from("profiles").update({ is_gamsat_reviewer: on }).eq("id", id);
  if (error) return { status: 500, body: { error: error.message } };
  return { status: 200, body: { is_gamsat_reviewer: on } };
}
