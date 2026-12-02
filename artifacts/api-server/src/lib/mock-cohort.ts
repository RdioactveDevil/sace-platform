// The attempts that make up a mock paper's cohort: finished first attempts by
// candidates. Retakes and staff (admins, tutors, GAMSAT reviewers, who may
// have seen the items) never count towards percentiles, scaling or item stats.

import type { SupabaseClient } from "@supabase/supabase-js";

type Obj = Record<string, unknown>;

export async function cohortAttempts(db: SupabaseClient, paperId: string, sitting: "writing" | "reasoning"): Promise<Obj[]> {
  const { data } = await db.from("mock_attempts").select("*").eq("paper_id", paperId).eq("sitting", sitting).eq("first_attempt", true);
  const finished = ((data || []) as Obj[]).filter((a) => a.finished_at);
  if (!finished.length) return [];
  const { data: profiles } = await db.from("profiles").select("*").in("id", finished.map((a) => a.user_id as string));
  const staff = new Set(((profiles || []) as Obj[]).filter((p) => p.is_admin || p.is_tutor || p.is_gamsat_reviewer).map((p) => String(p.id)));
  return finished.filter((a) => !staff.has(String(a.user_id)));
}
